import { AppError } from '../../common/errors/app-error.js';
import { prisma, type Tx } from '../../database/prisma.js';
import { EXPO_TOKEN } from './push.provider.js';

const MAX_ACTIVE_DEVICES = 10;

/**
 * Register this device for push. A token belongs to one user at a time: if
 * someone else signs in on the same phone, the token moves to them, so the
 * previous user's notifications stop arriving there.
 */
export async function registerDevice(userId: string, token: string, platform: 'IOS' | 'ANDROID' | 'WEB') {
  if (!EXPO_TOKEN.test(token)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Expected an Expo push token (ExponentPushToken[...])', { field: 'token' });
  }
  const now = new Date();
  const device = await prisma.deviceToken.upsert({
    where: { token },
    create: { userId, token, platform },
    update: { userId, platform, lastSeenAt: now, revokedAt: null },
    select: { id: true, platform: true, lastSeenAt: true, createdAt: true },
  });

  // Keep the newest few; old phones stop receiving pushes.
  const active = await prisma.deviceToken.findMany({
    where: { userId, revokedAt: null },
    orderBy: { lastSeenAt: 'desc' },
    select: { id: true },
  });
  const extra = active.slice(MAX_ACTIVE_DEVICES).map((d) => d.id);
  if (extra.length) await prisma.deviceToken.updateMany({ where: { id: { in: extra } }, data: { revokedAt: now } });

  return device;
}

/** Call before signing out on the device. Idempotent. */
export async function unregisterDevice(userId: string, token: string) {
  await prisma.deviceToken.updateMany({ where: { token, userId, revokedAt: null }, data: { revokedAt: new Date() } });
}

/** Used by "log out everywhere" and password reset. */
export async function revokeAllDevices(userId: string, tx: Tx = prisma) {
  await tx.deviceToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
}

export async function listDevices(userId: string) {
  return prisma.deviceToken.findMany({
    where: { userId, revokedAt: null },
    select: { id: true, platform: true, lastSeenAt: true, createdAt: true },
    orderBy: { lastSeenAt: 'desc' },
  });
}

// ───────────────────────────── Preferences ─────────────────────────────

const DEFAULTS = { appointmentReminders: true, medicationReminders: true, careUpdates: true };

export async function getPreferences(userId: string) {
  const row = await prisma.notificationPreference.findUnique({ where: { userId } });
  return {
    appointmentReminders: row?.appointmentReminders ?? DEFAULTS.appointmentReminders,
    medicationReminders: row?.medicationReminders ?? DEFAULTS.medicationReminders,
    careUpdates: row?.careUpdates ?? DEFAULTS.careUpdates,
    // Shown so the app can explain it; cannot be turned off.
    securityAlerts: true,
  };
}

export async function updatePreferences(userId: string, input: Partial<typeof DEFAULTS>) {
  await prisma.notificationPreference.upsert({
    where: { userId },
    create: { userId, ...DEFAULTS, ...input },
    update: input,
  });
  return getPreferences(userId);
}
