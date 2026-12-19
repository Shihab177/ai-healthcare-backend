import { Router, type Request, type Response } from 'express';
import { uuidParam } from '../../common/validation/common.schema.js';
import { parse } from '../../common/validation/parse.js';
import { authenticate, requireAuth } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { listMetricsQuery, patientIdParam, recordMetricSchema, seriesQuery } from './health-metric.schema.js';
import * as service from './health-metric.service.js';
import { METRICS } from './metric.catalog.js';

export const healthMetricRouter = Router();

healthMetricRouter.use(authenticate, (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

/** Supported metric types, units and contexts, so the app does not hard-code them. */
healthMetricRouter.get('/types', (_req: Request, res: Response) => {
  res.json({
    success: true,
    data: Object.entries(METRICS).map(([type, d]) => ({
      type,
      canonicalUnit: d.canonicalUnit,
      units: Object.keys(d.units),
      paired: d.second ? d.second.name : null,
      contexts: d.contexts ?? [],
    })),
  });
});

// ── Patient ──

healthMetricRouter.post('/', authorize('PATIENT'), async (req: Request, res: Response) => {
  const body = parse(recordMetricSchema, req.body);
  const { metric, created } = await service.recordOwnMetric(requireAuth(req).userId, body);
  res.status(created ? 201 : 200).json({ success: true, data: metric });
});

healthMetricRouter.get('/', authorize('PATIENT'), async (req: Request, res: Response) => {
  const { page, pageSize, ...filters } = parse(listMetricsQuery, req.query);
  res.json({ success: true, data: await service.listOwnMetrics(requireAuth(req).userId, filters, { page, pageSize }) });
});

healthMetricRouter.get('/summary', authorize('PATIENT'), async (req: Request, res: Response) => {
  res.json({ success: true, data: await service.summary(requireAuth(req).userId) });
});

healthMetricRouter.get('/series', authorize('PATIENT'), async (req: Request, res: Response) => {
  const query = parse(seriesQuery, req.query);
  res.json({ success: true, data: await service.series(requireAuth(req).userId, query) });
});

healthMetricRouter.delete('/:id', authorize('PATIENT'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  await service.deleteOwnMetric(requireAuth(req).userId, id);
  res.status(204).end();
});

// ── Doctor (only around an appointment with the patient) ──

healthMetricRouter.get('/patients/:patientId', authorize('DOCTOR'), async (req: Request, res: Response) => {
  const { patientId } = parse(patientIdParam, req.params);
  const { page, pageSize, ...filters } = parse(listMetricsQuery, req.query);
  res.json({
    success: true,
    data: await service.listPatientMetricsForDoctor(requireAuth(req).userId, patientId, filters, { page, pageSize }, req.ip),
  });
});

healthMetricRouter.post('/patients/:patientId', authorize('DOCTOR'), async (req: Request, res: Response) => {
  const { patientId } = parse(patientIdParam, req.params);
  const body = parse(recordMetricSchema, req.body);
  const { metric, created } = await service.recordMetricForPatient(requireAuth(req).userId, patientId, body, req.ip);
  res.status(created ? 201 : 200).json({ success: true, data: metric });
});
