import { logger } from '../common/logger/logger.js';
import { prisma } from '../database/prisma.js';
import { cleanupAbandonedUploads } from '../modules/medical-records/medical-record.service.js';

const DAY = 24 * 60 * 60_000;

/**
 * Removes data that has no further use. Health data is never deleted here:
 * abandoned uploads were never checked or made available to anyone.
 */
export async function runCleanup(now = new Date()) {
  const ago = (days: number) => new Date(now.getTime() - days * DAY);

  const [otps, sessions, devicesDeleted, devicesRevoked, abandonedUploads] = await Promise.all([
    prisma.otpVerification.deleteMany({ where: { expiresAt: { lt: ago(1) } } }),
    prisma.refreshSession.deleteMany({
      where: { OR: [{ expiresAt: { lt: ago(7) } }, { revokedAt: { lt: ago(30) } }] },
    }),
    prisma.deviceToken.deleteMany({ where: { revokedAt: { lt: ago(30) } } }),
    // A phone not seen for 9 months is very likely gone.
    prisma.deviceToken.updateMany({ where: { revokedAt: null, lastSeenAt: { lt: ago(270) } }, data: { revokedAt: now } }),
    cleanupAbandonedUploads(now),
  ]);

  const result = {
    otps: otps.count,
    sessions: sessions.count,
    devicesDeleted: devicesDeleted.count,
    devicesRevoked: devicesRevoked.count,
    abandonedUploads,
  };
  if (Object.values(result).some(Boolean)) logger.info(result, 'Cleanup');
  return result;
}
