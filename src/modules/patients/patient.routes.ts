import { Router, type Request, type Response } from 'express';
import { uuidParam } from '../../common/validation/common.schema.js';
import { parse } from '../../common/validation/parse.js';
import { authenticate, requireAuth } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import {
  createAllergySchema,
  createConditionSchema,
  createMedicationSchema,
  grantConsentSchema,
  updatePatientSchema,
} from './patient.schema.js';
import * as consents from './consent.service.js';
import { getMedicalSummary } from './medical-summary.service.js';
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

// ── Health overview ──

patientRouter.get('/me/medical-summary', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.json({ success: true, data: await getMedicalSummary(requireAuth(req).userId) });
});

// ── Consents ──

patientRouter.get('/me/consents', async (req: Request, res: Response) => {
  res.json({ success: true, data: await consents.listConsents(requireAuth(req).userId) });
});

patientRouter.post('/me/consents', async (req: Request, res: Response) => {
  const body = parse(grantConsentSchema, req.body);
  res.status(201).json({ success: true, data: await consents.grantConsent(requireAuth(req).userId, body.purpose, body.version, req.ip) });
});

patientRouter.delete('/me/consents/:id', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  res.json({ success: true, data: await consents.revokeConsentById(requireAuth(req).userId, id, req.ip) });
});
