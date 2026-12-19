import type { z } from 'zod';
import { AppError } from '../../common/errors/app-error.js';
import { logger } from '../../common/logger/logger.js';
import { localDateOf } from '../../common/utils/time.js';
import { prisma } from '../../database/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { isEnabled, requireEnabled } from '../feature-flags/feature-flag.service.js';
import { getPatientIdForUser } from '../patients/patient.service.js';
import { messages } from '../notifications/messages.js';
import {
  LOG_LATE_MS,
  MAX_REMINDERS_PER_PATIENT,
  NOTIFY_STALE_MS,
  canLog,
  dateOnly,
  doseAt,
  doseStatus,
  dosesBetween,
  isActiveOn,
  nextDoseAfter,
  type DoseRule,
} from './dose-schedule.js';
import type { createReminderSchema, logDoseSchema, updateReminderSchema } from './medication-reminder.schema.js';

type CreateInput = z.infer<typeof createReminderSchema>;
type UpdateInput = z.infer<typeof updateReminderSchema>;
type LogInput = z.infer<typeof logDoseSchema>;

const reminderSelect = {
  id: true,
  label: true,
  reminderTime: true,
  timezone: true,
  enabled: true,
  startDate: true,
  endDate: true,
  nextDoseAt: true,
  prescriptionItemId: true,
  createdAt: true,
  updatedAt: true,
} as const;

type ReminderRow = Prisma.MedicationReminderGetPayload<{ select: typeof reminderSelect }>;

const ruleOf = (r: Pick<ReminderRow, 'reminderTime' | 'timezone' | 'startDate' | 'endDate'>): DoseRule => ({
  reminderTime: r.reminderTime,
  timezone: r.timezone,
  startDate: dateOnly(r.startDate),
  endDate: dateOnly(r.endDate),
});

const present = (r: ReminderRow) => ({ ...r, startDate: dateOnly(r.startDate), endDate: dateOnly(r.endDate) });

const toDbDate = (d: string | null | undefined) => (d ? new Date(`${d}T00:00:00.000Z`) : d === null ? null : undefined);

async function ownReminder(patientId: string, id: string) {
  const row = await prisma.medicationReminder.findFirst({ where: { id, patientId }, select: reminderSelect });
  if (!row) throw AppError.notFound('Reminder');
  return row;
}

function checkDates(startDate: string | null, endDate: string | null) {
  if (startDate && endDate && startDate > endDate) {
    throw new AppError(400, 'VALIDATION_ERROR', 'End date must be on or after the start date', { field: 'endDate' });
  }
}

export async function createReminder(userId: string, input: CreateInput) {
  await requireEnabled('medication_reminders');
  const patientId = await getPatientIdForUser(userId);
  checkDates(input.startDate ?? null, input.endDate ?? null);

  const count = await prisma.medicationReminder.count({ where: { patientId } });
  if (count >= MAX_REMINDERS_PER_PATIENT) {
    throw AppError.conflict(`You can have at most ${MAX_REMINDERS_PER_PATIENT} reminders`, 'REMINDER_LIMIT');
  }

  let label = input.label;
  if (input.prescriptionItemId) {
    // Only items of the patient's own, issued prescriptions can be linked.
    const item = await prisma.prescriptionItem.findFirst({
      where: { id: input.prescriptionItemId, prescription: { patientId, status: 'ISSUED' } },
      select: { medicineName: true, strength: true },
    });
    if (!item) throw AppError.notFound('Prescription item');
    label ??= [item.medicineName, item.strength].filter(Boolean).join(' ');
  }
  if (!label) throw new AppError(400, 'VALIDATION_ERROR', 'A label is required', { field: 'label' });

  const rule: DoseRule = {
    reminderTime: input.reminderTime,
    timezone: input.timezone,
    startDate: input.startDate ?? null,
    endDate: input.endDate ?? null,
  };
  const row = await prisma.medicationReminder.create({
    data: {
      patientId,
      label,
      reminderTime: rule.reminderTime,
      timezone: rule.timezone,
      startDate: toDbDate(rule.startDate) ?? null,
      endDate: toDbDate(rule.endDate) ?? null,
      prescriptionItemId: input.prescriptionItemId ?? null,
      nextDoseAt: nextDoseAfter(rule, new Date()),
    },
    select: reminderSelect,
  });
  return present(row);
}

export async function listReminders(userId: string) {
  const patientId = await getPatientIdForUser(userId);
  const rows = await prisma.medicationReminder.findMany({
    where: { patientId },
    select: reminderSelect,
    orderBy: [{ enabled: 'desc' }, { reminderTime: 'asc' }],
  });
  return rows.map(present);
}

export async function updateReminder(userId: string, id: string, input: UpdateInput) {
  const patientId = await getPatientIdForUser(userId);
  const current = await ownReminder(patientId, id);

  const rule: DoseRule = {
    reminderTime: input.reminderTime ?? current.reminderTime,
    timezone: input.timezone ?? current.timezone,
    startDate: input.startDate !== undefined ? input.startDate : dateOnly(current.startDate),
    endDate: input.endDate !== undefined ? input.endDate : dateOnly(current.endDate),
  };
  checkDates(rule.startDate, rule.endDate);
  const enabled = input.enabled ?? current.enabled;

  const row = await prisma.medicationReminder.update({
    where: { id },
    data: {
      ...(input.label !== undefined ? { label: input.label } : {}),
      reminderTime: rule.reminderTime,
      timezone: rule.timezone,
      startDate: toDbDate(rule.startDate) ?? null,
      endDate: toDbDate(rule.endDate) ?? null,
      enabled,
      nextDoseAt: enabled ? nextDoseAfter(rule, new Date()) : null,
    },
    select: reminderSelect,
  });
  return present(row);
}

export async function deleteReminder(userId: string, id: string) {
  const patientId = await getPatientIdForUser(userId);
  await ownReminder(patientId, id);
  await prisma.medicationReminder.delete({ where: { id } });
}

/** The doses of one local day, with their status, for the "today" screen. */
export async function schedule(userId: string, date: string | undefined, timezone: string) {
  const patientId = await getPatientIdForUser(userId);
  const day = date ?? localDateOf(new Date(), timezone);
  const now = new Date();

  const reminders = await prisma.medicationReminder.findMany({
    where: { patientId, enabled: true },
    select: reminderSelect,
    orderBy: { reminderTime: 'asc' },
  });
  const doses = reminders
    .filter((r) => isActiveOn(ruleOf(r), day))
    .map((r) => ({ reminder: r, scheduledAt: doseAt(ruleOf(r), day) }));

  const logs = doses.length
    ? await prisma.medicationLog.findMany({
        where: { OR: doses.map((d) => ({ reminderId: d.reminder.id, scheduledAt: d.scheduledAt })) },
        select: { reminderId: true, scheduledAt: true, status: true, recordedAt: true },
      })
    : [];
  const logFor = (id: string, at: Date) => logs.find((l) => l.reminderId === id && l.scheduledAt.getTime() === at.getTime());

  return {
    date: day,
    doses: doses
      .map(({ reminder, scheduledAt }) => {
        const log = logFor(reminder.id, scheduledAt);
        return {
          reminderId: reminder.id,
          label: reminder.label,
          date: day,
          scheduledAt,
          status: doseStatus(scheduledAt, log?.status ?? null, now),
          recordedAt: log?.recordedAt ?? null,
          canLog: canLog(scheduledAt, now),
        };
      })
      .sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime()),
  };
}

/** Record a dose as taken or skipped. Recording again within the window changes the answer. */
export async function logDose(userId: string, id: string, input: LogInput) {
  const patientId = await getPatientIdForUser(userId);
  const reminder = await ownReminder(patientId, id);
  const rule = ruleOf(reminder);
  if (!isActiveOn(rule, input.date)) throw AppError.badRequest('There is no dose on this date');

  const scheduledAt = doseAt(rule, input.date);
  if (!canLog(scheduledAt, new Date())) {
    throw AppError.conflict('This dose can be recorded from 1 hour before until 12 hours after its time', 'OUTSIDE_LOG_WINDOW');
  }

  const log = await prisma.medicationLog.upsert({
    where: { reminderId_scheduledAt: { reminderId: id, scheduledAt } },
    create: { reminderId: id, scheduledAt, status: input.status },
    update: { status: input.status, recordedAt: new Date() },
    select: { id: true, scheduledAt: true, status: true, recordedAt: true },
  });
  return { reminderId: id, date: input.date, ...log };
}

/**
 * Taken / skipped / missed over the last `days`. A dose counts once it is
 * recorded or its recording window has closed. Disabled reminders count
 * only doses that were recorded.
 */
export async function adherence(userId: string, days: number) {
  const patientId = await getPatientIdForUser(userId);
  const now = new Date();
  const from = new Date(now.getTime() - days * 24 * 60 * 60_000);

  const reminders = await prisma.medicationReminder.findMany({ where: { patientId }, select: reminderSelect });
  const logs = await prisma.medicationLog.findMany({
    where: { reminder: { patientId }, scheduledAt: { gte: from, lte: now } },
    select: { reminderId: true, scheduledAt: true, status: true },
  });

  const totals = { taken: 0, skipped: 0, missed: 0 };
  const perReminder = reminders.map((r) => {
    const counts = { taken: 0, skipped: 0, missed: 0 };
    const own = logs.filter((l) => l.reminderId === r.id);
    const logged = new Map(own.map((l) => [l.scheduledAt.getTime(), l.status]));

    for (const l of own) counts[l.status === 'TAKEN' ? 'taken' : l.status === 'SKIPPED' ? 'skipped' : 'missed']++;
    if (r.enabled) {
      const start = r.createdAt > from ? r.createdAt : from;
      const closed = new Date(now.getTime() - LOG_LATE_MS);
      for (const d of dosesBetween(ruleOf(r), start, closed)) {
        if (!logged.has(d.scheduledAt.getTime())) counts.missed++;
      }
    }
    totals.taken += counts.taken;
    totals.skipped += counts.skipped;
    totals.missed += counts.missed;
    return { reminderId: r.id, label: r.label, enabled: r.enabled, ...counts, rate: rate(counts) };
  });

  return { days, from, to: now, ...totals, rate: rate(totals), reminders: perReminder };
}

function rate(c: { taken: number; skipped: number; missed: number }) {
  const total = c.taken + c.skipped + c.missed;
  return total ? Math.round((c.taken / total) * 1000) / 1000 : null;
}

// ───────────────────────────── Job ─────────────────────────────

/**
 * Create a notification for every dose that is due, then move the reminder
 * to its next dose. Safe with several workers: each reminder is claimed with
 * a conditional update, and the notification has a unique dedupe key.
 */
export async function processDueDoses(now = new Date(), batchSize = 200) {
  // Switched off: leave nextDoseAt as is; due doses older than NOTIFY_STALE_MS are skipped when it is back on.
  if (!(await isEnabled('medication_reminders'))) return { processed: 0, notified: 0 };
  const due = await prisma.medicationReminder.findMany({
    where: { enabled: true, nextDoseAt: { lte: now } },
    select: {
      ...reminderSelect,
      patient: { select: { userId: true, preferredLanguage: true } },
    },
    orderBy: { nextDoseAt: 'asc' },
    take: batchSize,
  });

  let notified = 0;
  for (const r of due) {
    const doseTime = r.nextDoseAt!;
    // Next dose strictly after both this dose and now, so a long outage does not replay old doses.
    const next = nextDoseAfter(ruleOf(r), doseTime > now ? doseTime : now);

    const { count } = await prisma.medicationReminder.updateMany({
      where: { id: r.id, nextDoseAt: doseTime },
      data: { nextDoseAt: next },
    });
    if (!count) continue; // another worker took it

    if (now.getTime() - doseTime.getTime() > NOTIFY_STALE_MS) continue;
    const text = messages.medicationReminder(r.patient.preferredLanguage);
    const { count: created } = await prisma.notification.createMany({
      data: [
        {
          userId: r.patient.userId,
          type: 'MEDICATION_REMINDER',
          title: text.title,
          bodyTemplate: text.body,
          data: { reminderId: r.id, scheduledAt: doseTime.toISOString(), date: localDateOf(doseTime, r.timezone) },
          dedupeKey: `med:${r.id}:${doseTime.toISOString()}`,
        },
      ],
      skipDuplicates: true,
    });
    notified += created;
  }
  if (notified) logger.info({ notified }, 'Medication reminders created');
  return { processed: due.length, notified };
}
