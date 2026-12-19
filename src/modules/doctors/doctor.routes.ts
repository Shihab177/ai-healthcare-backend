import { Router, type Request, type Response } from 'express';
import { uuidParam } from '../../common/validation/common.schema.js';
import { parse } from '../../common/validation/parse.js';
import { authenticate, requireAuth } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { doctorListQuery } from '../appointments/appointment.schema.js';
import * as appointmentService from '../appointments/appointment.service.js';
import { availabilityQuery, createTimeOffSchema, setAvailabilitySchema } from '../scheduling/availability.schema.js';
import * as availability from '../scheduling/availability.service.js';
import { getPatientIdForUser } from '../patients/patient.service.js';
import { applySchema, listDoctorsQuery, updateDoctorSchema } from './doctor.schema.js';
import * as service from './doctor.service.js';

export const doctorRouter = Router();

const asDoctor = [authenticate, authorize('DOCTOR')];

// ── Doctor's own profile and schedule ──
// Registered before "/:id" routes so "me" is never read as an id.

doctorRouter.get('/me', ...asDoctor, async (req: Request, res: Response) => {
  res.json({ success: true, data: await service.getMyDoctorProfile(requireAuth(req).userId) });
});

doctorRouter.patch('/me', ...asDoctor, async (req: Request, res: Response) => {
  const body = parse(updateDoctorSchema, req.body);
  res.json({ success: true, data: await service.updateMyDoctorProfile(requireAuth(req).userId, body, req.ip) });
});

doctorRouter.post('/apply', ...asDoctor, async (req: Request, res: Response) => {
  const body = parse(applySchema, req.body);
  res.status(201).json({ success: true, data: await service.applyForVerification(requireAuth(req).userId, body, req.ip) });
});

doctorRouter.get('/me/availability', ...asDoctor, async (req: Request, res: Response) => {
  const doctor = await service.getOwnDoctorProfile(requireAuth(req).userId);
  res.json({ success: true, data: await availability.getAvailabilityRules(doctor.id) });
});

doctorRouter.put('/me/availability', ...asDoctor, async (req: Request, res: Response) => {
  const body = parse(setAvailabilitySchema, req.body);
  const userId = requireAuth(req).userId;
  const doctor = await service.getOwnDoctorProfile(userId);
  res.json({ success: true, data: await availability.setAvailabilityRules(userId, doctor.id, body, req.ip) });
});

doctorRouter.get('/me/time-off', ...asDoctor, async (req: Request, res: Response) => {
  const doctor = await service.getOwnDoctorProfile(requireAuth(req).userId);
  res.json({ success: true, data: await availability.listTimeOff(doctor.id) });
});

doctorRouter.post('/me/time-off', ...asDoctor, async (req: Request, res: Response) => {
  const body = parse(createTimeOffSchema, req.body);
  const userId = requireAuth(req).userId;
  const doctor = await service.getOwnDoctorProfile(userId);
  res.status(201).json({ success: true, data: await availability.addTimeOff(userId, doctor.id, body, req.ip) });
});

doctorRouter.delete('/me/time-off/:id', ...asDoctor, async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const userId = requireAuth(req).userId;
  const doctor = await service.getOwnDoctorProfile(userId);
  await availability.removeTimeOff(userId, doctor.id, id, req.ip);
  res.status(204).end();
});

doctorRouter.get('/me/appointments', ...asDoctor, async (req: Request, res: Response) => {
  const query = parse(doctorListQuery, req.query);
  res.json({ success: true, data: await appointmentService.listForDoctor(requireAuth(req).userId, query) });
});

// ── Discovery: only verified, active doctors ──

doctorRouter.get('/', authenticate, async (req: Request, res: Response) => {
  const query = parse(listDoctorsQuery, req.query);
  res.json({ success: true, data: await service.listDoctors(query) });
});

doctorRouter.get('/:id', authenticate, async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  res.json({ success: true, data: await service.getDoctor(id) });
});

doctorRouter.get('/:id/availability', authenticate, async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const query = parse(availabilityQuery, req.query);
  await availability.getBookableDoctor(id);
  const auth = requireAuth(req);
  // A patient also sees the slot they are currently holding.
  const viewerPatientId = auth.roles.includes('PATIENT') ? await getPatientIdForUser(auth.userId) : undefined;
  res.json({ success: true, data: await availability.computeFreeSlots(id, query.from, query.days, viewerPatientId) });
});
