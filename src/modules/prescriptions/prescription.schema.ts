import { z } from 'zod';
import { paginationQuery } from '../../common/validation/common.schema.js';

const text = (max: number) => z.string().trim().min(1).max(max);

export const prescriptionItemSchema = z
  .object({
    medicineName: text(200),
    strength: text(100).optional(),
    /** e.g. "1 tablet", "10 ml" */
    dosage: text(100),
    /** e.g. "oral", "topical", "inhalation" */
    route: text(50).optional(),
    /** e.g. "1+0+1", "every 8 hours" */
    frequency: text(100),
    /** e.g. "7 days", "continue" */
    duration: text(100).optional(),
    instructions: text(1000).optional(),
  })
  .strict();

export const prescriptionBodySchema = z
  .object({
    diagnosis: z.string().trim().max(500).optional(),
    notes: z.string().trim().max(5000).optional(),
    items: z.array(prescriptionItemSchema).min(1, 'Add at least one medicine').max(30),
  })
  .strict();

export const cancelPrescriptionSchema = z
  .object({ reason: z.string().trim().min(3).max(500).optional() })
  .strict();

export const listPrescriptionsQuery = paginationQuery.extend({
  status: z.enum(['DRAFT', 'ISSUED', 'CANCELLED']).optional(),
});

export type PrescriptionBody = z.infer<typeof prescriptionBodySchema>;
