import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { paginationQuery, uuidParam } from '../../common/validation/common.schema.js';
import { parse } from '../../common/validation/parse.js';
import { authenticate, requireAuth } from '../../middlewares/authenticate.js';
import * as service from './notification.service.js';

const listQuery = paginationQuery.extend({
  unreadOnly: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

export const notificationRouter = Router();

notificationRouter.use(authenticate);

notificationRouter.get('/', async (req: Request, res: Response) => {
  const { unreadOnly, ...pagination } = parse(listQuery, req.query);
  res.json({ success: true, data: await service.listNotifications(requireAuth(req).userId, unreadOnly, pagination) });
});

notificationRouter.post('/read-all', async (req: Request, res: Response) => {
  res.json({ success: true, data: await service.markAllRead(requireAuth(req).userId) });
});

notificationRouter.post('/:id/read', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  await service.markRead(requireAuth(req).userId, id);
  res.json({ success: true });
});
