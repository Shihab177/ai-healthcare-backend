import { AppError } from '../../common/errors/app-error.js';
import { paginated, toSkipTake, type Pagination } from '../../common/validation/common.schema.js';
import { prisma, type Tx } from '../../database/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';

/**
 * In-app notifications. Title and body must be safe to show on a locked
 * screen: no diagnosis, medication, specialty or doctor names. Details go in
 * `data` (ids only) and are fetched after the user opens the app.
 * Every new row is also a push outbox entry (see push-dispatcher.ts).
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

const publicSelect = {
  id: true,
  type: true,
  title: true,
  bodyTemplate: true,
  data: true,
  readAt: true,
  createdAt: true,
} as const;

export async function listNotifications(userId: string, unreadOnly: boolean, pagination: Pagination) {
  const where: Prisma.NotificationWhereInput = { userId, ...(unreadOnly ? { readAt: null } : {}) };
  const [items, total, unread] = await Promise.all([
    prisma.notification.findMany({ where, select: publicSelect, orderBy: { createdAt: 'desc' }, ...toSkipTake(pagination) }),
    prisma.notification.count({ where }),
    prisma.notification.count({ where: { userId, readAt: null } }),
  ]);
  return {
    ...paginated(
      items.map(({ bodyTemplate, ...n }) => ({ ...n, body: bodyTemplate })),
      total,
      pagination,
    ),
    unread,
  };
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
