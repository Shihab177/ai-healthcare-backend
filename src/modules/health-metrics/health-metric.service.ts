import type { z } from 'zod';
import { AppError } from '../../common/errors/app-error.js';
import type { Pagination } from '../../common/validation/common.schema.js';
import { paginated, toSkipTake } from '../../common/validation/common.schema.js';
import { addDays, localDateOf, zonedTimeToUtc } from '../../common/utils/time.js';
import { prisma } from '../../database/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { recordAudit } from '../audit-logs/audit-log.service.js';
import { requireEnabled } from '../feature-flags/feature-flag.service.js';
import { getPatientIdForUser } from '../patients/patient.service.js';
import type { listMetricsQuery, recordMetricSchema, seriesQuery } from './health-metric.schema.js';
import { METRIC_TYPES, MetricValidationError, normaliseMetric, type MetricType } from './metric.catalog.js';

type RecordInput = z.infer<typeof recordMetricSchema>;
type ListFilters = Omit<z.infer<typeof listMetricsQuery>, 'page' | 'pageSize'>;
type SeriesInput = z.infer<typeof seriesQuery>;

/** Allowed clock skew for "measured in the future". */
const FUTURE_SKEW_MS = 5 * 60_000;
const MAX_AGE_YEARS = 10;
const MAX_SERIES_DAYS = 366;

/** A doctor may see a patient's metrics from 24 h before a confirmed visit until 7 days after it is completed. */
const CARE_BEFORE_MS = 24 * 60 * 60_000;
const CARE_AFTER_MS = 7 * 24 * 60 * 60_000;

const metricSelect = {
  id: true,
  metricType: true,
  value: true,
  value2: true,
  unit: true,
  context: true,
  measuredAt: true,
  source: true,
  notes: true,
  clientRef: true,
  createdAt: true,
  recordedBy: { select: { id: true, fullName: true } },
} as const;

type MetricRow = Prisma.HealthMetricGetPayload<{ select: typeof metricSelect }>;

function present(m: MetricRow) {
  return {
    id: m.id,
    type: m.metricType,
    value: Number(m.value),
    value2: m.value2 === null ? null : Number(m.value2),
    unit: m.unit,
    context: m.context,
    measuredAt: m.measuredAt,
    source: m.source,
    notes: m.notes,
    clientRef: m.clientRef,
    createdAt: m.createdAt,
    // Show who entered it only for clinician entries ("Entered by Dr ...").
    recordedBy: m.source === 'CLINICIAN_ENTERED' ? m.recordedBy : null,
  };
}

function validateMeasuredAt(iso: string): Date {
  const at = new Date(iso);
  if (at.getTime() > Date.now() + FUTURE_SKEW_MS) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Measurement time cannot be in the future', { field: 'measuredAt' });
  }
  const oldest = new Date();
  oldest.setFullYear(oldest.getFullYear() - MAX_AGE_YEARS);
  if (at < oldest) throw new AppError(400, 'VALIDATION_ERROR', 'Measurement time is too old', { field: 'measuredAt' });
  return at;
}

async function createMetric(
  patientId: string,
  recordedById: string,
  source: 'PATIENT_REPORTED' | 'CLINICIAN_ENTERED',
  input: RecordInput,
) {
  let normalised;
  try {
    normalised = normaliseMetric(input);
  } catch (err) {
    if (err instanceof MetricValidationError) {
      throw new AppError(400, 'VALIDATION_ERROR', err.message, { field: err.field });
    }
    throw err;
  }
  const measuredAt = validateMeasuredAt(input.measuredAt);

  const findExisting = () =>
    input.clientRef
      ? prisma.healthMetric.findUnique({
          where: { patientId_clientRef: { patientId, clientRef: input.clientRef } },
          select: metricSelect,
        })
      : null;

  // Idempotent retry: the same clientRef returns the entry that already exists.
  const existing = await findExisting();
  if (existing) return { metric: present(existing), created: false };

  try {
    const row = await prisma.healthMetric.create({
      data: {
        patientId,
        metricType: input.type,
        value: normalised.value,
        value2: normalised.value2,
        unit: normalised.unit,
        context: normalised.context,
        measuredAt,
        source,
        notes: input.notes ?? null,
        clientRef: input.clientRef ?? null,
        recordedById,
      },
      select: metricSelect,
    });
    return { metric: present(row), created: true };
  } catch (err) {
    // Two retries raced: the unique (patientId, clientRef) index let one win.
    if ((err as { code?: string }).code === 'P2002') {
      const winner = await findExisting();
      if (winner) return { metric: present(winner), created: false };
    }
    throw err;
  }
}

function listWhere(patientId: string, filters: ListFilters): Prisma.HealthMetricWhereInput {
  return {
    patientId,
    ...(filters.type ? { metricType: filters.type } : {}),
    ...(filters.from || filters.to
      ? {
          measuredAt: {
            ...(filters.from ? { gte: new Date(filters.from) } : {}),
            ...(filters.to ? { lte: new Date(filters.to) } : {}),
          },
        }
      : {}),
  };
}

async function listFor(patientId: string, filters: ListFilters, page: Pagination) {
  const where = listWhere(patientId, filters);
  const [items, total] = await Promise.all([
    prisma.healthMetric.findMany({ where, select: metricSelect, orderBy: { measuredAt: 'desc' }, ...toSkipTake(page) }),
    prisma.healthMetric.count({ where }),
  ]);
  return paginated(items.map(present), total, page);
}

// ───────────────────────────── Patient ─────────────────────────────

export async function recordOwnMetric(userId: string, input: RecordInput) {
  await requireEnabled('health_tracking');
  const patientId = await getPatientIdForUser(userId);
  return createMetric(patientId, userId, 'PATIENT_REPORTED', input);
}

export async function listOwnMetrics(userId: string, filters: ListFilters, page: Pagination) {
  return listFor(await getPatientIdForUser(userId), filters, page);
}

/** Latest reading of each type, for the home dashboard. */
export async function summary(userId: string) {
  const patientId = await getPatientIdForUser(userId);
  const latest = await Promise.all(
    METRIC_TYPES.map((type) =>
      prisma.healthMetric.findFirst({ where: { patientId, metricType: type }, select: metricSelect, orderBy: { measuredAt: 'desc' } }),
    ),
  );
  return METRIC_TYPES.map((type, i) => ({ type, latest: latest[i] ? present(latest[i]) : null }));
}

/** Daily min / max / average in the patient's time zone, for trend charts. */
export async function series(userId: string, input: SeriesInput) {
  const patientId = await getPatientIdForUser(userId);
  if (input.from > input.to) throw AppError.badRequest('"from" must be on or before "to"');
  const from = zonedTimeToUtc(input.from, '00:00', input.timezone);
  const to = zonedTimeToUtc(addDays(input.to, 1), '00:00', input.timezone);
  if (to.getTime() - from.getTime() > MAX_SERIES_DAYS * 24 * 60 * 60_000 + 2 * 60 * 60_000) {
    throw AppError.badRequest(`A series can cover at most ${MAX_SERIES_DAYS} days`);
  }

  const rows = await prisma.healthMetric.findMany({
    where: { patientId, metricType: input.type, measuredAt: { gte: from, lt: to } },
    select: { value: true, value2: true, measuredAt: true },
    orderBy: { measuredAt: 'asc' },
  });

  type Bucket = { values: number[]; values2: number[] };
  const buckets = new Map<string, Bucket>();
  for (const r of rows) {
    const day = localDateOf(r.measuredAt, input.timezone);
    const b = buckets.get(day) ?? { values: [], values2: [] };
    b.values.push(Number(r.value));
    if (r.value2 !== null) b.values2.push(Number(r.value2));
    buckets.set(day, b);
  }

  const stats = (v: number[]) =>
    v.length
      ? { min: Math.min(...v), max: Math.max(...v), avg: Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 100) / 100 }
      : null;

  return {
    type: input.type as MetricType,
    timezone: input.timezone,
    points: [...buckets.entries()].map(([date, b]) => ({
      date,
      count: b.values.length,
      value: stats(b.values),
      value2: stats(b.values2),
    })),
  };
}

/** Patients can delete what they entered. Clinician entries stay part of the clinical record. */
export async function deleteOwnMetric(userId: string, id: string) {
  const patientId = await getPatientIdForUser(userId);
  const row = await prisma.healthMetric.findFirst({ where: { id, patientId }, select: { source: true } });
  if (!row) throw AppError.notFound('Health metric');
  if (row.source === 'CLINICIAN_ENTERED') {
    throw AppError.forbidden('Readings entered by a doctor cannot be deleted', 'CLINICIAN_ENTRY');
  }
  await prisma.healthMetric.delete({ where: { id } });
}

// ───────────────────────────── Doctor ─────────────────────────────

/**
 * A doctor sees a patient's readings only around a real appointment between
 * them: from 24 h before a confirmed visit, during it, and until 7 days after
 * it is completed. Entering readings is allowed only during the visit.
 */
async function assertCareRelationship(doctorUserId: string, patientId: string, mode: 'read' | 'write') {
  const doctor = await prisma.doctorProfile.findUnique({
    where: { userId: doctorUserId },
    select: { id: true, verificationStatus: true },
  });
  if (doctor?.verificationStatus !== 'APPROVED') throw AppError.forbidden('Only verified doctors can view patient readings');

  const now = Date.now();
  const during = { status: { in: ['CHECKED_IN', 'IN_PROGRESS'] as ('CHECKED_IN' | 'IN_PROGRESS')[] } };
  const or: Prisma.AppointmentWhereInput[] =
    mode === 'write'
      ? [during]
      : [
          during,
          { status: 'CONFIRMED', startsAt: { lte: new Date(now + CARE_BEFORE_MS), gte: new Date(now - CARE_BEFORE_MS) } },
          { status: 'COMPLETED', completedAt: { gte: new Date(now - CARE_AFTER_MS) } },
        ];

  const appointment = await prisma.appointment.findFirst({
    where: { doctorId: doctor.id, patientId, OR: or },
    select: { id: true },
  });
  if (!appointment) {
    // 404: do not confirm whether this patient exists to doctors without a relationship.
    throw new AppError(
      404,
      'NO_CARE_RELATIONSHIP',
      mode === 'write'
        ? 'Readings can only be entered during an appointment with this patient'
        : 'No current appointment with this patient',
    );
  }
  return appointment.id;
}

export async function listPatientMetricsForDoctor(
  doctorUserId: string,
  patientId: string,
  filters: ListFilters,
  page: Pagination,
  ip?: string,
) {
  const appointmentId = await assertCareRelationship(doctorUserId, patientId, 'read');
  const result = await listFor(patientId, filters, page);
  await recordAudit({
    actorId: doctorUserId,
    action: 'HEALTH_METRICS_VIEWED',
    resourceType: 'PatientProfile',
    resourceId: patientId,
    ip,
    metadata: { appointmentId, type: filters.type ?? null },
  });
  return result;
}

export async function recordMetricForPatient(doctorUserId: string, patientId: string, input: RecordInput, ip?: string) {
  const appointmentId = await assertCareRelationship(doctorUserId, patientId, 'write');
  const result = await createMetric(patientId, doctorUserId, 'CLINICIAN_ENTERED', input);
  if (result.created) {
    await recordAudit({
      actorId: doctorUserId,
      action: 'HEALTH_METRIC_RECORDED',
      resourceType: 'HealthMetric',
      resourceId: result.metric.id,
      ip,
      metadata: { appointmentId, patientId, type: input.type },
    });
  }
  return result;
}
