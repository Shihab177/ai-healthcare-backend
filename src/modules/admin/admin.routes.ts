import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { paginationQuery, uuidParam } from '../../common/validation/common.schema.js';
import { parse } from '../../common/validation/parse.js';
import { authenticate, requireAuth } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { listAuditLogs } from '../audit-logs/audit-log.service.js';
import * as service from './admin.service.js';

const listUsersQuery = paginationQuery.extend({
  status: z.enum(['PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED']).optional(),
  role: z.enum(['PATIENT', 'DOCTOR', 'ADMIN', 'SUPPORT']).optional(),
  q: z.string().trim().min(1).max(100).optional(),
});

const setStatusSchema = z
  .object({
    status: z.enum(['ACTIVE', 'SUSPENDED', 'DEACTIVATED']),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

const reviewDoctorSchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT']),
    notes: z.string().trim().max(2000).optional(),
  })
  .strict()
  .refine((d) => d.decision === 'APPROVE' || (d.notes && d.notes.length >= 3), {
    message: 'Notes are required when rejecting',
    path: ['notes'],
  });

const auditQuery = paginationQuery.extend({
  actorId: z.uuid().optional(),
  action: z.string().trim().max(100).optional(),
  resourceType: z.string().trim().max(50).optional(),
});

export const adminRouter = Router();

adminRouter.use(authenticate, authorize('ADMIN'));

adminRouter.get('/overview', async (_req: Request, res: Response) => {
  res.json({ success: true, data: await service.overview() });
});

adminRouter.get('/users', async (req: Request, res: Response) => {
  const { page, pageSize, ...filters } = parse(listUsersQuery, req.query);
  res.json({ success: true, data: await service.listUsers(filters, { page, pageSize }) });
});

adminRouter.patch('/users/:id/status', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const body = parse(setStatusSchema, req.body);
  await service.setUserStatus(requireAuth(req).userId, id, body.status, body.reason, req.ip);
  res.json({ success: true, message: 'User status updated' });
});

adminRouter.get('/doctors/pending', async (req: Request, res: Response) => {
  const pagination = parse(paginationQuery, req.query);
  res.json({ success: true, data: await service.listPendingDoctors(pagination) });
});

adminRouter.post('/doctors/:id/verify', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const body = parse(reviewDoctorSchema, req.body);
  res.json({
    success: true,
    data: await service.reviewDoctor(requireAuth(req).userId, id, body.decision, body.notes, req.ip),
  });
});

adminRouter.get('/audit-logs', async (req: Request, res: Response) => {
  const { page, pageSize, ...filters } = parse(auditQuery, req.query);
  res.json({ success: true, data: await listAuditLogs(filters, { page, pageSize }) });
});
