import { Router, type Request, type Response } from 'express';
import { paginationQuery, uuidParam } from '../../common/validation/common.schema.js';
import { parse } from '../../common/validation/parse.js';
import { authenticate, requireAuth } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import {
  approveSourceSchema,
  consentSchema,
  createConversationSchema,
  createSourceSchema,
  feedbackSchema,
  listConversationsQuery,
  listSourcesQuery,
  searchPreviewSchema,
  sendMessageSchema,
  updateSourceSchema,
} from './ai.schema.js';
import * as assistant from './assistant.service.js';
import * as knowledge from './knowledge.service.js';
import * as review from './review.service.js';
import { z } from 'zod';

/** Patient-facing assistant, mounted at /api/v1/ai. */
export const aiRouter = Router();

aiRouter.use(authenticate, authorize('PATIENT'), (_req, res, next) => {
  // Conversations are health data: never cache them anywhere.
  res.setHeader('Cache-Control', 'no-store');
  next();
});

aiRouter.get('/consent', async (req: Request, res: Response) => {
  res.json({ success: true, data: await assistant.getConsent(requireAuth(req).userId) });
});

aiRouter.post('/consent', async (req: Request, res: Response) => {
  parse(consentSchema, req.body);
  res.json({ success: true, data: await assistant.grantConsent(requireAuth(req).userId, req.ip) });
});

aiRouter.delete('/consent', async (req: Request, res: Response) => {
  res.json({ success: true, data: await assistant.revokeConsent(requireAuth(req).userId, req.ip) });
});

aiRouter.post('/conversations', async (req: Request, res: Response) => {
  const body = parse(createConversationSchema, req.body ?? {});
  res.status(201).json({ success: true, data: await assistant.createConversation(requireAuth(req).userId, body.title) });
});

aiRouter.get('/conversations', async (req: Request, res: Response) => {
  const { status, ...page } = parse(listConversationsQuery, req.query);
  res.json({ success: true, data: await assistant.listConversations(requireAuth(req).userId, status, page) });
});

aiRouter.get('/conversations/:id/messages', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const page = parse(paginationQuery, req.query);
  res.json({ success: true, data: await assistant.listMessages(requireAuth(req).userId, id, page) });
});

aiRouter.post('/conversations/:id/messages', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const body = parse(sendMessageSchema, req.body);
  res.status(201).json({ success: true, data: await assistant.sendMessage(requireAuth(req).userId, id, body.content) });
});

aiRouter.post('/conversations/:id/archive', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  res.json({ success: true, data: await assistant.setConversationStatus(requireAuth(req).userId, id, 'ARCHIVED') });
});

aiRouter.post('/conversations/:id/unarchive', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  res.json({ success: true, data: await assistant.setConversationStatus(requireAuth(req).userId, id, 'ACTIVE') });
});

aiRouter.delete('/conversations/:id', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  await assistant.deleteConversation(requireAuth(req).userId, id);
  res.status(204).end();
});

aiRouter.post('/messages/:id/feedback', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const body = parse(feedbackSchema, req.body);
  res.json({ success: true, data: await assistant.giveFeedback(requireAuth(req).userId, id, body.rating, body.feedback) });
});

/** Knowledge base management, mounted at /api/v1/admin/ai (the admin router checks the role). */
export const aiAdminRouter = Router();

aiAdminRouter.get('/sources', async (req: Request, res: Response) => {
  const { status, ...page } = parse(listSourcesQuery, req.query);
  res.json({ success: true, data: await knowledge.listSources({ status }, page) });
});

aiAdminRouter.post('/sources', async (req: Request, res: Response) => {
  const body = parse(createSourceSchema, req.body);
  res.status(201).json({ success: true, data: await knowledge.createSource(requireAuth(req).userId, body, req.ip) });
});

aiAdminRouter.get('/sources/:id', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  res.json({ success: true, data: await knowledge.getSource(id) });
});

aiAdminRouter.patch('/sources/:id', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const body = parse(updateSourceSchema, req.body);
  res.json({ success: true, data: await knowledge.updateSource(requireAuth(req).userId, id, body, req.ip) });
});

aiAdminRouter.post('/sources/:id/approve', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const body = parse(approveSourceSchema, req.body);
  res.json({ success: true, data: await knowledge.approveSource(requireAuth(req).userId, id, body, req.ip) });
});

aiAdminRouter.post('/sources/:id/retire', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  res.json({ success: true, data: await knowledge.retireSource(requireAuth(req).userId, id, req.ip) });
});

// ── Safety review: metadata list; content only with a logged reason ──

const queueQuery = paginationQuery.extend({
  reason: z.enum(['flagged', 'negative_feedback', 'emergency', 'refused', 'insufficient']).default('flagged'),
  reviewed: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
});
const viewSchema = z.object({ reason: z.string().trim().min(10, 'Explain why you need to read this answer').max(500) }).strict();
const reviewSchema = z
  .object({
    outcome: z.enum(['NO_ISSUE', 'CONTENT_ISSUE', 'SAFETY_ISSUE', 'RED_FLAG_FALSE_POSITIVE']),
    notes: z.string().trim().max(5000).optional(),
  })
  .strict();

aiAdminRouter.get('/review-queue', async (req: Request, res: Response) => {
  const { reason, reviewed, ...page } = parse(queueQuery, req.query);
  res.json({ success: true, data: await review.reviewQueue(reason, reviewed, page) });
});

aiAdminRouter.post('/messages/:id/view', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const body = parse(viewSchema, req.body);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, data: await review.viewMessage(requireAuth(req).userId, id, body.reason, req.ip) });
});

aiAdminRouter.post('/messages/:id/review', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const body = parse(reviewSchema, req.body);
  res.json({ success: true, data: await review.reviewMessage(requireAuth(req).userId, id, body.outcome, body.notes, req.ip) });
});

aiAdminRouter.post('/search-preview', async (req: Request, res: Response) => {
  const body = parse(searchPreviewSchema, req.body);
  res.json({ success: true, data: await knowledge.previewSearch(body.query) });
});
