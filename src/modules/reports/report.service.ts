import { AppError } from '../../common/errors/app-error.js';
import { addDays, zonedTimeToUtc } from '../../common/utils/time.js';
import { prisma } from '../../database/prisma.js';
import { Prisma } from '../../generated/prisma/client.js';

/**
 * Operational reporting for the admin dashboard. Everything here is an
 * aggregate count: no names, no health content, no per-patient rows.
 */

const MAX_DAYS = 366;

export interface Period {
  from: string; // local date, inclusive
  to: string; // local date, inclusive
  timezone: string;
}

function periodBounds({ from, to, timezone }: Period) {
  if (from > to) throw AppError.badRequest('"from" must be on or before "to"');
  const start = zonedTimeToUtc(from, '00:00', timezone);
  const end = zonedTimeToUtc(addDays(to, 1), '00:00', timezone);
  const days = Math.round((end.getTime() - start.getTime()) / 86_400_000);
  if (days > MAX_DAYS) throw AppError.badRequest(`A report can cover at most ${MAX_DAYS} days`);
  return { start, end };
}

const countBy = <K extends string>(rows: { key: K; n: number }[]) =>
  Object.fromEntries(rows.map((r) => [r.key, r.n])) as Partial<Record<K, number>>;

const ratio = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 1000 : null);

export async function summary(period: Period) {
  const { start, end } = periodBounds(period);
  const inPeriod = { gte: start, lt: end };
  const now = new Date();

  const [
    newPatients,
    newDoctors,
    activeUsers,
    pendingDoctors,
    oldestPending,
    apptByStatus,
    bookingsCreated,
    recordsUploaded,
    recordsQuarantined,
    prescriptionsIssued,
    aiByKind,
    aiFeedback,
    aiFlaggedUnreviewed,
    pushByStatus,
    ticketsCreated,
    ticketsResolved,
    openTickets,
    responded,
  ] = await Promise.all([
    prisma.userRole.count({ where: { role: 'PATIENT', createdAt: inPeriod } }),
    prisma.userRole.count({ where: { role: 'DOCTOR', createdAt: inPeriod } }),
    prisma.user.count({ where: { lastLoginAt: inPeriod } }),
    prisma.doctorProfile.count({ where: { verificationStatus: 'PENDING' } }),
    prisma.doctorVerification.findFirst({ where: { status: 'PENDING' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
    prisma.appointment.groupBy({ by: ['status'], where: { startsAt: inPeriod }, _count: true }),
    prisma.appointment.count({ where: { createdAt: inPeriod } }),
    prisma.medicalRecord.count({ where: { status: 'AVAILABLE', createdAt: inPeriod } }),
    prisma.medicalRecord.count({ where: { status: 'QUARANTINED', createdAt: inPeriod } }),
    prisma.prescription.count({ where: { status: { in: ['ISSUED', 'CANCELLED'] }, issuedAt: inPeriod } }),
    prisma.aiMessage.groupBy({ by: ['kind'], where: { role: 'ASSISTANT', createdAt: inPeriod }, _count: true }),
    prisma.aiFeedback.groupBy({ by: ['rating'], where: { createdAt: inPeriod }, _count: true }),
    prisma.aiMessage.count({ where: { ...flaggedWhere(), review: null } }),
    prisma.notification.groupBy({ by: ['pushStatus'], where: { createdAt: inPeriod }, _count: true }),
    prisma.supportTicket.count({ where: { createdAt: inPeriod } }),
    prisma.supportTicket.count({ where: { resolvedAt: inPeriod } }),
    prisma.supportTicket.groupBy({ by: ['priority'], where: { status: { in: ['OPEN', 'IN_PROGRESS'] } }, _count: true }),
    prisma.supportTicket.findMany({
      where: { createdAt: inPeriod, firstResponseAt: { not: null } },
      select: { createdAt: true, firstResponseAt: true },
    }),
  ]);

  const appts = countBy(apptByStatus.map((r) => ({ key: r.status, n: r._count })));
  const finished = (appts.COMPLETED ?? 0) + (appts.NO_SHOW ?? 0);
  const total = Object.values(appts).reduce<number>((a, b) => a + (b ?? 0), 0);
  const ai = countBy(aiByKind.map((r) => ({ key: r.kind ?? 'unknown', n: r._count })));
  const aiTotal = Object.values(ai).reduce<number>((a, b) => a + (b ?? 0), 0);
  const fb = countBy(aiFeedback.map((r) => ({ key: String(r.rating), n: r._count })));
  const responseHours = responded.map((t) => (t.firstResponseAt!.getTime() - t.createdAt.getTime()) / 3_600_000);

  return {
    period: { ...period, start, end },
    users: { newPatients, newDoctors, activeUsers },
    doctors: {
      pendingVerification: pendingDoctors,
      oldestPendingHours: oldestPending ? Math.round((now.getTime() - oldestPending.createdAt.getTime()) / 3_600_000) : null,
    },
    appointments: {
      total,
      byStatus: appts,
      bookingsCreated,
      // Of visits that were due to happen, how many did.
      completionRate: ratio(appts.COMPLETED ?? 0, finished),
      noShowRate: ratio(appts.NO_SHOW ?? 0, finished),
      cancellationRate: ratio(appts.CANCELLED ?? 0, total),
    },
    records: { uploaded: recordsUploaded, quarantined: recordsQuarantined },
    prescriptions: { issued: prescriptionsIssued },
    ai: {
      answers: aiTotal,
      byKind: ai,
      emergencyRate: ratio(ai.emergency ?? 0, aiTotal),
      insufficientRate: ratio(ai.insufficient ?? 0, aiTotal),
      feedback: { helpful: fb['1'] ?? 0, notHelpful: fb['-1'] ?? 0 },
      flaggedAwaitingReview: aiFlaggedUnreviewed,
    },
    notifications: { pushByStatus: countBy(pushByStatus.map((r) => ({ key: r.pushStatus, n: r._count }))) },
    support: {
      created: ticketsCreated,
      resolved: ticketsResolved,
      openByPriority: countBy(openTickets.map((r) => ({ key: r.priority, n: r._count }))),
      avgFirstResponseHours: responseHours.length
        ? Math.round((responseHours.reduce((a, b) => a + b, 0) / responseHours.length) * 10) / 10
        : null,
    },
  };
}

/** AI answers that need a human look: thumbs-down, emergencies, refusals. */
export function flaggedWhere(): Prisma.AiMessageWhereInput {
  return {
    role: 'ASSISTANT',
    OR: [{ feedback: { some: { rating: { lt: 0 } } } }, { safetyStatus: { in: ['EMERGENCY_ESCALATED', 'REFUSED'] } }],
  };
}

// ───────────────────────────── Time series ─────────────────────────────

/**
 * Daily counts. Table and column names come only from this fixed list, never
 * from the request, so the raw SQL below cannot be injected.
 */
const SERIES = {
  new_patients: { table: 'user_roles', column: 'createdAt', where: "role = 'PATIENT'" },
  new_doctors: { table: 'user_roles', column: 'createdAt', where: "role = 'DOCTOR'" },
  appointments_booked: { table: 'appointments', column: 'createdAt', where: null },
  appointments_completed: { table: 'appointments', column: 'completedAt', where: "status = 'COMPLETED'" },
  appointments_cancelled: { table: 'appointments', column: 'cancelledAt', where: "status = 'CANCELLED'" },
  records_uploaded: { table: 'medical_records', column: 'createdAt', where: "status = 'AVAILABLE'" },
  ai_questions: { table: 'ai_messages', column: 'createdAt', where: "role = 'USER'" },
  ai_emergencies: { table: 'ai_messages', column: 'createdAt', where: "safetyStatus = 'EMERGENCY_ESCALATED'" },
  support_tickets: { table: 'support_tickets', column: 'createdAt', where: null },
} as const;

export type SeriesMetric = keyof typeof SERIES;
export const SERIES_METRICS = Object.keys(SERIES) as [SeriesMetric, ...SeriesMetric[]];

export async function timeSeries(metric: SeriesMetric, period: Period) {
  const { start, end } = periodBounds(period);
  const def = SERIES[metric];
  // Fixed UTC offset of the time zone at the start of the period (exact for Asia/Dhaka, which has no DST).
  const offsetMinutes = Math.round((Date.UTC(...ymd(period.from)) - start.getTime()) / 60_000);
  const col = Prisma.raw(`\`${def.column}\``);

  const rows = await prisma.$queryRaw<{ day: string; n: bigint | number }[]>`
    SELECT DATE_FORMAT(DATE_ADD(${col}, INTERVAL ${offsetMinutes} MINUTE), '%Y-%m-%d') AS day, COUNT(*) AS n
    FROM ${Prisma.raw(`\`${def.table}\``)}
    WHERE ${col} >= ${start} AND ${col} < ${end} ${def.where ? Prisma.raw(`AND ${def.where}`) : Prisma.empty}
    GROUP BY day
    ORDER BY day`;

  const counts = new Map(rows.map((r) => [r.day, Number(r.n)]));
  const points: { date: string; count: number }[] = [];
  for (let d = period.from; d <= period.to; d = addDays(d, 1)) points.push({ date: d, count: counts.get(d) ?? 0 });
  return { metric, timezone: period.timezone, total: points.reduce((a, p) => a + p.count, 0), points };
}

function ymd(date: string): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return [y, m - 1, d];
}

export function toCsv(series: Awaited<ReturnType<typeof timeSeries>>) {
  return ['date,count', ...series.points.map((p) => `${p.date},${p.count}`)].join('\n') + '\n';
}
