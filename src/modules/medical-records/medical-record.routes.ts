import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { paginationQuery, uuidParam } from '../../common/validation/common.schema.js';
import { parse } from '../../common/validation/parse.js';
import { authenticate, requireAuth } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import {
  listRecordsQuery,
  shareSchema,
  sharedWithMeQuery,
  startUploadSchema,
  updateRecordSchema,
} from './medical-record.schema.js';
import * as service from './medical-record.service.js';

export const medicalRecordRouter = Router();

medicalRecordRouter.use(authenticate);

// Medical file URLs must never be cached by browsers or proxies.
medicalRecordRouter.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  next();
});

medicalRecordRouter.post('/upload-signature', authorize('PATIENT'), async (req: Request, res: Response) => {
  const body = parse(startUploadSchema, req.body);
  res.status(201).json({ success: true, data: await service.startUpload(requireAuth(req).userId, body, req.ip) });
});

medicalRecordRouter.get('/', authorize('PATIENT'), async (req: Request, res: Response) => {
  const query = parse(listRecordsQuery, req.query);
  res.json({ success: true, data: await service.listMine(requireAuth(req).userId, query) });
});

medicalRecordRouter.get('/shared-with-me', authorize('DOCTOR'), async (req: Request, res: Response) => {
  const query = parse(sharedWithMeQuery, req.query);
  res.json({ success: true, data: await service.listSharedWithMe(requireAuth(req), query) });
});

medicalRecordRouter.post('/:id/complete-upload', authorize('PATIENT'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  res.json({ success: true, data: await service.completeUpload(requireAuth(req).userId, id, req.ip) });
});

medicalRecordRouter.get('/:id', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  res.json({ success: true, data: await service.getRecord(requireAuth(req), id, req.ip) });
});

medicalRecordRouter.get('/:id/download-url', async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  res.json({ success: true, data: await service.createDownloadUrl(requireAuth(req), id, req.ip) });
});

medicalRecordRouter.patch('/:id', authorize('PATIENT'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const body = parse(updateRecordSchema, req.body);
  res.json({ success: true, data: await service.updateRecord(requireAuth(req), id, body, req.ip) });
});

medicalRecordRouter.delete('/:id', authorize('PATIENT'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  await service.deleteRecord(requireAuth(req), id, req.ip);
  res.status(204).end();
});

medicalRecordRouter.post('/:id/share', authorize('PATIENT'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const body = parse(shareSchema, req.body);
  res.status(201).json({
    success: true,
    data: await service.share(requireAuth(req), id, body.doctorId, body.expiresInDays, req.ip),
  });
});

medicalRecordRouter.get('/:id/shares', authorize('PATIENT'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  res.json({ success: true, data: await service.listShares(requireAuth(req), id) });
});

medicalRecordRouter.delete('/:id/share/:shareId', authorize('PATIENT'), async (req: Request, res: Response) => {
  const { id, shareId } = parse(z.object({ id: z.uuid(), shareId: z.uuid() }), req.params);
  await service.revokeShare(requireAuth(req), id, shareId, req.ip);
  res.status(204).end();
});

medicalRecordRouter.get('/:id/access-log', authorize('PATIENT'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParam, req.params);
  const pagination = parse(paginationQuery, req.query);
  res.json({ success: true, data: await service.accessLog(requireAuth(req), id, pagination) });
});
