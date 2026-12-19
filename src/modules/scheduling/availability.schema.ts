import { z } from 'zod';
import { isValidTimeZone, timeToMinutes } from '../../common/utils/time.js';
import { SchedulingPolicy } from './scheduling.policy.js';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time must be HH:mm (24-hour)');

export const timeZoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine(isValidTimeZone, 'Unknown time zone, use an IANA name such as Asia/Dhaka');

const ruleSchema = z
  .object({
    weekday: z.number().int().min(0).max(6),
    startTime: hhmm,
    endTime: hhmm,
    slotMinutes: z.number().int().min(5).max(120).default(15),
  })
  .strict();

export const setAvailabilitySchema = z
  .object({
    timezone: timeZoneSchema.default('Asia/Dhaka'),
    rules: z.array(ruleSchema).max(50),
  })
  .strict()
  .superRefine((data, ctx) => {
    data.rules.forEach((rule, i) => {
      const start = timeToMinutes(rule.startTime);
      const end = timeToMinutes(rule.endTime);
      if (end <= start) {
        ctx.addIssue({ code: 'custom', path: ['rules', i, 'endTime'], message: 'End time must be after start time' });
      } else if (end - start < rule.slotMinutes) {
        ctx.addIssue({ code: 'custom', path: ['rules', i, 'slotMinutes'], message: 'Window is shorter than one slot' });
      }
    });

    // Rules on the same weekday must not overlap, otherwise slots would collide.
    for (let i = 0; i < data.rules.length; i++) {
      for (let j = i + 1; j < data.rules.length; j++) {
        const a = data.rules[i]!;
        const b = data.rules[j]!;
        if (
          a.weekday === b.weekday &&
          timeToMinutes(a.startTime) < timeToMinutes(b.endTime) &&
          timeToMinutes(b.startTime) < timeToMinutes(a.endTime)
        ) {
          ctx.addIssue({ code: 'custom', path: ['rules', j], message: `Overlaps rule ${i} on the same weekday` });
        }
      }
    }
  });

export const availabilityQuery = z.object({
  /** Local date in the doctor's time zone. Defaults to today. */
  from: z.iso.date().optional(),
  days: z.coerce.number().int().min(1).max(SchedulingPolicy.MAX_AVAILABILITY_QUERY_DAYS).default(7),
});

export const createTimeOffSchema = z
  .object({
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
    reason: z.string().trim().max(255).optional(),
  })
  .strict()
  .transform((d) => ({ startsAt: new Date(d.startsAt), endsAt: new Date(d.endsAt), reason: d.reason }))
  .superRefine((d, ctx) => {
    if (d.endsAt <= d.startsAt) {
      ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'End must be after start' });
    }
    if (d.endsAt <= new Date()) {
      ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'Time off must end in the future' });
    }
    if (d.endsAt.getTime() - d.startsAt.getTime() > SchedulingPolicy.MAX_TIME_OFF_DAYS * 86_400_000) {
      ctx.addIssue({
        code: 'custom',
        path: ['endsAt'],
        message: `Time off cannot exceed ${SchedulingPolicy.MAX_TIME_OFF_DAYS} days`,
      });
    }
  });

export type SetAvailabilityInput = z.infer<typeof setAvailabilitySchema>;
export type CreateTimeOffInput = z.infer<typeof createTimeOffSchema>;
