import { z } from 'zod';
import { paginationQuery, phoneSchema } from '../../common/validation/common.schema.js';

export const listClinicsQuery = paginationQuery.extend({
  q: z.string().trim().min(1).max(100).optional(),
  city: z.string().trim().min(1).max(100).optional(),
});

export const adminListClinicsQuery = listClinicsQuery.extend({
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
});

export const createClinicSchema = z
  .object({
    name: z.string().trim().min(2).max(200),
    address: z.string().trim().max(255).optional(),
    city: z.string().trim().max(100).optional(),
    phone: phoneSchema.optional(),
  })
  .strict();

export const updateClinicSchema = z
  .object({
    name: z.string().trim().min(2).max(200),
    address: z.string().trim().max(255).nullable(),
    city: z.string().trim().max(100).nullable(),
    phone: phoneSchema.nullable(),
    /** Clinics are never deleted (appointments point to them); set INACTIVE to hide one. */
    status: z.enum(['ACTIVE', 'INACTIVE']),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');

export const clinicDoctorParams = z.object({ id: z.uuid(), doctorId: z.uuid() });

export const linkDoctorSchema = z
  .object({
    role: z
      .string()
      .trim()
      .regex(/^[A-Z_]{2,50}$/, 'Use capital letters and underscores, e.g. CONSULTANT')
      .default('CONSULTANT'),
  })
  .strict();

export type ListClinicsQuery = z.infer<typeof listClinicsQuery>;
export type AdminListClinicsQuery = z.infer<typeof adminListClinicsQuery>;
export type CreateClinicInput = z.infer<typeof createClinicSchema>;
export type UpdateClinicInput = z.infer<typeof updateClinicSchema>;
