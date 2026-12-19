import { z } from 'zod';
import { isValidTimeZone } from '../../common/utils/time.js';

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time must be HH:mm (24-hour)');
const timezone = z.string().refine(isValidTimeZone, 'Unknown time zone');

export const createReminderSchema = z
  .object({
    /** Shown only inside the app, never in a push notification. Defaults to the medicine name. */
    label: z.string().trim().min(1).max(200).optional(),
    reminderTime: time,
    timezone: timezone.default('Asia/Dhaka'),
    startDate: z.iso.date().optional(),
    endDate: z.iso.date().optional(),
    /** Link to an item of one of the patient's issued prescriptions. */
    prescriptionItemId: z.uuid().optional(),
  })
  .strict();

export const updateReminderSchema = z
  .object({
    label: z.string().trim().min(1).max(200).optional(),
    reminderTime: time.optional(),
    timezone: timezone.optional(),
    enabled: z.boolean().optional(),
    startDate: z.iso.date().nullable().optional(),
    endDate: z.iso.date().nullable().optional(),
  })
  .strict();

export const scheduleQuery = z.object({
  date: z.iso.date().optional(),
  timezone: timezone.default('Asia/Dhaka'),
});

export const logDoseSchema = z
  .object({
    /** The local date of the dose, in the reminder's time zone. */
    date: z.iso.date(),
    status: z.enum(['TAKEN', 'SKIPPED']),
  })
  .strict();

export const adherenceQuery = z.object({ days: z.coerce.number().int().min(1).max(90).default(7) });
