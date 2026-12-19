import { Router, type Request, type Response } from 'express';
import { uuidParam } from '../../common/validation/common.schema.js';
import { parse } from '../../common/validation/parse.js';
import { authenticate, requireAuth } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import {
  addNoteSchema,
  bookAppointmentSchema,
  cancelSchema,
  completeSchema,
  holdSlotSchema,
  patientListQuery,
  rescheduleSchema,
} from './appointment.schema.js';
import { prescriptionBodySchema } from '../prescriptions/prescription.schema.js';
import * as prescriptionService from '../prescriptions/prescription.service.js';
import * as service from './appointment.service.js';

export const appointmentRouter = Router();

appointmentRouter.use(authenticate);

// ── Patient: hold → book ──

appointmentRouter.post('/holds', authorize('PATIENT'), async (req: Request, res: Response) => {
  const body = parse(holdSlotSchema, req.body);
  res.status(201).json({ success: true, data: await service.holdSlot(requireAuth(req).userId, body.doctorId, body.startsAt) });
});

appointmentRouter.delete('/holds/:id', authorize('PATIENT'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  await service.releaseHold(requireAuth(req).userId, id);
  res.status(204).end();
});

appointmentRouter.post('/', authorize('PATIENT'), async (req: Request, res: Response) => {
  const body = parse(bookAppointmentSchema, req.body);
  res.status(201).json({ success: true, data: await service.book(requireAuth(req).userId, body, req.ip) });
});

appointmentRouter.get('/', authorize('PATIENT'), async (req: Request, res: Response) => {
  const query = parse(patientListQuery, req.query);
  res.json({ success: true, data: await service.listForPatient(requireAuth(req).userId, query) });
});

// ── Any participant (patient, doctor of the appointment, or admin) ──
// Access to a specific appointment is decided in the service, per record.

appointmentRouter.get('/:id', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  res.json({ success: true, data: await service.getAppointment(requireAuth(req), id, req.ip) });
});

appointmentRouter.patch('/:id/reschedule', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const body = parse(rescheduleSchema, req.body);
  res.json({ success: true, data: await service.reschedule(requireAuth(req), id, body.startsAt, req.ip) });
});

appointmentRouter.post('/:id/cancel', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const body = parse(cancelSchema, req.body ?? {});
  res.json({ success: true, data: await service.cancel(requireAuth(req), id, body.reason, req.ip) });
});

appointmentRouter.post('/:id/check-in', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  res.json({ success: true, data: await service.checkIn(requireAuth(req), id, req.ip) });
});

// ── Doctor workflow ──

appointmentRouter.post('/:id/confirm', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  res.json({ success: true, data: await service.confirm(requireAuth(req), id, req.ip) });
});

appointmentRouter.post('/:id/start', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  res.json({ success: true, data: await service.start(requireAuth(req), id, req.ip) });
});

appointmentRouter.post('/:id/complete', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const body = parse(completeSchema, req.body ?? {});
  res.json({ success: true, data: await service.complete(requireAuth(req), id, body.followUp, req.ip) });
});

appointmentRouter.post('/:id/no-show', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  res.json({ success: true, data: await service.markNoShow(requireAuth(req), id, req.ip) });
});

appointmentRouter.post('/:id/prescriptions', authorize('DOCTOR'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const body = parse(prescriptionBodySchema, req.body);
  res.status(201).json({ success: true, data: await prescriptionService.createForAppointment(requireAuth(req), id, body, req.ip) });
});

appointmentRouter.post('/:id/notes', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const body = parse(addNoteSchema, req.body);
  res.status(201).json({ success: true, data: await service.addNote(requireAuth(req), id, body.note, req.ip) });
});
