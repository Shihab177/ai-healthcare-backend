import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { parse } from '../../common/validation/parse.js';
import { requireAuth } from '../../middlewares/authenticate.js';
import * as service from './feature-flag.service.js';

const keyParam = z.object({ key: z.string().regex(/^[a-z][a-z0-9_]{1,63}$/, 'Use lower_snake_case, 2-64 characters') });
const setSchema = z
  .object({
    enabled: z.boolean(),
    description: z.string().trim().max(255).optional(),
    clientVisible: z.boolean().optional(),
    /** Why the change was made; kept in the audit log. */
    reason: z.string().trim().min(3).max(500),
  })
  .strict();
const deleteSchema = z.object({ reason: z.string().trim().min(3).max(500) }).strict();

/** Public app configuration, mounted at /api/v1/config. */
export const configRouter = Router();
configRouter.get('/', async (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'public, max-age=30');
  res.json({ success: true, data: await service.clientConfig() });
});

/** Admin management, mounted at /api/v1/admin/feature-flags (the admin router checks the role). */
export const featureFlagAdminRouter = Router();

featureFlagAdminRouter.get('/', async (_req: Request, res: Response) => {
  res.json({ success: true, data: await service.listFlags() });
});

featureFlagAdminRouter.put('/:key', async (req: Request, res: Response) => {
  const { key } = parse(keyParam, req.params);
  const body = parse(setSchema, req.body);
  res.json({ success: true, data: await service.setFlag(requireAuth(req).userId, key, body, req.ip) });
});

featureFlagAdminRouter.delete('/:key', async (req: Request, res: Response) => {
  const { key } = parse(keyParam, req.params);
  const body = parse(deleteSchema, req.body ?? {});
  await service.deleteFlag(requireAuth(req).userId, key, body.reason, req.ip);
  res.status(204).end();
});
