import { addDays, localDateOf, zonedTimeToUtc } from '../../common/utils/time.js';

/** Patients may record a dose from 1 hour before it is due... */
export const LOG_EARLY_MS = 60 * 60_000;
/** ...until 12 hours after. Unrecorded doses older than that count as missed. */
export const LOG_LATE_MS = 12 * 60 * 60_000;
/** A dose notification more than this late (server was down) is not sent. */
export const NOTIFY_STALE_MS = 30 * 60_000;
export const MAX_REMINDERS_PER_PATIENT = 50;

export interface DoseRule {
  /** Local "HH:mm". */
  reminderTime: string;
  timezone: string;
  /** Inclusive local dates "YYYY-MM-DD", or null for no limit. */
  startDate: string | null;
  endDate: string | null;
}

export type DoseStatus = 'TAKEN' | 'SKIPPED' | 'MISSED' | 'DUE' | 'UPCOMING';

/** Prisma returns @db.Date columns as midnight UTC. */
export function dateOnly(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

export function isActiveOn(rule: DoseRule, localDate: string): boolean {
  return (!rule.startDate || localDate >= rule.startDate) && (!rule.endDate || localDate <= rule.endDate);
}

export function doseAt(rule: DoseRule, localDate: string): Date {
  return zonedTimeToUtc(localDate, rule.reminderTime, rule.timezone);
}

/** First dose strictly after `after`, or null once the course has ended. */
export function nextDoseAfter(rule: DoseRule, after: Date): Date | null {
  let date = localDateOf(after, rule.timezone);
  if (rule.startDate && date < rule.startDate) date = rule.startDate;
  for (let i = 0; i < 3; i++) {
    const day = addDays(date, i);
    if (rule.endDate && day > rule.endDate) return null;
    const at = doseAt(rule, day);
    if (at > after) return at;
  }
  return null;
}

/** Every dose with from <= scheduledAt <= to, oldest first. */
export function dosesBetween(rule: DoseRule, from: Date, to: Date): { date: string; scheduledAt: Date }[] {
  const out: { date: string; scheduledAt: Date }[] = [];
  const last = localDateOf(to, rule.timezone);
  for (let day = addDays(localDateOf(from, rule.timezone), -1); day <= last; day = addDays(day, 1)) {
    if (!isActiveOn(rule, day)) continue;
    const at = doseAt(rule, day);
    if (at >= from && at <= to) out.push({ date: day, scheduledAt: at });
  }
  return out;
}

export function doseStatus(scheduledAt: Date, logged: 'TAKEN' | 'SKIPPED' | 'MISSED' | null, now: Date): DoseStatus {
  if (logged) return logged;
  const t = now.getTime();
  if (t < scheduledAt.getTime()) return 'UPCOMING';
  if (t <= scheduledAt.getTime() + LOG_LATE_MS) return 'DUE';
  return 'MISSED';
}

export function canLog(scheduledAt: Date, now: Date): boolean {
  const t = now.getTime();
  return t >= scheduledAt.getTime() - LOG_EARLY_MS && t <= scheduledAt.getTime() + LOG_LATE_MS;
}
