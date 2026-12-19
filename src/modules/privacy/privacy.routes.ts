import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { paginationQuery, uuidParam } from '../../common/validation/common.schema.js';
import { parse } from '../../common/validation/parse.js';
import { authenticate, requireAuth } from '../../middlewares/authenticate.js';
import { authLimiter } from '../../middlewares/rate-limit.js';
import * as service from './privacy.service.js';

const deletionRequestSchema = z
  .object({
    password: z.string().min(1).max(128),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

const listQuery = paginationQuery.extend({
  status: z.enum(['PENDING', 'CANCELLED', 'COMPLETED', 'REJECTED']).optional(),
});

const decisionSchema = z.object({ notes: z.string().trim().min(10).max(2000) }).strict();

/** Mounted at /api/v1/me: the signed-in person's own privacy controls. */
export const privacyRouter = Router();
privacyRouter.use(authenticate);

privacyRouter.get('/export', async (req: Request, res: Response) => {
  const auth = requireAuth(req);
  const data = await service.exportMyData(auth.userId, req.ip);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Disposition', `attachment; filename="my-data-${new Date().toISOString().slice(0, 10)}.json"`);
  res.json({ success: true, data });
});

privacyRouter.get('/deletion-request', async (req: Request, res: Response) => {
  res.json({ success: true, data: await service.getMyDeletionRequest(requireAuth(req).userId) });
});

privacyRouter.post('/deletion-request', authLimiter, async (req: Request, res: Response) => {
  const body = parse(deletionRequestSchema, req.body);
  const data = await service.requestDeletion(requireAuth(req).userId, body.password, body.reason, req.ip);
  res.status(201).json({ success: true, data, message: 'Deletion requested. Our team will process it; you can cancel until then' });
});

privacyRouter.delete('/deletion-request', async (req: Request, res: Response) => {
  res.json({ success: true, data: await service.cancelMyDeletionRequest(requireAuth(req).userId, req.ip) });
});

/** Mounted under /admin (already ADMIN-only). */
export const deletionAdminRouter = Router();

deletionAdminRouter.get('/', async (req: Request, res: Response) => {
  const { page, pageSize, status } = parse(listQuery, req.query);
  res.json({ success: true, data: await service.listDeletionRequests(status, { page, pageSize }) });
});

deletionAdminRouter.post('/:id/complete', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const { notes } = parse(decisionSchema, req.body);
  res.json({ success: true, data: await service.completeDeletion(requireAuth(req).userId, id, notes, req.ip) });
});

deletionAdminRouter.post('/:id/reject', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const { notes } = parse(decisionSchema, req.body);
  res.json({ success: true, data: await service.rejectDeletion(requireAuth(req).userId, id, notes, req.ip) });
});
