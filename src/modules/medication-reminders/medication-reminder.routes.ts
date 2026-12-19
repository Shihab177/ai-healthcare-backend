import { Router, type Request, type Response } from 'express';
import { uuidParam } from '../../common/validation/common.schema.js';
import { parse } from '../../common/validation/parse.js';
import { authenticate, requireAuth } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import {
  adherenceQuery,
  createReminderSchema,
  logDoseSchema,
  scheduleQuery,
  updateReminderSchema,
} from './medication-reminder.schema.js';
import * as service from './medication-reminder.service.js';

export const medicationReminderRouter = Router();

medicationReminderRouter.use(authenticate, authorize('PATIENT'), (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

medicationReminderRouter.get('/', async (req: Request, res: Response) => {
  res.json({ success: true, data: await service.listReminders(requireAuth(req).userId) });
});

medicationReminderRouter.post('/', async (req: Request, res: Response) => {
  const body = parse(createReminderSchema, req.body);
  res.status(201).json({ success: true, data: await service.createReminder(requireAuth(req).userId, body) });
});

medicationReminderRouter.get('/schedule', async (req: Request, res: Response) => {
  const { date, timezone } = parse(scheduleQuery, req.query);
  res.json({ success: true, data: await service.schedule(requireAuth(req).userId, date, timezone) });
});

medicationReminderRouter.get('/adherence', async (req: Request, res: Response) => {
  const { days } = parse(adherenceQuery, req.query);
  res.json({ success: true, data: await service.adherence(requireAuth(req).userId, days) });
});

medicationReminderRouter.patch('/:id', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const body = parse(updateReminderSchema, req.body);
  res.json({ success: true, data: await service.updateReminder(requireAuth(req).userId, id, body) });
});

medicationReminderRouter.delete('/:id', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  await service.deleteReminder(requireAuth(req).userId, id);
  res.status(204).end();
});

medicationReminderRouter.post('/:id/logs', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const body = parse(logDoseSchema, req.body);
  res.json({ success: true, data: await service.logDose(requireAuth(req).userId, id, body) });
});
