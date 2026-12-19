import { randomUUID } from 'node:crypto';
import { logger } from '../../common/logger/logger.js';
import { prisma } from '../../database/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { categoryOf } from './messages.js';
import { EXPO_BATCH, getPushProvider, type PushMessage, type PushProvider, type PushResult } from './push.provider.js';

/** A push older than this is useless ("starts soon" an hour late) and is skipped. */
export const PUSH_MAX_AGE_MS = 60 * 60_000;
export const PUSH_MAX_ATTEMPTS = 5;
/** How long a worker owns claimed rows before another worker may take them over. */
const LEASE_MS = 2 * 60_000;
const BACKOFF_BASE_MS = 30_000;

const claimable = (now: Date): Prisma.NotificationWhereInput => ({
  OR: [
    { pushStatus: 'PENDING', OR: [{ pushNextAttemptAt: null }, { pushNextAttemptAt: { lte: now } }] },
    // A worker that crashed mid-send: its lease has run out.
    { pushStatus: 'SENDING', pushNextAttemptAt: { lte: now } },
  ],
});

/**
 * Push delivery for the notifications table (an outbox). Rows are claimed
 * with a conditional update, so several workers never send the same row.
 */
export async function dispatchPendingPush(
  now = new Date(),
  batchSize = 100,
  provider: PushProvider | null = getPushProvider(),
) {
  if (!provider) {
    const { count } = await prisma.notification.updateMany({
      where: { pushStatus: 'PENDING' },
      data: { pushStatus: 'SKIPPED', pushError: 'push disabled' },
    });
    return { claimed: 0, sent: 0, skipped: count, failed: 0 };
  }

  const candidates = await prisma.notification.findMany({
    where: claimable(now),
    select: { id: true },
    orderBy: { createdAt: 'asc' },
    take: batchSize,
  });
  if (!candidates.length) return { claimed: 0, sent: 0, skipped: 0, failed: 0 };

  const claim = randomUUID();
  await prisma.notification.updateMany({
    where: { id: { in: candidates.map((c) => c.id) }, ...claimable(now) },
    data: { pushStatus: 'SENDING', pushClaim: claim, pushNextAttemptAt: new Date(now.getTime() + LEASE_MS) },
  });
  const rows = await prisma.notification.findMany({
    where: { pushClaim: claim, pushStatus: 'SENDING' },
    select: { id: true, userId: true, type: true, title: true, bodyTemplate: true, data: true, createdAt: true, pushAttempts: true },
  });
  if (!rows.length) return { claimed: 0, sent: 0, skipped: 0, failed: 0 };

  const userIds = [...new Set(rows.map((r) => r.userId))];
  const [prefs, devices] = await Promise.all([
    prisma.notificationPreference.findMany({ where: { userId: { in: userIds } } }),
    prisma.deviceToken.findMany({ where: { userId: { in: userIds }, revokedAt: null }, select: { id: true, userId: true, token: true } }),
  ]);

  const finish = (id: string, data: Prisma.NotificationUpdateManyMutationInput) =>
    prisma.notification.updateMany({ where: { id, pushClaim: claim }, data: { ...data, pushClaim: null } });

  const stats = { claimed: rows.length, sent: 0, skipped: 0, failed: 0 };
  const outgoing: { notificationId: string; deviceId: string; message: PushMessage }[] = [];

  for (const row of rows) {
    const category = categoryOf(row.type);
    const pref = prefs.find((p) => p.userId === row.userId);
    const userDevices = devices.filter((d) => d.userId === row.userId);
    let skip: string | null = null;
    if (now.getTime() - row.createdAt.getTime() > PUSH_MAX_AGE_MS) skip = 'stale';
    else if (category !== 'security' && pref && !pref[category]) skip = 'turned off in preferences';
    else if (!userDevices.length) skip = 'no registered device';

    if (skip) {
      await finish(row.id, { pushStatus: 'SKIPPED', pushError: skip });
      stats.skipped++;
      continue;
    }
    for (const d of userDevices) {
      outgoing.push({
        notificationId: row.id,
        deviceId: d.id,
        message: {
          token: d.token,
          title: row.title,
          body: row.bodyTemplate,
          // Ids only, never content: the app fetches details after opening.
          data: { notificationId: row.id, type: row.type, ...((row.data as Record<string, unknown> | null) ?? {}) },
        },
      });
    }
  }

  const results = new Map<string, PushResult[]>();
  const goneDevices: string[] = [];
  for (let i = 0; i < outgoing.length; i += EXPO_BATCH) {
    const chunk = outgoing.slice(i, i + EXPO_BATCH);
    let chunkResults: PushResult[];
    try {
      chunkResults = await provider.send(chunk.map((o) => o.message));
    } catch (err) {
      logger.warn({ err }, 'Push request failed');
      chunkResults = chunk.map(() => ({ ok: false, error: 'request failed', permanent: false, deviceGone: false }));
    }
    chunk.forEach((o, j) => {
      const r = chunkResults[j] ?? { ok: false, error: 'no result', permanent: false, deviceGone: false };
      if (!r.ok && r.deviceGone) goneDevices.push(o.deviceId);
      results.set(o.notificationId, [...(results.get(o.notificationId) ?? []), r]);
    });
  }

  if (goneDevices.length) {
    await prisma.deviceToken.updateMany({ where: { id: { in: goneDevices } }, data: { revokedAt: now } });
  }

  for (const row of rows) {
    const rs = results.get(row.id);
    if (!rs) continue; // skipped above
    if (rs.some((r) => r.ok)) {
      await finish(row.id, { pushStatus: 'SENT', pushedAt: now, pushError: null, pushAttempts: { increment: 1 } });
      stats.sent++;
      continue;
    }
    const failures = rs.filter((r): r is Extract<PushResult, { ok: false }> => !r.ok);
    const attempts = row.pushAttempts + 1;
    const permanent = failures.every((f) => f.permanent);
    const error = failures[0]?.error ?? 'unknown';
    if (permanent || attempts >= PUSH_MAX_ATTEMPTS) {
      await finish(row.id, { pushStatus: 'FAILED', pushAttempts: attempts, pushError: error });
      stats.failed++;
    } else {
      await finish(row.id, {
        pushStatus: 'PENDING',
        pushAttempts: attempts,
        pushError: error,
        pushNextAttemptAt: new Date(now.getTime() + BACKOFF_BASE_MS * 2 ** (attempts - 1)),
      });
    }
  }

  if (stats.sent || stats.failed) logger.info(stats, 'Push dispatch');
  return stats;
}
