import { z } from 'zod';
import { paginationQuery } from '../../common/validation/common.schema.js';

const recordType = z.enum(['LAB_REPORT', 'IMAGING_REPORT', 'PRESCRIPTION', 'DISCHARGE_SUMMARY', 'OTHER']);

const metadata = {
  recordType,
  title: z.string().trim().min(1).max(200),
  documentDate: z.iso
    .date()
    .refine((d) => new Date(d) <= new Date(), 'Document date cannot be in the future')
    .optional(),
  issuingFacility: z.string().trim().max(200).optional(),
};

export const startUploadSchema = z
  .object({
    ...metadata,
    fileName: z.string().trim().max(255).optional(),
    /** Declared by the client; the real type is detected after upload. */
    mimeType: z.enum(['application/pdf', 'image/jpeg', 'image/png']),
    sizeBytes: z.number().int().positive(),
  })
  .strict();

export const updateRecordSchema = z
  .object({
    recordType,
    title: metadata.title,
    documentDate: metadata.documentDate.unwrap().nullable(),
    issuingFacility: z.string().trim().max(200).nullable(),
  })
  .partial()
  .strict();

export const listRecordsQuery = paginationQuery.extend({ recordType: recordType.optional() });

export const sharedWithMeQuery = paginationQuery.extend({ patientId: z.uuid().optional() });

export const shareSchema = z
  .object({
    doctorId: z.uuid(),
    expiresInDays: z.number().int().min(1).max(365).default(30),
  })
  .strict();

export type StartUploadInput = z.infer<typeof startUploadSchema>;
export type UpdateRecordInput = z.infer<typeof updateRecordSchema>;
