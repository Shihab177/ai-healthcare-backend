import { Router, type Request, type Response } from 'express';
import { uuidParam } from '../../common/validation/common.schema.js';
import { parse } from '../../common/validation/parse.js';
import { authenticate, requireAuth } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import {
  createAllergySchema,
  createConditionSchema,
  createMedicationSchema,
  updatePatientSchema,
} from './patient.schema.js';
import * as service from './patient.service.js';

export const patientRouter = Router();

patientRouter.use(authenticate, authorize('PATIENT'));

patientRouter.get('/me', async (req: Request, res: Response) => {
  res.json({ success: true, data: await service.getMyProfile(requireAuth(req).userId) });
});

patientRouter.patch('/me', async (req: Request, res: Response) => {
  const body = parse(updatePatientSchema, req.body);
  res.json({ success: true, data: await service.updateMyProfile(requireAuth(req).userId, body, req.ip) });
});

patientRouter.post('/me/allergies', async (req: Request, res: Response) => {
  const body = parse(createAllergySchema, req.body);
  res.status(201).json({ success: true, data: await service.addAllergy(requireAuth(req).userId, body) });
});

patientRouter.delete('/me/allergies/:id', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  await service.deleteAllergy(requireAuth(req).userId, id);
  res.status(204).end();
});

patientRouter.post('/me/conditions', async (req: Request, res: Response) => {
  const body = parse(createConditionSchema, req.body);
  res.status(201).json({ success: true, data: await service.addCondition(requireAuth(req).userId, body) });
});

patientRouter.delete('/me/conditions/:id', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  await service.deleteCondition(requireAuth(req).userId, id);
  res.status(204).end();
});

patientRouter.get('/me/medications', async (req: Request, res: Response) => {
  res.json({ success: true, data: await service.listMedications(requireAuth(req).userId) });
});

patientRouter.post('/me/medications', async (req: Request, res: Response) => {
  const body = parse(createMedicationSchema, req.body);
  res.status(201).json({ success: true, data: await service.addMedication(requireAuth(req).userId, body) });
});

patientRouter.delete('/me/medications/:id', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  await service.deleteMedication(requireAuth(req).userId, id);
  res.status(204).end();
});
