import { describe, expect, it } from 'vitest';
import { MetricValidationError, normaliseMetric } from '../src/modules/health-metrics/metric.catalog.js';
import {
  canLog,
  doseStatus,
  dosesBetween,
  nextDoseAfter,
  type DoseRule,
} from '../src/modules/medication-reminders/dose-schedule.js';
import { categoryOf } from '../src/modules/notifications/messages.js';
import { EXPO_TOKEN, ExpoPushProvider } from '../src/modules/notifications/push.provider.js';

describe('metric normalisation', () => {
  it('converts to canonical units', () => {
    expect(normaliseMetric({ type: 'BLOOD_GLUCOSE', value: 126, unit: 'mg/dL' })).toMatchObject({ value: 7, unit: 'mmol/L' });
    expect(normaliseMetric({ type: 'TEMPERATURE', value: 98.6, unit: 'F' })).toMatchObject({ value: 37, unit: 'C' });
    expect(normaliseMetric({ type: 'WEIGHT', value: 154, unit: 'lb' }).value).toBeCloseTo(69.85, 2);
    expect(normaliseMetric({ type: 'PULSE', value: 72 })).toMatchObject({ value: 72, unit: 'bpm', value2: null });
  });

  it('requires a diastolic below systolic for blood pressure', () => {
    expect(normaliseMetric({ type: 'BLOOD_PRESSURE', value: 120, value2: 80 })).toMatchObject({ value: 120, value2: 80, unit: 'mmHg' });
    expect(() => normaliseMetric({ type: 'BLOOD_PRESSURE', value: 120 })).toThrow(MetricValidationError);
    expect(() => normaliseMetric({ type: 'BLOOD_PRESSURE', value: 80, value2: 120 })).toThrow(/higher than diastolic/);
  });

  it.each([
    [{ type: 'WEIGHT' as const, value: 700 }, 'value'],
    [{ type: 'SPO2' as const, value: 101 }, 'value'],
    [{ type: 'TEMPERATURE' as const, value: 98.6 }, 'value'], // Fahrenheit sent without unit
    [{ type: 'PULSE' as const, value: 70, unit: 'mmHg' }, 'unit'],
    [{ type: 'PULSE' as const, value: 70, value2: 3 }, 'value2'],
    [{ type: 'WEIGHT' as const, value: 70, context: 'FASTING' }, 'context'],
    [{ type: 'BLOOD_GLUCOSE' as const, value: 5, context: 'LUNCH' }, 'context'],
  ])('rejects %j', (input, field) => {
    try {
      normaliseMetric(input);
      expect.unreachable();
    } catch (err) {
      expect((err as MetricValidationError).field).toBe(field);
    }
  });
});

describe('dose schedule (Asia/Dhaka, UTC+6)', () => {
  const rule: DoseRule = { reminderTime: '08:00', timezone: 'Asia/Dhaka', startDate: '2026-12-20', endDate: '2026-12-22' };

  it('finds the next dose, honouring start and end dates', () => {
    expect(nextDoseAfter(rule, new Date('2026-12-19T00:00:00Z'))?.toISOString()).toBe('2026-12-20T02:00:00.000Z');
    expect(nextDoseAfter(rule, new Date('2026-12-20T02:00:00Z'))?.toISOString()).toBe('2026-12-21T02:00:00.000Z');
    expect(nextDoseAfter(rule, new Date('2026-12-22T02:00:00Z'))).toBeNull();
    const open: DoseRule = { ...rule, startDate: null, endDate: null };
    expect(nextDoseAfter(open, new Date('2026-12-19T01:59:00Z'))?.toISOString()).toBe('2026-12-19T02:00:00.000Z');
  });

  it('lists doses in a range', () => {
    const doses = dosesBetween(rule, new Date('2026-12-18T00:00:00Z'), new Date('2026-12-30T00:00:00Z'));
    expect(doses.map((d) => d.date)).toEqual(['2026-12-20', '2026-12-21', '2026-12-22']);
  });

  it('derives dose status and the logging window', () => {
    const at = new Date('2026-12-20T02:00:00Z');
    const t = (iso: string) => new Date(iso);
    expect(doseStatus(at, null, t('2026-12-20T01:00:00Z'))).toBe('UPCOMING');
    expect(doseStatus(at, null, t('2026-12-20T05:00:00Z'))).toBe('DUE');
    expect(doseStatus(at, null, t('2026-12-20T14:01:00Z'))).toBe('MISSED');
    expect(doseStatus(at, 'TAKEN', t('2026-12-25T00:00:00Z'))).toBe('TAKEN');
    expect(canLog(at, t('2026-12-20T00:59:00Z'))).toBe(false);
    expect(canLog(at, t('2026-12-20T01:00:00Z'))).toBe(true);
    expect(canLog(at, t('2026-12-20T14:00:00Z'))).toBe(true);
    expect(canLog(at, t('2026-12-20T14:00:01Z'))).toBe(false);
  });
});

describe('push', () => {
  it('accepts only Expo tokens', () => {
    expect(EXPO_TOKEN.test('ExponentPushToken[abcdefghijklmn]')).toBe(true);
    expect(EXPO_TOKEN.test('ExpoPushToken[abcdefghijklmn]')).toBe(true);
    expect(EXPO_TOKEN.test('fcm-raw-token-123')).toBe(false);
  });

  it('maps Expo tickets to results and sends no extra content', async () => {
    let sent: unknown;
    const fakeFetch = (async (_url: string, init: RequestInit) => {
      sent = JSON.parse(init.body as string);
      return new Response(
        JSON.stringify({
          data: [
            { status: 'ok', id: '1' },
            { status: 'error', message: 'not registered', details: { error: 'DeviceNotRegistered' } },
            { status: 'error', message: 'slow down', details: { error: 'MessageRateExceeded' } },
          ],
        }),
        { status: 200 },
      );
    }) as typeof fetch;
    const provider = new ExpoPushProvider('token-x', fakeFetch);
    const msg = (n: number) => ({ token: `ExponentPushToken[device${n}xxxxxx]`, title: 'T', body: 'B', data: { notificationId: 'n' } });
    const results = await provider.send([msg(1), msg(2), msg(3)]);
    expect(results[0]).toEqual({ ok: true });
    expect(results[1]).toMatchObject({ ok: false, deviceGone: true, permanent: true });
    expect(results[2]).toMatchObject({ ok: false, deviceGone: false, permanent: false });
    expect((sent as { to: string; title: string }[])[0]).toMatchObject({ to: 'ExponentPushToken[device1xxxxxx]', title: 'T' });
  });

  it('maps notification types to preference categories', () => {
    expect(categoryOf('MEDICATION_REMINDER')).toBe('medicationReminders');
    expect(categoryOf('APPOINTMENT_REMINDER_1H')).toBe('appointmentReminders');
    expect(categoryOf('SECURITY_PASSWORD_CHANGED')).toBe('security');
    expect(categoryOf('PRESCRIPTION_ISSUED')).toBe('careUpdates');
  });
});
