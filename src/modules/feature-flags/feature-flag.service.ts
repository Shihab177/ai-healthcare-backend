import { AppError } from '../../common/errors/app-error.js';
import { prisma } from '../../database/prisma.js';
import { recordAudit } from '../audit-logs/audit-log.service.js';

/**
 * Flags the backend itself acts on. Their defaults apply until an admin
 * changes them. Admins may also add client-only flags (read by the apps from
 * GET /api/v1/config); those have no effect on the server.
 */
export const SERVER_FLAGS = {
  ai_assistant: {
    default: true,
    description: 'AI assistant answers. Turn off to stop all AI replies at once (e.g. during a safety incident).',
  },
  health_tracking: { default: true, description: 'Recording health metrics.' },
  medication_reminders: { default: true, description: 'Medication reminders and dose notifications.' },
  support_tickets: { default: true, description: 'Users can open new support tickets.' },
} as const satisfies Record<string, { default: boolean; description: string }>;

export type ServerFlag = keyof typeof SERVER_FLAGS;
const isServerFlag = (key: string): key is ServerFlag => key in SERVER_FLAGS;

/** Short cache so a flag check does not hit the database on every request. */
const CACHE_TTL_MS = 10_000;
let cache: { at: number; values: Map<string, boolean> } | null = null;

async function loadAll() {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.values;
  const rows = await prisma.featureFlag.findMany({ select: { key: true, enabled: true } });
  cache = { at: Date.now(), values: new Map(rows.map((r) => [r.key, r.enabled])) };
  return cache.values;
}

export async function isEnabled(flag: ServerFlag): Promise<boolean> {
  return (await loadAll()).get(flag) ?? SERVER_FLAGS[flag].default;
}

/** Throws 503 FEATURE_DISABLED when an admin has switched the feature off. */
export async function requireEnabled(flag: ServerFlag, message = 'This feature is temporarily unavailable') {
  if (!(await isEnabled(flag))) throw new AppError(503, 'FEATURE_DISABLED', message);
}

export async function listFlags() {
  const rows = await prisma.featureFlag.findMany({
    include: { updatedBy: { select: { id: true, fullName: true } } },
    orderBy: { key: 'asc' },
  });
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const server = Object.entries(SERVER_FLAGS).map(([key, def]) => {
    const row = byKey.get(key);
    return {
      key,
      enabled: row?.enabled ?? def.default,
      description: def.description,
      kind: 'server' as const,
      clientVisible: row?.clientVisible ?? true,
      isDefault: !row,
      updatedAt: row?.updatedAt ?? null,
      updatedBy: row?.updatedBy ?? null,
    };
  });
  const client = rows
    .filter((r) => !isServerFlag(r.key))
    .map((r) => ({
      key: r.key,
      enabled: r.enabled,
      description: r.description,
      kind: 'client' as const,
      clientVisible: r.clientVisible,
      isDefault: false,
      updatedAt: r.updatedAt,
      updatedBy: r.updatedBy,
    }));
  return [...server, ...client];
}

export async function setFlag(
  adminId: string,
  key: string,
  input: { enabled: boolean; description?: string | undefined; clientVisible?: boolean | undefined; reason: string },
  ip?: string,
) {
  const server = isServerFlag(key);
  const previous = server ? await isEnabled(key) : (await prisma.featureFlag.findUnique({ where: { key } }))?.enabled ?? null;

  await prisma.$transaction(async (tx) => {
    await tx.featureFlag.upsert({
      where: { key },
      create: {
        key,
        enabled: input.enabled,
        description: server ? SERVER_FLAGS[key].description : (input.description ?? null),
        clientVisible: input.clientVisible ?? true,
        updatedById: adminId,
      },
      update: {
        enabled: input.enabled,
        ...(!server && input.description !== undefined ? { description: input.description } : {}),
        ...(input.clientVisible !== undefined ? { clientVisible: input.clientVisible } : {}),
        updatedById: adminId,
      },
    });
    await recordAudit(
      {
        actorId: adminId,
        action: 'FEATURE_FLAG_CHANGED',
        resourceType: 'FeatureFlag',
        resourceId: key,
        reason: input.reason,
        ip,
        metadata: { from: previous, to: input.enabled },
      },
      tx,
    );
  });
  cache = null;
  return (await listFlags()).find((f) => f.key === key)!;
}

/** Only client flags can be deleted; server flags fall back to their default instead. */
export async function deleteFlag(adminId: string, key: string, reason: string, ip?: string) {
  if (isServerFlag(key)) throw AppError.badRequest('Server flags cannot be deleted; switch them on or off instead');
  const existing = await prisma.featureFlag.findUnique({ where: { key } });
  if (!existing) throw AppError.notFound('Feature flag');
  await prisma.$transaction(async (tx) => {
    await tx.featureFlag.delete({ where: { key } });
    await recordAudit({ actorId: adminId, action: 'FEATURE_FLAG_DELETED', resourceType: 'FeatureFlag', resourceId: key, reason, ip }, tx);
  });
  cache = null;
}

/** Public, unauthenticated: what the apps need to show or hide features. */
export async function clientConfig() {
  const rows = await prisma.featureFlag.findMany({ select: { key: true, enabled: true, clientVisible: true } });
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const flags: Record<string, boolean> = {};
  for (const key of Object.keys(SERVER_FLAGS) as ServerFlag[]) {
    const row = byKey.get(key);
    if (row && !row.clientVisible) continue;
    flags[key] = row?.enabled ?? SERVER_FLAGS[key].default;
  }
  for (const r of rows) if (!isServerFlag(r.key) && r.clientVisible) flags[r.key] = r.enabled;
  return { flags };
}
