import { z } from 'zod';

export const uuidParam = z.object({ id: z.uuid() });

export const paginationQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type Pagination = z.infer<typeof paginationQuery>;

export function toSkipTake({ page, pageSize }: Pagination) {
  return { skip: (page - 1) * pageSize, take: pageSize };
}

export function paginated<T>(items: T[], total: number, { page, pageSize }: Pagination) {
  return { items, meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } };
}

/** Bangladesh-friendly E.164 phone format, e.g. +8801XXXXXXXXX */
export const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+[1-9]\d{7,14}$/, 'Phone must be in international format, e.g. +8801712345678');

// Normalise first, then validate, so "  Rahim@Example.COM " is accepted.
export const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(255));

export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128)
  .regex(/[a-z]/, 'Password must contain a lowercase letter')
  .regex(/[A-Z]/, 'Password must contain an uppercase letter')
  .regex(/\d/, 'Password must contain a number');
