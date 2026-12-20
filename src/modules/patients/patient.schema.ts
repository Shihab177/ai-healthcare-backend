import { z } from 'zod';
import { phoneSchema } from '../../common/validation/common.schema.js';
import { CONSENT_PURPOSE_NAMES } from './consent.policy.js';

const isoDate = z.iso.date(); // YYYY-MM-DD

export const updatePatientSchema = z
  .object({
    fullName: z.string().trim().min(2).max(150),
    dateOfBirth: isoDate
      .refine((value) => new Date(value) <= new Date(), 'Date of birth cannot be in the future')
      .nullable(),
    sex: z.string().trim().max(30).nullable(),
    preferredLanguage: z.enum(['EN', 'BN']),
    addressLine: z.string().trim().max(255).nullable(),
    city: z.string().trim().max(100).nullable(),
    country: z
      .string()
      .trim()
      .length(2)
      .transform((value) => value.toUpperCase())
      .nullable(),
    emergencyContactName: z.string().trim().max(150).nullable(),
    emergencyContactPhone: phoneSchema.nullable(),
    // Patient-entered blood group is stored as unverified.
    bloodGroup: z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']).nullable(),
  })
  .partial()
  .strict();

export const createAllergySchema = z
  .object({
    allergen: z.string().trim().min(1).max(200),
    reaction: z.string().trim().max(255).optional(),
    severity: z.enum(['MILD', 'MODERATE', 'SEVERE', 'UNKNOWN']).default('UNKNOWN'),
  })
  .strict();

export const createConditionSchema = z
  .object({
    conditionName: z.string().trim().min(1).max(200),
    status: z.enum(['ACTIVE', 'RESOLVED', 'UNKNOWN']).default('UNKNOWN'),
  })
  .strict();

export const createMedicationSchema = z
  .object({
    medicationName: z.string().trim().min(1).max(200),
    strength: z.string().trim().max(100).optional(),
    instructions: z.string().trim().max(2000).optional(),
    startDate: isoDate.optional(),
    endDate: isoDate.optional(),
    status: z.enum(['ACTIVE', 'STOPPED', 'COMPLETED']).default('ACTIVE'),
  })
  .strict()
  .refine((d) => !d.startDate || !d.endDate || d.startDate <= d.endDate, {
    message: 'End date must be after start date',
    path: ['endDate'],
  });

export const grantConsentSchema = z
  .object({
    purpose: z.enum(CONSENT_PURPOSE_NAMES),
    /** Version of the consent text the app showed to the patient. */
    version: z.string().trim().min(1).max(20),
  })
  .strict();
