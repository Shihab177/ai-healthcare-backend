import { Router, type Request, type Response } from 'express';
import { uuidParam } from '../../common/validation/common.schema.js';
import { parse } from '../../common/validation/parse.js';
import { authenticate, requireAuth } from '../../middlewares/authenticate.js';
import {
  adminListClinicsQuery,
  clinicDoctorParams,
  createClinicSchema,
  linkDoctorSchema,
  listClinicsQuery,
  updateClinicSchema,
} from './clinic.schema.js';
import * as service from './clinic.service.js';

/** Mounted at /api/v1/clinics: active clinics, for any signed-in user. */
export const clinicRouter = Router();

clinicRouter.use(authenticate);

clinicRouter.get('/', async (req: Request, res: Response) => {
  const query = parse(listClinicsQuery, req.query);
  res.json({ success: true, data: await service.listClinics(query) });
});

clinicRouter.get('/:id', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  res.json({ success: true, data: await service.getClinic(id) });
});

/** Mounted under /admin (already ADMIN-only). */
export const clinicAdminRouter = Router();

clinicAdminRouter.get('/', async (req: Request, res: Response) => {
  const query = parse(adminListClinicsQuery, req.query);
  res.json({ success: true, data: await service.adminListClinics(query) });
});

clinicAdminRouter.post('/', async (req: Request, res: Response) => {
  const body = parse(createClinicSchema, req.body);
  res.status(201).json({ success: true, data: await service.createClinic(requireAuth(req).userId, body, req.ip) });
});

clinicAdminRouter.get('/:id', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  res.json({ success: true, data: await service.adminGetClinic(id) });
});

clinicAdminRouter.patch('/:id', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const body = parse(updateClinicSchema, req.body);
  res.json({ success: true, data: await service.updateClinic(requireAuth(req).userId, id, body, req.ip) });
});

clinicAdminRouter.put('/:id/doctors/:doctorId', async (req: Request, res: Response) => {
  const { id, doctorId } = parse(clinicDoctorParams, req.params);
  const { role } = parse(linkDoctorSchema, req.body ?? {});
  res.json({ success: true, data: await service.linkDoctor(requireAuth(req).userId, id, doctorId, role, req.ip) });
});

clinicAdminRouter.delete('/:id/doctors/:doctorId', async (req: Request, res: Response) => {
  const { id, doctorId } = parse(clinicDoctorParams, req.params);
  await service.unlinkDoctor(requireAuth(req).userId, id, doctorId, req.ip);
  res.status(204).end();
});
