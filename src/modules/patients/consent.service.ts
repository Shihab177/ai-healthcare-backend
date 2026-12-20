import { AppError } from '../../common/errors/app-error.js';
import { prisma, type Tx } from '../../database/prisma.js';
import { AI_CONSENT_PURPOSE } from '../ai/ai.policy.js';
import { recordAudit } from '../audit-logs/audit-log.service.js';
import { consentState, purposeInfo } from './consent.policy.js';
import { getPatientIdForUser } from './patient.service.js';

const consentSelect = {
  id: true,
  purpose: true,
  status: true,
  version: true,
  grantedAt: true,
  revokedAt: true,
} as const;

/**
 * Record a consent inside the caller's transaction. Any earlier grant for the
 * same purpose is closed, so there is at most one GRANTED row per purpose.
 */
export async function recordConsent(
  tx: Tx,
  args: { userId: string; patientId: string; purpose: string; version: string; ip?: string | undefined },
) {
  const now = new Date();
  await tx.patientConsent.updateMany({
    where: { patientId: args.patientId, purpose: args.purpose, status: 'GRANTED' },
    data: { status: 'REVOKED', revokedAt: now },
  });
  const row = await tx.patientConsent.create({
    data: { patientId: args.patientId, purpose: args.purpose, version: args.version, status: 'GRANTED', grantedAt: now },
    select: consentSelect,
  });
  await recordAudit(
    {
      actorId: args.userId,
      action: 'CONSENT_GRANTED',
      resourceType: 'patient_consent',
      resourceId: row.id,
      ip: args.ip,
      metadata: { purpose: args.purpose, version: args.version },
    },
    tx,
  );
  if (args.purpose === AI_CONSENT_PURPOSE) {
    await tx.aiAuditEvent.create({ data: { userId: args.userId, action: 'AI_CONSENT_GRANTED', metadata: { version: args.version } } });
  }
  return row;
}

async function revokeRows(
  tx: Tx,
  args: { userId: string; patientId: string; purpose: string; where: { id?: string }; ip?: string | undefined },
) {
  const { count } = await tx.patientConsent.updateMany({
    where: { patientId: args.patientId, purpose: args.purpose, status: 'GRANTED', ...args.where },
    data: { status: 'REVOKED', revokedAt: new Date() },
  });
  if (count === 0) return 0;
  await recordAudit(
    {
      actorId: args.userId,
      action: 'CONSENT_REVOKED',
      resourceType: 'patient_consent',
      ...(args.where.id ? { resourceId: args.where.id } : {}),
      ip: args.ip,
      metadata: { purpose: args.purpose },
    },
    tx,
  );
  if (args.purpose === AI_CONSENT_PURPOSE) {
    await tx.aiAuditEvent.create({ data: { userId: args.userId, action: 'AI_CONSENT_REVOKED' } });
  }
  return count;
}

export async function listConsents(userId: string) {
  const patientId = await getPatientIdForUser(userId);
  const history = await prisma.patientConsent.findMany({
    where: { patientId },
    select: consentSelect,
    orderBy: { grantedAt: 'desc' },
  });
  return { purposes: consentState(history), history };
}

/** The client sends the version of the text it showed; only the current text can be accepted. */
export async function grantConsent(userId: string, purpose: string, version: string, ip?: string) {
  const info = purposeInfo(purpose);
  if (!info) throw AppError.badRequest('Unknown consent purpose', [{ path: 'purpose', message: 'Unknown' }]);
  if (version !== info.version) {
    throw AppError.conflict(`Please review the latest text (version ${info.version}) before accepting`, 'CONSENT_VERSION_OUTDATED');
  }
  const patientId = await getPatientIdForUser(userId);
  await prisma.$transaction((tx) => recordConsent(tx, { userId, patientId, purpose, version, ip }));
  return listConsents(userId);
}

export async function revokeConsentById(userId: string, id: string, ip?: string) {
  const patientId = await getPatientIdForUser(userId);
  const row = await prisma.patientConsent.findFirst({ where: { id, patientId }, select: { purpose: true, status: true } });
  if (!row) throw AppError.notFound('Consent');
  if (row.status !== 'GRANTED') throw AppError.conflict('This consent was already withdrawn', 'CONSENT_ALREADY_REVOKED');
  const info = purposeInfo(row.purpose);
  if (info && !info.revocable) {
    throw AppError.conflict(
      'This consent is needed to use the app. To withdraw it, request account deletion instead',
      'CONSENT_REQUIRED',
    );
  }
  await prisma.$transaction((tx) => revokeRows(tx, { userId, patientId, purpose: row.purpose, where: { id }, ip }));
  return listConsents(userId);
}

/** Withdraw the current grant for a purpose, if any. Used by the AI assistant's own consent endpoint. */
export async function revokeConsentByPurpose(userId: string, purpose: string, ip?: string) {
  const patientId = await getPatientIdForUser(userId);
  await prisma.$transaction((tx) => revokeRows(tx, { userId, patientId, purpose, where: {}, ip }));
}
