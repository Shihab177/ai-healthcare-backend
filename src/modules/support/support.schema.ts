import { z } from 'zod';
import { paginationQuery } from '../../common/validation/common.schema.js';

const category = z.enum(['ACCOUNT', 'APPOINTMENT', 'PAYMENT', 'TECHNICAL', 'MEDICAL_RECORD', 'PRIVACY', 'OTHER']);
const status = z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']);
const priority = z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']);

export const createTicketSchema = z
  .object({
    category,
    subject: z.string().trim().min(3).max(200),
    body: z.string().trim().min(10).max(5000),
    /** For a dispute about one of your own appointments. */
    appointmentId: z.uuid().optional(),
  })
  .strict();

export const replySchema = z.object({ body: z.string().trim().min(1).max(5000) }).strict();

export const staffReplySchema = replySchema.extend({ internal: z.boolean().default(false) }).strict();

export const updateTicketSchema = z
  .object({
    status: status.optional(),
    priority: priority.optional(),
    /** A staff user id, or null to unassign. */
    assignedToId: z.uuid().nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

export const listOwnQuery = paginationQuery.extend({ status: status.optional() });

export const staffListQuery = paginationQuery.extend({
  status: status.optional(),
  priority: priority.optional(),
  category: category.optional(),
  /** "me", "unassigned" or a staff user id. */
  assigned: z.union([z.literal('me'), z.literal('unassigned'), z.uuid()]).optional(),
  q: z.string().trim().min(1).max(100).optional(),
});
