import { logger } from '../../common/logger/logger.js';
import { hashIp } from '../../common/utils/crypto.js';
import { prisma, type Tx } from '../../database/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { Pagination } from '../../common/validation/common.schema.js';
import { paginated, toSkipTake } from '../../common/validation/common.schema.js';

export interface AuditEntry {
  actorId?: string | null;
  action: string;
  resourceType?: string;
  resourceId?: string;
  reason?: string;
  ip?: string;
  metadata?: Prisma.InputJsonValue;
}

/**
 * Write an audit event. Pass `tx` to make the audit row part of the same
 * transaction as the change it describes. Without `tx` a failure is logged
 * but does not break the user's request.
 */
export async function recordAudit(entry: AuditEntry, tx?: Tx) {
  const data = {
    actorId: entry.actorId ?? null,
    action: entry.action,
    resourceType: entry.resourceType ?? null,
    resourceId: entry.resourceId ?? null,
    reason: entry.reason ?? null,
    ipHash: hashIp(entry.ip),
    ...(entry.metadata !== undefined ? { metadata: entry.metadata } : {}),
  };

  if (tx) {
    await tx.auditLog.create({ data });
    return;
  }

  try {
    await prisma.auditLog.create({ data });
  } catch (err) {
    logger.error({ err, action: entry.action }, 'Failed to write audit log');
  }
}

export async function listAuditLogs(
  filters: { actorId?: string | undefined; action?: string | undefined; resourceType?: string | undefined },
  pagination: Pagination,
) {
  const where: Prisma.AuditLogWhereInput = {
    ...(filters.actorId ? { actorId: filters.actorId } : {}),
    ...(filters.action ? { action: filters.action } : {}),
    ...(filters.resourceType ? { resourceType: filters.resourceType } : {}),
  };
  const [items, total] = await Promise.all([
    prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, ...toSkipTake(pagination) }),
    prisma.auditLog.count({ where }),
  ]);
  return paginated(items, total, pagination);
}
