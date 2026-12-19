import { Router, type Request, type Response } from 'express';
import { uuidParam } from '../../common/validation/common.schema.js';
import { parse } from '../../common/validation/parse.js';
import { authenticate, requireAuth } from '../../middlewares/authenticate.js';
import { createTicketSchema, listOwnQuery, replySchema, staffListQuery, staffReplySchema, updateTicketSchema } from './support.schema.js';
import * as service from './support.service.js';

/** Any signed-in user, mounted at /api/v1/support. */
export const supportRouter = Router();
supportRouter.use(authenticate);

supportRouter.post('/tickets', async (req: Request, res: Response) => {
  const body = parse(createTicketSchema, req.body);
  res.status(201).json({ success: true, data: await service.createTicket(requireAuth(req).userId, body) });
});

supportRouter.get('/tickets', async (req: Request, res: Response) => {
  const { status, ...page } = parse(listOwnQuery, req.query);
  res.json({ success: true, data: await service.listOwnTickets(requireAuth(req).userId, status, page) });
});

supportRouter.get('/tickets/:id', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  res.json({ success: true, data: await service.getOwnTicket(requireAuth(req).userId, id) });
});

supportRouter.post('/tickets/:id/messages', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const body = parse(replySchema, req.body);
  res.json({ success: true, data: await service.replyAsRequester(requireAuth(req).userId, id, body.body) });
});

/** Staff (ADMIN or SUPPORT), mounted at /api/v1/admin/support. */
export const supportStaffRouter = Router();

supportStaffRouter.get('/tickets', async (req: Request, res: Response) => {
  const { page, pageSize, ...filters } = parse(staffListQuery, req.query);
  res.json({ success: true, data: await service.listTickets(requireAuth(req).userId, filters, { page, pageSize }) });
});

supportStaffRouter.get('/tickets/:id', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  res.json({ success: true, data: await service.getTicket(id) });
});

supportStaffRouter.post('/tickets/:id/messages', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const body = parse(staffReplySchema, req.body);
  res.json({ success: true, data: await service.replyAsStaff(requireAuth(req).userId, id, body.body, body.internal) });
});

supportStaffRouter.patch('/tickets/:id', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const body = parse(updateTicketSchema, req.body);
  res.json({ success: true, data: await service.updateTicket(requireAuth(req).userId, id, body, req.ip) });
});
