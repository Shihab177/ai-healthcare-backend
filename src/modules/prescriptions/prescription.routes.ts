import { Router, type Request, type Response } from 'express';
import { uuidParam } from '../../common/validation/common.schema.js';
import { parse } from '../../common/validation/parse.js';
import { authenticate, requireAuth } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { cancelPrescriptionSchema, listPrescriptionsQuery, prescriptionBodySchema } from './prescription.schema.js';
import * as service from './prescription.service.js';

export const prescriptionRouter = Router();

prescriptionRouter.use(authenticate);

/** Patient: own issued prescriptions (medication history). */
prescriptionRouter.get('/', authorize('PATIENT'), async (req: Request, res: Response) => {
  const query = parse(listPrescriptionsQuery, req.query);
  res.json({ success: true, data: await service.listForPatient(requireAuth(req).userId, query) });
});

/** Doctor: prescriptions they wrote, drafts included. */
prescriptionRouter.get('/authored', authorize('DOCTOR'), async (req: Request, res: Response) => {
  const query = parse(listPrescriptionsQuery, req.query);
  res.json({ success: true, data: await service.listForDoctor(requireAuth(req).userId, query) });
});

prescriptionRouter.get('/:id', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  res.json({ success: true, data: await service.getPrescription(requireAuth(req), id) });
});

prescriptionRouter.put('/:id', authorize('DOCTOR'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const body = parse(prescriptionBodySchema, req.body);
  res.json({ success: true, data: await service.updateDraft(requireAuth(req), id, body, req.ip) });
});

prescriptionRouter.post('/:id/issue', authorize('DOCTOR'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  res.json({ success: true, data: await service.issue(requireAuth(req), id, req.ip) });
});

prescriptionRouter.post('/:id/cancel', authorize('DOCTOR'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const body = parse(cancelPrescriptionSchema, req.body ?? {});
  res.json({ success: true, data: await service.cancel(requireAuth(req), id, body.reason, req.ip) });
});
