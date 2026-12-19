import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import { AppError } from '../../common/errors/app-error.js';
import { hmac } from '../../common/utils/crypto.js';
import { decryptField, encryptField } from '../../common/utils/encryption.js';
import { generateTotpSecret, otpauthUrl, verifyTotp } from '../../common/utils/totp.js';
import { env } from '../../config/env.js';
import { prisma } from '../../database/prisma.js';
import type { RoleName } from '../../generated/prisma/enums.js';
import { recordAudit } from '../audit-logs/audit-log.service.js';
import { notify } from '../notifications/notification.service.js';
import { createSession, loadRoles, recordFailedAttempt } from './auth.service.js';
import { verifyMfaToken } from './token.service.js';

interface RequestContext {
  ip?: string | undefined;
  deviceInfo?: string | undefined;
}

const RECOVERY_CODE_COUNT = 10;
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I

export const mfaRequiredFor = (roles: RoleName[]) => roles.some((r) => env.MFA_REQUIRED_ROLES.includes(r));

function newRecoveryCode(): string {
  const bytes = randomBytes(8);
  const chars = [...bytes].map((b) => RECOVERY_ALPHABET[b % RECOVERY_ALPHABET.length]).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
}

const normaliseRecovery = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');
const recoveryHash = (code: string) => hmac(`mfa-recovery:${normaliseRecovery(code)}`);

async function issueRecoveryCodes(userId: string) {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode);
  await prisma.$transaction([
    prisma.mfaRecoveryCode.deleteMany({ where: { userId } }),
    prisma.mfaRecoveryCode.createMany({ data: codes.map((c) => ({ userId, codeHash: recoveryHash(c) })) }),
  ]);
  return codes;
}

/**
 * Check a TOTP code (or, if allowed, a recovery code) for a user with MFA on.
 * A TOTP step is accepted once only; a recovery code is consumed.
 */
async function checkSecondFactor(
  user: { id: string; mfaSecretEnc: string | null; mfaLastUsedStep: number | null },
  code: string,
  allowRecovery: boolean,
): Promise<'totp' | 'recovery' | null> {
  if (!user.mfaSecretEnc) return null;
  const trimmed = code.trim();
  const step = verifyTotp(decryptField(user.mfaSecretEnc), trimmed);
  if (step !== null) {
    // Conditional update: the same code cannot be used twice, even by two requests at once.
    const { count } = await prisma.user.updateMany({
      where: { id: user.id, OR: [{ mfaLastUsedStep: null }, { mfaLastUsedStep: { lt: step } }] },
      data: { mfaLastUsedStep: step },
    });
    return count ? 'totp' : null;
  }
  if (allowRecovery && normaliseRecovery(trimmed).length === 8) {
    const { count } = await prisma.mfaRecoveryCode.updateMany({
      where: { userId: user.id, codeHash: recoveryHash(trimmed), usedAt: null },
      data: { usedAt: new Date() },
    });
    return count ? 'recovery' : null;
  }
  return null;
}

export async function status(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { mfaEnabledAt: true } });
  const roles = await loadRoles(userId);
  const remaining = user.mfaEnabledAt ? await prisma.mfaRecoveryCode.count({ where: { userId, usedAt: null } }) : 0;
  return { enabled: !!user.mfaEnabledAt, enabledAt: user.mfaEnabledAt, required: mfaRequiredFor(roles), recoveryCodesRemaining: remaining };
}

/** Step 1: a new secret for the authenticator app. Nothing changes until it is confirmed. */
export async function startSetup(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, phone: true, mfaEnabledAt: true } });
  if (user.mfaEnabledAt) throw AppError.conflict('Two-factor sign-in is already on', 'MFA_ALREADY_ENABLED');
  const secret = generateTotpSecret();
  await prisma.user.update({ where: { id: userId }, data: { mfaPendingSecretEnc: encryptField(secret) } });
  return { secret, otpauthUrl: otpauthUrl(secret, user.email ?? user.phone ?? userId, env.MFA_ISSUER) };
}

/** Step 2: the first code proves the app is set up. Returns recovery codes once. */
export async function enable(userId: string, sessionId: string, code: string, ip?: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { mfaPendingSecretEnc: true, mfaEnabledAt: true } });
  if (user.mfaEnabledAt) throw AppError.conflict('Two-factor sign-in is already on', 'MFA_ALREADY_ENABLED');
  if (!user.mfaPendingSecretEnc) throw AppError.conflict('Start setup first', 'MFA_SETUP_NOT_STARTED');

  const step = verifyTotp(decryptField(user.mfaPendingSecretEnc), code.trim());
  if (step === null) throw AppError.badRequest('That code is not correct. Check the time on your phone and try again.');

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: { mfaSecretEnc: user.mfaPendingSecretEnc, mfaPendingSecretEnc: null, mfaEnabledAt: now, mfaLastUsedStep: step },
    });
    // The person just proved the second factor, so this session counts as verified.
    await tx.refreshSession.update({ where: { id: sessionId }, data: { mfaVerifiedAt: now } });
    // Other sign-ins never passed the second factor: end them.
    await tx.refreshSession.updateMany({ where: { userId, id: { not: sessionId }, revokedAt: null }, data: { revokedAt: now } });
    await recordAudit({ actorId: userId, action: 'AUTH_MFA_ENABLED', resourceType: 'user', resourceId: userId, ip }, tx);
    await notify(tx, userId, 'SECURITY_MFA_ENABLED', 'Two-factor sign-in on', 'Two-factor sign-in was turned on for your account.');
  });
  return { enabled: true, recoveryCodes: await issueRecoveryCodes(userId) };
}

export async function disable(userId: string, password: string, code: string, ip?: string) {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { id: true, passwordHash: true, mfaSecretEnc: true, mfaLastUsedStep: true, mfaEnabledAt: true },
  });
  if (!user.mfaEnabledAt) throw AppError.conflict('Two-factor sign-in is not on', 'MFA_NOT_ENABLED');
  if (mfaRequiredFor(await loadRoles(userId))) {
    throw AppError.forbidden('Your role requires two-factor sign-in', 'MFA_REQUIRED_FOR_ROLE');
  }
  if (!(await argon2.verify(user.passwordHash, password))) throw AppError.badRequest('Password is incorrect');
  if (!(await checkSecondFactor(user, code, true))) throw AppError.badRequest('That code is not correct');

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: { mfaSecretEnc: null, mfaPendingSecretEnc: null, mfaEnabledAt: null, mfaLastUsedStep: null },
    });
    await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
    await recordAudit({ actorId: userId, action: 'AUTH_MFA_DISABLED', resourceType: 'user', resourceId: userId, ip }, tx);
    await notify(tx, userId, 'SECURITY_MFA_DISABLED', 'Two-factor sign-in off', "Two-factor sign-in was turned off. If this wasn't you, change your password now.");
  });
  return { enabled: false };
}

export async function regenerateRecoveryCodes(userId: string, code: string, ip?: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, mfaSecretEnc: true, mfaLastUsedStep: true } });
  if (!user.mfaSecretEnc) throw AppError.conflict('Two-factor sign-in is not on', 'MFA_NOT_ENABLED');
  // Authenticator code only: a recovery code cannot mint new recovery codes.
  if (!(await checkSecondFactor(user, code, false))) throw AppError.badRequest('That code is not correct');
  await recordAudit({ actorId: userId, action: 'AUTH_MFA_RECOVERY_REGENERATED', resourceType: 'user', resourceId: userId, ip });
  return { recoveryCodes: await issueRecoveryCodes(userId) };
}

/** Second step of sign-in: exchange the MFA token and a code for a session. */
export async function verifyLogin(mfaToken: string, code: string, ctx: RequestContext) {
  const userId = verifyMfaToken(mfaToken);
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, status: true, lockedUntil: true, failedLoginAttempts: true, mfaSecretEnc: true, mfaLastUsedStep: true, mfaEnabledAt: true },
  });
  if (!user || user.status !== 'ACTIVE' || !user.mfaEnabledAt) {
    throw AppError.unauthorized('The sign-in step expired. Please sign in again', 'MFA_TOKEN_INVALID');
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    throw new AppError(423, 'ACCOUNT_LOCKED', 'Too many failed attempts. Please try again later');
  }

  const method = await checkSecondFactor(user, code, true);
  if (!method) {
    await recordFailedAttempt(user, ctx, 'mfa');
    throw AppError.unauthorized('That code is not correct', 'MFA_CODE_INVALID');
  }

  const now = new Date();
  const tokens = await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: user.id }, data: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: now } });
    const roles = await loadRoles(user.id, tx);
    const { tokens } = await createSession(user.id, roles, ctx, tx, now);
    await recordAudit(
      { actorId: user.id, action: 'AUTH_LOGIN', resourceType: 'user', resourceId: user.id, ip: ctx.ip, metadata: { mfa: method } },
      tx,
    );
    if (method === 'recovery') {
      await notify(tx, user.id, 'SECURITY_RECOVERY_CODE_USED', 'Recovery code used', "A recovery code was used to sign in. If this wasn't you, change your password now.");
    }
    return tokens;
  });
  const remaining = method === 'recovery' ? await prisma.mfaRecoveryCode.count({ where: { userId: user.id, usedAt: null } }) : undefined;
  return { tokens, ...(remaining !== undefined ? { recoveryCodesRemaining: remaining } : {}) };
}
