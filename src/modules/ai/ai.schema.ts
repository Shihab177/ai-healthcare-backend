import { z } from 'zod';
import { paginationQuery } from '../../common/validation/common.schema.js';
import { MAX_MESSAGE_CHARS } from './ai.policy.js';

// ───────────────────────────── Patient ─────────────────────────────

export const consentSchema = z.object({ accept: z.literal(true) }).strict();

export const createConversationSchema = z
  .object({ title: z.string().trim().min(1).max(200).optional() })
  .strict();

export const sendMessageSchema = z
  .object({ content: z.string().trim().min(1).max(MAX_MESSAGE_CHARS) })
  .strict();

export const listConversationsQuery = paginationQuery.extend({
  status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
});

export const feedbackSchema = z
  .object({
    /** 1 = helpful, -1 = not helpful. */
    rating: z.union([z.literal(1), z.literal(-1)]),
    feedback: z.string().trim().max(1000).optional(),
  })
  .strict();

// ───────────────────────────── Admin ─────────────────────────────

const sourceFields = {
  title: z.string().trim().min(3).max(255),
  publisher: z.string().trim().max(200).optional(),
  sourceUrl: z.url({ protocol: /^https?$/ }).max(500).optional(),
  license: z.string().trim().max(100).optional(),
  language: z.enum(['EN', 'BN']).default('EN'),
  version: z.string().trim().max(50).optional(),
  /** Reviewed text. "# Heading" lines start sections. */
  content: z.string().trim().min(50).max(200_000),
};

export const createSourceSchema = z.object(sourceFields).strict();
export const updateSourceSchema = z.object(sourceFields).partial().strict();

export const approveSourceSchema = z
  .object({
    /** Name and qualification of the clinician who reviewed the text, e.g. "Dr. A. Rahman, MBBS, FCPS". */
    clinicalReviewer: z.string().trim().min(3).max(200),
    reviewNotes: z.string().trim().max(5000).optional(),
    /** The admin confirms a clinician actually reviewed this exact text. */
    attest: z.literal(true),
  })
  .strict();

export const listSourcesQuery = paginationQuery.extend({
  status: z.enum(['DRAFT', 'APPROVED', 'RETIRED']).optional(),
});

export const searchPreviewSchema = z.object({ query: z.string().trim().min(1).max(MAX_MESSAGE_CHARS) }).strict();
