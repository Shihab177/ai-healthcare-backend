import { describe, expect, it } from 'vitest';
import {
  addDays,
  localDateOf,
  localTimeOf,
  rangesOverlap,
  weekdayOf,
  zonedTimeToUtc,
} from '../src/common/utils/time.js';
import { allowedActions, checkAction } from '../src/modules/appointments/appointment.rules.js';
import { setAvailabilitySchema } from '../src/modules/scheduling/availability.schema.js';

describe('time-zone helpers', () => {
  it('converts Dhaka wall-clock time to UTC (+06:00, no DST)', () => {
    expect(zonedTimeToUtc('2026-12-20', '10:00', 'Asia/Dhaka').toISOString()).toBe('2026-12-20T04:00:00.000Z');
    expect(zonedTimeToUtc('2026-12-20', '03:00', 'Asia/Dhaka').toISOString()).toBe('2026-12-19T21:00:00.000Z');
  });

  it('handles DST zones', () => {
    expect(zonedTimeToUtc('2026-07-01', '09:00', 'America/New_York').toISOString()).toBe('2026-07-01T13:00:00.000Z');
    expect(zonedTimeToUtc('2026-01-15', '09:00', 'America/New_York').toISOString()).toBe('2026-01-15T14:00:00.000Z');
    expect(zonedTimeToUtc('2026-06-01', '09:00', 'Europe/London').toISOString()).toBe('2026-06-01T08:00:00.000Z');
  });

  it('round-trips local date and time', () => {
    const instant = new Date('2026-12-19T20:30:00.000Z'); // 02:30 next day in Dhaka
    expect(localDateOf(instant, 'Asia/Dhaka')).toBe('2026-12-20');
    expect(localTimeOf(instant, 'Asia/Dhaka')).toBe('02:30');
  });

  it('does calendar arithmetic on local dates', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(weekdayOf('2026-12-20')).toBe(0); // Sunday
    expect(weekdayOf('2026-12-25')).toBe(5); // Friday
  });

  it('detects overlapping ranges, but not touching ones', () => {
    const t = (h: number) => new Date(Date.UTC(2026, 0, 1, h));
    expect(rangesOverlap(t(9), t(10), t(9), t(10))).toBe(true);
    expect(rangesOverlap(t(9), t(11), t(10), t(12))).toBe(true);
    expect(rangesOverlap(t(9), t(10), t(10), t(11))).toBe(false);
  });
});

describe('availability schema', () => {
  it('accepts a normal weekly schedule', () => {
    const r = setAvailabilitySchema.safeParse({
      rules: [
        { weekday: 0, startTime: '10:00', endTime: '13:00', slotMinutes: 20 },
        { weekday: 0, startTime: '17:00', endTime: '21:00' },
      ],
    });
    expect(r.success).toBe(true);
    expect(r.data?.timezone).toBe('Asia/Dhaka');
  });

  it('rejects overlapping rules, inverted times, bad zones', () => {
    expect(
      setAvailabilitySchema.safeParse({
        rules: [
          { weekday: 1, startTime: '10:00', endTime: '13:00' },
          { weekday: 1, startTime: '12:00', endTime: '14:00' },
        ],
      }).success,
    ).toBe(false);
    expect(setAvailabilitySchema.safeParse({ rules: [{ weekday: 1, startTime: '13:00', endTime: '10:00' }] }).success).toBe(false);
    expect(setAvailabilitySchema.safeParse({ rules: [{ weekday: 1, startTime: '25:00', endTime: '26:00' }] }).success).toBe(false);
    expect(setAvailabilitySchema.safeParse({ timezone: 'Mars/Base', rules: [] }).success).toBe(false);
  });
});

describe('appointment state machine', () => {
  const now = new Date('2026-12-20T04:00:00.000Z');
  const at = (minutesFromNow: number) => new Date(now.getTime() + minutesFromNow * 60_000);
  const appt = (status: Parameters<typeof checkAction>[0]['status'], startIn: number, rescheduleCount = 0) => ({
    status,
    startsAt: at(startIn),
    endsAt: at(startIn + 15),
    rescheduleCount,
  });

  it('patient can cancel/reschedule only before the cutoff', () => {
    expect(allowedActions(appt('CONFIRMED', 24 * 60), 'PATIENT', now)).toEqual(['cancel', 'reschedule']);
    expect(checkAction(appt('CONFIRMED', 30), 'PATIENT', 'cancel', now)?.code).toBe('TOO_LATE_TO_CHANGE');
    expect(checkAction(appt('CONFIRMED', 24 * 60, 2), 'PATIENT', 'reschedule', now)?.code).toBe('RESCHEDULE_LIMIT');
  });

  it('doctor confirms requested appointments, patient cannot', () => {
    expect(checkAction(appt('REQUESTED', 120), 'DOCTOR', 'confirm', now)).toBeNull();
    expect(checkAction(appt('REQUESTED', 120), 'PATIENT', 'confirm', now)?.statusCode).toBe(403);
  });

  it('check-in window opens 30 minutes before start', () => {
    expect(checkAction(appt('CONFIRMED', 45), 'PATIENT', 'checkIn', now)?.code).toBe('NOT_ALLOWED_NOW');
    expect(checkAction(appt('CONFIRMED', 20), 'PATIENT', 'checkIn', now)).toBeNull();
  });

  it('doctor workflow: start -> complete, notes, no-show', () => {
    expect(allowedActions(appt('CHECKED_IN', 5), 'DOCTOR', now)).toEqual(['cancel', 'start']);
    expect(allowedActions(appt('IN_PROGRESS', -5), 'DOCTOR', now)).toEqual(['complete', 'addNote']);
    expect(allowedActions(appt('COMPLETED', -60), 'DOCTOR', now)).toEqual(['addNote']);
    expect(checkAction(appt('CONFIRMED', -10), 'DOCTOR', 'noShow', now)?.code).toBe('NOT_ALLOWED_NOW');
    expect(checkAction(appt('CONFIRMED', -10 - 15), 'DOCTOR', 'noShow', now)).toBeNull();
  });

  it('finished appointments allow nothing for patients', () => {
    for (const s of ['CANCELLED', 'COMPLETED', 'NO_SHOW'] as const) {
      expect(allowedActions(appt(s, 24 * 60), 'PATIENT', now)).toEqual([]);
    }
  });
});
