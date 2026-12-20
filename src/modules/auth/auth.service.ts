import { randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import { AppError } from '../../common/errors/app-error.js';
import { logger } from '../../common/logger/logger.js';
import { hashIp } from '../../common/utils/crypto.js';
import { env } from '../../config/env.js';
import { prisma, type Tx } from '../../database/prisma.js';
import type { RoleName } from '../../generated/prisma/enums.js';
import { recordAudit } from '../audit-logs/audit-log.service.js';
import { revokeAllDevices } from '../notifications/device.service.js';
import { messages } from '../notifications/messages.js';
import { notify } from '../notifications/notification.service.js';
import { TERMS_PURPOSE } from '../patients/consent.policy.js';
import { recordConsent } from '../patients/consent.service.js';
import type { RegisterInput } from './auth.schema.js';
import { consumeOtp, issueOtp } from './otp.service.js';
import { MFA_TOKEN_TTL_SECONDS, createRefreshToken, hashRefreshToken, signAccessToken, signMfaToken } from './token.service.js';

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;

export interface RequestContext {
  ip?: string | undefined;
  deviceInfo?: string | undefined;
}

// Verifying against a dummy hash when the user does not exist keeps response
// time similar, so attackers cannot discover which accounts exist.
const dummyHashPromise = argon2.hash('dummy-password-for-timing');

const hashPassword = (password: string) => argon2.hash(password, { type: argon2.argon2id });

function identifierWhere(identifier: string) {
  return identifier.includes('@') ? { email: identifier } : { phone: identifier };
}

function maskDestination(destination: string) {
  if (destination.includes('@')) {
    const [name = '', domain = ''] = destination.split('@');
    return `${name.slice(0, 2)}***@${domain}`;
  }
  return `${destination.slice(0, 4)}****${destination.slice(-2)}`;
}

export async function createSession(
  userId: string,
  roles: RoleName[],
  ctx: RequestContext,
  tx: Tx = prisma,
  mfaVerifiedAt: Date | null = null,
) {
  const sessionId = randomUUID();
  const { token, tokenHash } = createRefreshToken();
  const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

  await tx.refreshSession.create({
    data: {
      id: sessionId,
      userId,
      tokenHash,
      deviceInfo: ctx.deviceInfo ?? null,
      ipHash: hashIp(ctx.ip),
      expiresAt,
      mfaVerifiedAt,
    },
  });

  return {
    sessionId,
    tokens: {
      accessToken: signAccessToken({ sub: userId, sid: sessionId, roles }),
      accessTokenExpiresIn: env.JWT_ACCESS_TTL_SECONDS,
      refreshToken: token,
      refreshTokenExpiresAt: expiresAt.toISOString(),
    },
  };
}

export async function loadRoles(userId: string, tx: Tx = prisma): Promise<RoleName[]> {
  const rows = await tx.userRole.findMany({ where: { userId }, select: { role: true } });
  return rows.map((row) => row.role);
}

// ─────────────────────────── Registration ───────────────────────────

export async function register(input: RegisterInput, ctx: RequestContext) {
  const existing = await prisma.user.findFirst({
    where: {
      OR: [...(input.email ? [{ email: input.email }] : []), ...(input.phone ? [{ phone: input.phone }] : [])],
    },
    select: { id: true },
  });
  if (existing) {
    throw AppError.conflict('An account with this email or phone already exists', 'ACCOUNT_EXISTS');
  }

  const passwordHash = await hashPassword(input.password);

  const user = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        fullName: input.fullName,
        email: input.email ?? null,
        phone: input.phone ?? null,
        passwordHash,
        roles: { create: { role: input.role } },
        ...(input.role === 'PATIENT' ? { patientProfile: { create: {} } } : { doctorProfile: { create: {} } }),
      },
      select: { id: true, patientProfile: { select: { id: true } } },
    });

    // Patients get a consent row so the accepted version shows in /patients/me/consents.
    // Doctors have no patient profile; their accepted version stays in the audit log below.
    if (created.patientProfile) {
      await recordConsent(tx, {
        userId: created.id,
        patientId: created.patientProfile.id,
        purpose: TERMS_PURPOSE,
        version: input.acceptedTermsVersion,
        ip: ctx.ip,
      });
    }

    await recordAudit(
      {
        actorId: created.id,
        action: 'AUTH_REGISTER',
        resourceType: 'user',
        resourceId: created.id,
        ip: ctx.ip,
        metadata: { role: input.role, acceptedTermsVersion: input.acceptedTermsVersion },
      },
      tx,
    );
    return created;
  });

  const destination = input.email ?? input.phone!;
  await issueOtp(destination, 'REGISTRATION');

  return { userId: user.id, verificationSentTo: maskDestination(destination), identifier: destination };
}

export async function verifyRegistration(identifier: string, code: string, ctx: RequestContext) {
  const user = await prisma.user.findFirst({
    where: identifierWhere(identifier),
    select: { id: true, status: true },
  });
  if (!user || user.status !== 'PENDING_VERIFICATION') {
    throw AppError.badRequest('Invalid or expired code');
  }

  await consumeOtp(identifier, 'REGISTRATION', code);

  return prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: {
        status: 'ACTIVE',
        lastLoginAt: new Date(),
        ...(identifier.includes('@') ? { emailVerifiedAt: new Date() } : { phoneVerifiedAt: new Date() }),
      },
    });
    const roles = await loadRoles(user.id, tx);
    const { tokens } = await createSession(user.id, roles, ctx, tx);
    await recordAudit({ actorId: user.id, action: 'AUTH_VERIFIED', resourceType: 'user', resourceId: user.id, ip: ctx.ip }, tx);
    return tokens;
  });
}

export async function resendRegistrationOtp(identifier: string) {
  const user = await prisma.user.findFirst({ where: identifierWhere(identifier), select: { status: true } });
  // Same response whether or not the account exists.
  if (user?.status === 'PENDING_VERIFICATION') {
    await issueOtp(identifier, 'REGISTRATION');
  }
}

// ───────────────────────────── Login ─────────────────────────────

// Sign-in attempts (password or second factor) are counted in three steps:
//   reserveAttempt  before checking the secret: one atomic increment, refused
//                   when the account is locked or MAX_FAILED_LOGINS are in flight
//   recordFailedAttempt  the secret was wrong: keep the count, lock at the limit
//   releaseAttempt / reset to 0  the secret was right
// Reserving first means parallel guesses cannot all pass a stale count check.

const lockUntil = () => new Date(Date.now() + LOCK_MINUTES * 60 * 1000);
const notLocked = (now: Date) => ({ OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }] });

/** Take one attempt slot. False means the account is locked: answer 423 without checking anything. */
export async function reserveAttempt(userId: string): Promise<boolean> {
  const now = new Date();
  const { count } = await prisma.user.updateMany({
    where: { id: userId, failedLoginAttempts: { lt: MAX_FAILED_LOGINS }, ...notLocked(now) },
    data: { failedLoginAttempts: { increment: 1 } },
  });
  if (count === 1) return true;
  // The limit is reached but no lock is set (for example a request died after
  // reserving). Lock now, so the account is usable again after LOCK_MINUTES.
  await prisma.user.updateMany({
    where: { id: userId, failedLoginAttempts: { gte: MAX_FAILED_LOGINS }, ...notLocked(now) },
    data: { failedLoginAttempts: 0, lockedUntil: lockUntil() },
  });
  return false;
}

/** Give back a reserved slot when the outcome was not a failed guess. */
export async function releaseAttempt(userId: string) {
  await prisma.user.updateMany({
    where: { id: userId, failedLoginAttempts: { gt: 0 } },
    data: { failedLoginAttempts: { decrement: 1 } },
  });
}

export const accountLocked = () => new AppError(423, 'ACCOUNT_LOCKED', 'Too many failed attempts. Please try again later');

/** The reserved attempt failed: it stays counted, and the account locks at MAX_FAILED_LOGINS. */
export async function recordFailedAttempt(userId: string, ctx: RequestContext, kind: 'password' | 'mfa') {
  const { count: locked } = await prisma.user.updateMany({
    where: { id: userId, failedLoginAttempts: { gte: MAX_FAILED_LOGINS } },
    data: { failedLoginAttempts: 0, lockedUntil: lockUntil() },
  });
  await recordAudit({
    actorId: userId,
    action: locked ? 'AUTH_ACCOUNT_LOCKED' : kind === 'mfa' ? 'AUTH_MFA_FAILED' : 'AUTH_LOGIN_FAILED',
    resourceType: 'user',
    resourceId: userId,
    ip: ctx.ip,
  });
}

export type LoginResult =
  | { mfaRequired: false; tokens: Awaited<ReturnType<typeof createSession>>['tokens'] }
  | { mfaRequired: true; mfaToken: string; expiresIn: number };

export async function login(identifier: string, password: string, ctx: RequestContext): Promise<LoginResult> {
  const invalid = AppError.unauthorized('Invalid credentials', 'INVALID_CREDENTIALS');

  const user = await prisma.user.findFirst({
    where: identifierWhere(identifier),
    select: { id: true, passwordHash: true, status: true, mfaEnabledAt: true },
  });

  if (!user) {
    await argon2.verify(await dummyHashPromise, password);
    throw invalid;
  }

  if (!(await reserveAttempt(user.id))) throw accountLocked();

  const passwordOk = await argon2.verify(user.passwordHash, password);

  if (!passwordOk) {
    await recordFailedAttempt(user.id, ctx, 'password');
    throw invalid;
  }

  // From here the password was right: whatever happens, this was not a failed guess.
  // A full sign-in resets the count below; every other exit gives the slot back.
  if (user.status !== 'ACTIVE' || user.mfaEnabledAt) await releaseAttempt(user.id);

  // Status is checked only after the password, so it reveals nothing to guessers.
  if (user.status === 'PENDING_VERIFICATION') {
    throw AppError.forbidden('Please verify your account first', 'ACCOUNT_NOT_VERIFIED');
  }
  if (user.status !== 'ACTIVE') {
    throw AppError.forbidden('This account is disabled. Contact support', 'ACCOUNT_DISABLED');
  }

  const rehash = argon2.needsRehash(user.passwordHash) ? await hashPassword(password) : undefined;

  // Two-factor: no session yet. The client exchanges this token plus a code at /auth/mfa/verify.
  // Earlier failed codes stay counted (the slot was released, not reset), so the
  // password cannot be used to clear the count between guesses at the code.
  if (user.mfaEnabledAt) {
    if (rehash) await prisma.user.update({ where: { id: user.id }, data: { passwordHash: rehash } });
    return { mfaRequired: true, mfaToken: signMfaToken(user.id), expiresIn: MFA_TOKEN_TTL_SECONDS };
  }

  return prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: 0,
        lockedUntil: null,
        lastLoginAt: new Date(),
        ...(rehash ? { passwordHash: rehash } : {}),
      },
    });
    const roles = await loadRoles(user.id, tx);
    const { tokens } = await createSession(user.id, roles, ctx, tx);
    await recordAudit({ actorId: user.id, action: 'AUTH_LOGIN', resourceType: 'user', resourceId: user.id, ip: ctx.ip }, tx);
    return { mfaRequired: false as const, tokens };
  });
}

// ─────────────────────────── Sessions ───────────────────────────

/**
 * Rotating refresh tokens: each refresh revokes the old session row and
 * creates a new one. Presenting an already-rotated token means it was
 * stolen or replayed, so every session of that user is revoked.
 */
export async function refresh(refreshToken: string, ctx: RequestContext) {
  const unauthorized = AppError.unauthorized('Invalid refresh token', 'REFRESH_INVALID');
  const session = await prisma.refreshSession.findUnique({
    where: { tokenHash: hashRefreshToken(refreshToken) },
    include: { user: { select: { status: true } } },
  });

  if (!session) throw unauthorized;

  if (session.revokedAt) {
    if (session.replacedBy) {
      await prisma.refreshSession.updateMany({
        where: { userId: session.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await recordAudit({
        actorId: session.userId,
        action: 'AUTH_REFRESH_REUSE_DETECTED',
        resourceType: 'session',
        resourceId: session.id,
        ip: ctx.ip,
      });
      logger.warn({ userId: session.userId }, 'Refresh token reuse detected; all sessions revoked');
    }
    throw unauthorized;
  }

  if (session.expiresAt <= new Date() || session.user.status !== 'ACTIVE') throw unauthorized;

  return prisma.$transaction(async (tx) => {
    const roles = await loadRoles(session.userId, tx);
    const next = await createSession(
      session.userId,
      roles,
      { ip: ctx.ip, deviceInfo: ctx.deviceInfo ?? session.deviceInfo ?? undefined },
      tx,
      // A second factor proved at sign-in stays proved for the life of the session chain.
      session.mfaVerifiedAt,
    );
    // Conditional update: if two refreshes race, only one wins.
    const { count } = await tx.refreshSession.updateMany({
      where: { id: session.id, revokedAt: null },
      data: { revokedAt: new Date(), replacedBy: next.sessionId, lastUsedAt: new Date() },
    });
    if (count === 0) throw unauthorized;
    return next.tokens;
  });
}

export async function logout(userId: string, sessionId: string, ctx: RequestContext) {
  await prisma.refreshSession.updateMany({
    where: { id: sessionId, userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  await recordAudit({ actorId: userId, action: 'AUTH_LOGOUT', resourceType: 'session', resourceId: sessionId, ip: ctx.ip });
}

export async function logoutAll(userId: string, ctx: RequestContext) {
  const { count } = await prisma.refreshSession.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  // Signed out everywhere: stop pushing to those phones too.
  await revokeAllDevices(userId);
  await recordAudit({ actorId: userId, action: 'AUTH_LOGOUT_ALL', resourceType: 'user', resourceId: userId, ip: ctx.ip });
  return { revokedSessions: count };
}

export async function listSessions(userId: string, currentSessionId: string) {
  const sessions = await prisma.refreshSession.findMany({
    where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true, deviceInfo: true, createdAt: true, lastUsedAt: true, expiresAt: true },
    orderBy: { createdAt: 'desc' },
  });
  return sessions.map((s) => ({ ...s, current: s.id === currentSessionId }));
}

export async function revokeSession(userId: string, sessionId: string, ctx: RequestContext) {
  const { count } = await prisma.refreshSession.updateMany({
    where: { id: sessionId, userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (count === 0) throw AppError.notFound('Session');
  await recordAudit({ actorId: userId, action: 'AUTH_SESSION_REVOKED', resourceType: 'session', resourceId: sessionId, ip: ctx.ip });
}

// ─────────────────────────── Passwords ───────────────────────────

export async function forgotPassword(identifier: string) {
  const user = await prisma.user.findFirst({ where: identifierWhere(identifier), select: { status: true } });
  if (!user || user.status === 'DEACTIVATED' || user.status === 'SUSPENDED') return;
  try {
    await issueOtp(identifier, 'PASSWORD_RESET');
  } catch (err) {
    // Rate-limit errors are swallowed so the response never reveals whether
    // the account exists.
    if (!(err instanceof AppError && err.statusCode === 429)) throw err;
  }
}

export async function resetPassword(identifier: string, code: string, newPassword: string, ctx: RequestContext) {
  const user = await prisma.user.findFirst({ where: identifierWhere(identifier), select: { id: true } });
  if (!user) throw AppError.badRequest('Invalid or expired code');

  await consumeOtp(identifier, 'PASSWORD_RESET', code);
  const passwordHash = await hashPassword(newPassword);

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: { passwordHash, failedLoginAttempts: 0, lockedUntil: null },
    });
    await tx.refreshSession.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
    await revokeAllDevices(user.id, tx);
    await notify(tx, user.id, 'SECURITY_PASSWORD_CHANGED', messages.passwordChanged().title, messages.passwordChanged().body);
    await recordAudit({ actorId: user.id, action: 'AUTH_PASSWORD_RESET', resourceType: 'user', resourceId: user.id, ip: ctx.ip }, tx);
  });
}

export async function changePassword(
  userId: string,
  sessionId: string,
  currentPassword: string,
  newPassword: string,
  ctx: RequestContext,
) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { passwordHash: true } });
  if (!(await argon2.verify(user.passwordHash, currentPassword))) {
    throw AppError.badRequest('Current password is incorrect', [{ path: 'currentPassword', message: 'Incorrect' }]);
  }
  const passwordHash = await hashPassword(newPassword);

  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { passwordHash } });
    // Sign out every other device; keep the current one.
    await tx.refreshSession.updateMany({
      where: { userId, revokedAt: null, id: { not: sessionId } },
      data: { revokedAt: new Date() },
    });
    await notify(tx, userId, 'SECURITY_PASSWORD_CHANGED', messages.passwordChanged().title, messages.passwordChanged().body);
    await recordAudit({ actorId: userId, action: 'AUTH_PASSWORD_CHANGED', resourceType: 'user', resourceId: userId, ip: ctx.ip }, tx);
  });
}

// ───────────────────────────── Me ─────────────────────────────

export async function getMe(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      fullName: true,
      email: true,
      phone: true,
      status: true,
      emailVerifiedAt: true,
      phoneVerifiedAt: true,
      createdAt: true,
      roles: { select: { role: true } },
      patientProfile: { select: { id: true, preferredLanguage: true } },
      doctorProfile: { select: { id: true, verificationStatus: true } },
    },
  });
  if (!user) throw AppError.notFound('User');
  return { ...user, roles: user.roles.map((r) => r.role) };
}
