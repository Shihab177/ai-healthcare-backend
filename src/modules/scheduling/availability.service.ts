import { AppError } from '../../common/errors/app-error.js';
import {
  addDays,
  addMinutes,
  localDateOf,
  minutesToTime,
  rangesOverlap,
  timeToMinutes,
  weekdayOf,
  zonedTimeToUtc,
} from '../../common/utils/time.js';
import { prisma } from '../../database/prisma.js';
import { recordAudit } from '../audit-logs/audit-log.service.js';
import type { CreateTimeOffInput, SetAvailabilityInput } from './availability.schema.js';
import { ACTIVE_APPOINTMENT_STATUSES, SchedulingPolicy } from './scheduling.policy.js';

const DEFAULT_TZ = 'Asia/Dhaka';

export interface FreeSlot {
  startsAt: Date;
  endsAt: Date;
  /** Local wall-clock start in the doctor's time zone, for display. */
  localTime: string;
}

/** Doctors that patients may see and book: approved and active. */
export async function getBookableDoctor(doctorId: string) {
  const doctor = await prisma.doctorProfile.findFirst({
    where: { id: doctorId, verificationStatus: 'APPROVED', user: { status: 'ACTIVE' } },
    select: { id: true, userId: true, consultationFee: true, currency: true, autoConfirmBookings: true },
  });
  if (!doctor) throw AppError.notFound('Doctor');
  return doctor;
}

// ─────────────────────── Weekly rules (doctor) ───────────────────────

export async function getAvailabilityRules(doctorId: string) {
  const rules = await prisma.doctorAvailability.findMany({
    where: { doctorId },
    orderBy: [{ weekday: 'asc' }, { startTime: 'asc' }],
    select: { id: true, weekday: true, startTime: true, endTime: true, slotMinutes: true, timezone: true },
  });
  return { timezone: rules[0]?.timezone ?? DEFAULT_TZ, rules };
}

/**
 * Replaces the whole weekly schedule. Existing appointments keep their
 * times; only future free slots change.
 */
export async function setAvailabilityRules(userId: string, doctorId: string, input: SetAvailabilityInput, ip?: string) {
  await prisma.$transaction(async (tx) => {
    await tx.doctorAvailability.deleteMany({ where: { doctorId } });
    if (input.rules.length) {
      await tx.doctorAvailability.createMany({
        data: input.rules.map((rule) => ({ doctorId, timezone: input.timezone, ...rule })),
      });
    }
    await recordAudit(
      {
        actorId: userId,
        action: 'DOCTOR_AVAILABILITY_UPDATED',
        resourceType: 'doctor_profile',
        resourceId: doctorId,
        ip,
        metadata: { rules: input.rules.length, timezone: input.timezone },
      },
      tx,
    );
  });
  return getAvailabilityRules(doctorId);
}

// ─────────────────────────── Time off (doctor) ───────────────────────────

export async function listTimeOff(doctorId: string) {
  return prisma.doctorTimeOff.findMany({
    where: { doctorId, endsAt: { gt: new Date() } },
    orderBy: { startsAt: 'asc' },
  });
}

export async function addTimeOff(userId: string, doctorId: string, input: CreateTimeOffInput, ip?: string) {
  // Do not silently strand patients: active appointments must be handled first.
  const clashing = await prisma.appointment.count({
    where: {
      doctorId,
      status: { in: [...ACTIVE_APPOINTMENT_STATUSES] },
      startsAt: { lt: input.endsAt },
      endsAt: { gt: input.startsAt },
    },
  });
  if (clashing > 0) {
    throw new AppError(
      409,
      'APPOINTMENTS_IN_RANGE',
      `You have ${clashing} active appointment(s) in this period. Cancel or reschedule them first`,
      { count: clashing },
    );
  }

  const timeOff = await prisma.doctorTimeOff.create({
    data: { doctorId, startsAt: input.startsAt, endsAt: input.endsAt, reason: input.reason ?? null },
  });
  await recordAudit({ actorId: userId, action: 'DOCTOR_TIME_OFF_ADDED', resourceType: 'doctor_time_off', resourceId: timeOff.id, ip });
  return timeOff;
}

export async function removeTimeOff(userId: string, doctorId: string, id: string, ip?: string) {
  const { count } = await prisma.doctorTimeOff.deleteMany({ where: { id, doctorId } });
  if (count === 0) throw AppError.notFound('Time off');
  await recordAudit({ actorId: userId, action: 'DOCTOR_TIME_OFF_REMOVED', resourceType: 'doctor_time_off', resourceId: id, ip });
}

// ─────────────────────────── Free slots ───────────────────────────

/**
 * Computes bookable times from the weekly rules, minus time off, active
 * appointments and other patients' unexpired holds. A hold by `viewerPatientId`
 * stays visible to that patient so they can complete their booking.
 */
export async function computeFreeSlots(
  doctorId: string,
  fromDate: string | undefined,
  days: number,
  viewerPatientId?: string,
) {
  const rules = await prisma.doctorAvailability.findMany({ where: { doctorId } });
  const timezone = rules[0]?.timezone ?? DEFAULT_TZ;
  const now = new Date();
  const from = fromDate ?? localDateOf(now, timezone);

  const result: { date: string; slots: FreeSlot[] }[] = [];
  if (rules.length === 0) return { timezone, days: result };

  const rangeStart = zonedTimeToUtc(from, '00:00', timezone);
  const rangeEnd = zonedTimeToUtc(addDays(from, days), '00:00', timezone);

  const [timeOff, appointments, blockedSlots] = await Promise.all([
    prisma.doctorTimeOff.findMany({
      where: { doctorId, startsAt: { lt: rangeEnd }, endsAt: { gt: rangeStart } },
      select: { startsAt: true, endsAt: true },
    }),
    prisma.appointment.findMany({
      where: {
        doctorId,
        status: { in: [...ACTIVE_APPOINTMENT_STATUSES] },
        startsAt: { lt: rangeEnd },
        endsAt: { gt: rangeStart },
      },
      select: { startsAt: true, endsAt: true },
    }),
    prisma.appointmentSlot.findMany({
      where: {
        doctorId,
        startsAt: { gte: rangeStart, lt: rangeEnd },
        OR: [
          { status: 'BLOCKED' },
          {
            status: 'HELD',
            heldUntil: { gt: now },
            ...(viewerPatientId ? { NOT: { heldByPatientId: viewerPatientId } } : {}),
          },
        ],
      },
      select: { startsAt: true, endsAt: true },
    }),
  ]);

  const busy = [...timeOff, ...appointments, ...blockedSlots];
  const earliest = addMinutes(now, SchedulingPolicy.MIN_LEAD_MINUTES);
  const latest = addMinutes(now, SchedulingPolicy.MAX_ADVANCE_DAYS * 24 * 60);

  for (let i = 0; i < days; i++) {
    const date = addDays(from, i);
    const weekday = weekdayOf(date);
    const slots: FreeSlot[] = [];

    const dayRules = rules
      .filter((r) => r.weekday === weekday)
      .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime));

    for (const rule of dayRules) {
      const end = timeToMinutes(rule.endTime);
      for (let t = timeToMinutes(rule.startTime); t + rule.slotMinutes <= end; t += rule.slotMinutes) {
        const localTime = minutesToTime(t);
        const startsAt = zonedTimeToUtc(date, localTime, timezone);
        const endsAt = addMinutes(startsAt, rule.slotMinutes);
        if (startsAt < earliest || startsAt > latest) continue;
        if (busy.some((b) => rangesOverlap(startsAt, endsAt, b.startsAt, b.endsAt))) continue;
        slots.push({ startsAt, endsAt, localTime });
      }
    }
    result.push({ date, slots });
  }

  return { timezone, days: result };
}

/** Returns the free slot that starts exactly at `startsAt`, or throws. */
export async function requireFreeSlot(doctorId: string, startsAt: Date, viewerPatientId?: string) {
  const { timezone } = await getAvailabilityRules(doctorId);
  const { days } = await computeFreeSlots(doctorId, localDateOf(startsAt, timezone), 1, viewerPatientId);
  const slot = days[0]?.slots.find((s) => s.startsAt.getTime() === startsAt.getTime());
  if (!slot) {
    throw AppError.conflict('This time is not available. Please choose another slot', 'SLOT_UNAVAILABLE');
  }
  return { ...slot, timezone };
}
