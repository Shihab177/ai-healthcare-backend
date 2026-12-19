import { AppError } from '../../common/errors/app-error.js';
import { paginated, toSkipTake, type Pagination } from '../../common/validation/common.schema.js';
import { prisma, type Tx } from '../../database/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';

/**
 * In-app notifications. Title and body must be safe to show on a locked
 * screen: no diagnosis, medication, specialty or doctor names. Details go in
 * `data` (ids only) and are fetched after the user opens the app.
 * Push delivery (FCM/APNs) will read from this table in a later phase.
 */
export async function notify(
  tx: Tx,
  userId: string,
  type: string,
  title: string,
  body: string,
  data?: Prisma.InputJsonValue,
) {
  await tx.notification.create({
    data: { userId, type, title, bodyTemplate: body, ...(data !== undefined ? { data } : {}) },
  });
}

export async function listNotifications(userId: string, unreadOnly: boolean, pagination: Pagination) {
  const where: Prisma.NotificationWhereInput = { userId, ...(unreadOnly ? { readAt: null } : {}) };
  const [items, total, unread] = await Promise.all([
    prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, ...toSkipTake(pagination) }),
    prisma.notification.count({ where }),
    prisma.notification.count({ where: { userId, readAt: null } }),
  ]);
  return { ...paginated(items, total, pagination), unread };
}

export async function markRead(userId: string, id: string) {
  const { count } = await prisma.notification.updateMany({
    where: { id, userId, readAt: null },
    data: { readAt: new Date() },
  });
  if (count === 0) {
    const exists = await prisma.notification.count({ where: { id, userId } });
    if (!exists) throw AppError.notFound('Notification');
  }
}

export async function markAllRead(userId: string) {
  const { count } = await prisma.notification.updateMany({
    where: { userId, readAt: null },
    data: { readAt: new Date() },
  });
  return { updated: count };
}
