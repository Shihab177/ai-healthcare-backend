import { z } from 'zod';
import { paginationQuery } from '../../common/validation/common.schema.js';

export const listDoctorsQuery = paginationQuery.extend({
  q: z.string().trim().min(1).max(100).optional(),
  specialtyId: z.uuid().optional(),
  maxFee: z.coerce.number().nonnegative().optional(),
  language: z.string().trim().max(20).optional(),
  clinicId: z.uuid().optional(),
  /** City of a clinic the doctor works at. */
  city: z.string().trim().min(1).max(100).optional(),
});

const profileFields = {
  bio: z.string().trim().max(3000),
  experienceYears: z.number().int().min(0).max(70),
  consultationFee: z.number().nonnegative().max(1_000_000),
  languages: z.array(z.string().trim().min(2).max(20)).max(10),
  specialtyIds: z.array(z.uuid()).min(1).max(5),
};

export const applySchema = z
  .object({
    registrationNumber: z.string().trim().min(3).max(100),
    credentialType: z.string().trim().min(2).max(100).default('MEDICAL_COUNCIL_REGISTRATION'),
    /** Reference to an uploaded credential document (filled in once uploads exist). */
    credentialRef: z.string().trim().max(255).optional(),
    ...profileFields,
  })
  .strict();

export const updateDoctorSchema = z
  .object({
    ...profileFields,
    /** false = every booking waits for the doctor to confirm it. */
    autoConfirmBookings: z.boolean(),
  })
  .partial()
  .strict();

export type ApplyInput = z.infer<typeof applySchema>;
export type UpdateDoctorInput = z.infer<typeof updateDoctorSchema>;
