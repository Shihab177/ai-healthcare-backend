import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { paginationQuery, uuidParam } from '../../common/validation/common.schema.js';
import { parse } from '../../common/validation/parse.js';
import { authenticate, requireAuth } from '../../middlewares/authenticate.js';
import * as devices from './device.service.js';
import * as service from './notification.service.js';

const listQuery = paginationQuery.extend({
  unreadOnly: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

const deviceSchema = z
  .object({ token: z.string().trim().min(1).max(255), platform: z.enum(['IOS', 'ANDROID', 'WEB']) })
  .strict();
const unregisterSchema = z.object({ token: z.string().trim().min(1).max(255) }).strict();
const preferencesSchema = z
  .object({
    appointmentReminders: z.boolean().optional(),
    medicationReminders: z.boolean().optional(),
    careUpdates: z.boolean().optional(),
  })
  .strict();

export const notificationRouter = Router();

notificationRouter.use(authenticate);

notificationRouter.get('/', async (req: Request, res: Response) => {
  const { unreadOnly, ...pagination } = parse(listQuery, req.query);
  res.json({ success: true, data: await service.listNotifications(requireAuth(req).userId, unreadOnly, pagination) });
});

// Push devices. Call unregister before signing out on the device.
notificationRouter.get('/devices', async (req: Request, res: Response) => {
  res.json({ success: true, data: await devices.listDevices(requireAuth(req).userId) });
});

notificationRouter.post('/devices', async (req: Request, res: Response) => {
  const body = parse(deviceSchema, req.body);
  res.json({ success: true, data: await devices.registerDevice(requireAuth(req).userId, body.token, body.platform) });
});

notificationRouter.post('/devices/unregister', async (req: Request, res: Response) => {
  const body = parse(unregisterSchema, req.body);
  await devices.unregisterDevice(requireAuth(req).userId, body.token);
  res.status(204).end();
});

notificationRouter.get('/preferences', async (req: Request, res: Response) => {
  res.json({ success: true, data: await devices.getPreferences(requireAuth(req).userId) });
});

notificationRouter.put('/preferences', async (req: Request, res: Response) => {
  const body = parse(preferencesSchema, req.body);
  res.json({ success: true, data: await devices.updatePreferences(requireAuth(req).userId, body) });
});

notificationRouter.post('/read-all', async (req: Request, res: Response) => {
  res.json({ success: true, data: await service.markAllRead(requireAuth(req).userId) });
});

notificationRouter.post('/:id/read', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  await service.markRead(requireAuth(req).userId, id);
  res.json({ success: true });
});
