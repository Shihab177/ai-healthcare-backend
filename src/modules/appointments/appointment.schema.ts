import { z } from 'zod';
import { paginationQuery } from '../../common/validation/common.schema.js';

const instant = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value));

export const holdSlotSchema = z
  .object({
    doctorId: z.uuid(),
    startsAt: instant,
  })
  .strict();

/** Book a slot held earlier (slotId) or book a time directly (doctorId + startsAt). */
export const bookAppointmentSchema = z
  .object({
    slotId: z.uuid().optional(),
    doctorId: z.uuid().optional(),
    startsAt: instant.optional(),
    type: z.enum(['IN_PERSON', 'ONLINE']),
    /**
     * Where an in-person visit happens: one of the doctor's active clinics.
     * Optional when the doctor works at one clinic (it is used) or at none.
     */
    clinicId: z.uuid().optional(),
    reason: z.string().trim().max(1000).optional(),
  })
  .strict()
  .refine((d) => d.slotId || (d.doctorId && d.startsAt), {
    message: 'Provide slotId, or doctorId and startsAt',
    path: ['slotId'],
  })
  .refine((d) => d.type === 'IN_PERSON' || !d.clinicId, {
    message: 'A clinic can only be chosen for an in-person visit',
    path: ['clinicId'],
  });

export const rescheduleSchema = z.object({ startsAt: instant }).strict();

export const cancelSchema = z
  .object({ reason: z.string().trim().min(3).max(500).optional() })
  .strict();

export const completeSchema = z
  .object({
    followUp: z
      .object({
        instructions: z.string().trim().min(3).max(2000),
        dueAt: instant.optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const addNoteSchema = z.object({ note: z.string().trim().min(1).max(10_000) }).strict();

const statusEnum = z.enum(['REQUESTED', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'NO_SHOW']);

export const patientListQuery = paginationQuery.extend({
  scope: z.enum(['upcoming', 'past', 'all']).default('upcoming'),
  status: statusEnum.optional(),
});

export const doctorListQuery = paginationQuery.extend({
  /** Local date in the doctor's time zone; shows that day only. */
  date: z.iso.date().optional(),
  scope: z.enum(['upcoming', 'past', 'all']).default('upcoming'),
  status: statusEnum.optional(),
});

export type BookAppointmentInput = z.infer<typeof bookAppointmentSchema>;
