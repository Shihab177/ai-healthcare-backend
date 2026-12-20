import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { paginationQuery, uuidParam } from '../../common/validation/common.schema.js';
import { parse } from '../../common/validation/parse.js';
import { authenticate, requireAuth } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { aiAdminRouter } from '../ai/ai.routes.js';
import { clinicAdminRouter } from '../clinics/clinic.routes.js';
import { listAuditLogs, recordAudit } from '../audit-logs/audit-log.service.js';
import { featureFlagAdminRouter } from '../feature-flags/feature-flag.routes.js';
import { deletionAdminRouter } from '../privacy/privacy.routes.js';
import { SERIES_METRICS, summary, timeSeries, toCsv } from '../reports/report.service.js';
import { supportStaffRouter } from '../support/support.routes.js';
import { isValidTimeZone } from '../../common/utils/time.js';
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

const rolesSchema = z
  .object({
    add: z.array(z.enum(['ADMIN', 'SUPPORT'])).max(2).default([]),
    remove: z.array(z.enum(['ADMIN', 'SUPPORT'])).max(2).default([]),
    reason: z.string().trim().min(3).max(500),
  })
  .strict()
  .refine((v) => v.add.length + v.remove.length > 0, 'Nothing to change');

const appointmentsQuery = paginationQuery.extend({
  status: z.enum(['REQUESTED', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'NO_SHOW']).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  doctorId: z.uuid().optional(),
  patientId: z.uuid().optional(),
  clinicId: z.uuid().optional(),
});

const periodQuery = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  timezone: z.string().default('Asia/Dhaka').refine(isValidTimeZone, 'Unknown time zone'),
});
const seriesQuery = periodQuery.extend({
  metric: z.enum(SERIES_METRICS),
  format: z.enum(['json', 'csv']).default('json'),
});

export const adminRouter = Router();

adminRouter.use(authenticate);
// Support staff work tickets only; everything after this needs ADMIN.
adminRouter.use('/support', authorize('ADMIN', 'SUPPORT'), supportStaffRouter);
adminRouter.use(authorize('ADMIN'));
adminRouter.use('/ai', aiAdminRouter);
adminRouter.use('/clinics', clinicAdminRouter);
adminRouter.use('/feature-flags', featureFlagAdminRouter);
adminRouter.use('/deletion-requests', deletionAdminRouter);

adminRouter.get('/overview', async (_req: Request, res: Response) => {
  res.json({ success: true, data: await service.overview() });
});

adminRouter.get('/users', async (req: Request, res: Response) => {
  const { page, pageSize, ...filters } = parse(listUsersQuery, req.query);
  res.json({ success: true, data: await service.listUsers(filters, { page, pageSize }) });
});

adminRouter.get('/users/:id', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const data = await service.getUserDetail(id);
  // Not prefixed ADMIN_ so it stays out of the user's "recent admin actions".
  await recordAudit({ actorId: requireAuth(req).userId, action: 'USER_DETAIL_VIEWED', resourceType: 'user', resourceId: id, ip: req.ip });
  res.json({ success: true, data });
});

adminRouter.put('/users/:id/roles', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const body = parse(rolesSchema, req.body);
  res.json({ success: true, data: await service.setStaffRoles(requireAuth(req).userId, id, body, req.ip) });
});

adminRouter.get('/appointments', async (req: Request, res: Response) => {
  const { page, pageSize, ...filters } = parse(appointmentsQuery, req.query);
  res.json({ success: true, data: await service.listAppointments(filters, { page, pageSize }) });
});

adminRouter.get('/appointments/:id', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const data = await service.getAppointment(id);
  await recordAudit({ actorId: requireAuth(req).userId, action: 'APPOINTMENT_DETAIL_VIEWED', resourceType: 'appointment', resourceId: id, ip: req.ip });
  res.json({ success: true, data });
});

adminRouter.get('/reports/summary', async (req: Request, res: Response) => {
  res.json({ success: true, data: await summary(parse(periodQuery, req.query)) });
});

adminRouter.get('/reports/timeseries', async (req: Request, res: Response) => {
  const { metric, format, ...period } = parse(seriesQuery, req.query);
  const data = await timeSeries(metric, period);
  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${metric}_${period.from}_${period.to}.csv"`);
    res.send(toCsv(data));
    return;
  }
  res.json({ success: true, data });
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
