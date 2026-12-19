import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { parse } from '../../common/validation/parse.js';
import { prisma } from '../../database/prisma.js';
import { authenticate, requireAuth } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { recordAudit } from '../audit-logs/audit-log.service.js';

const createSpecialtySchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    nameBn: z.string().trim().max(100).optional(),
    description: z.string().trim().max(1000).optional(),
  })
  .strict();

export const specialtyRouter = Router();

specialtyRouter.get('/', async (_req: Request, res: Response) => {
  const items = await prisma.specialty.findMany({ orderBy: { name: 'asc' } });
  res.json({ success: true, data: items });
});

specialtyRouter.post('/', authenticate, authorize('ADMIN'), async (req: Request, res: Response) => {
  const body = parse(createSpecialtySchema, req.body);
  const specialty = await prisma.specialty.create({
    data: { name: body.name, nameBn: body.nameBn ?? null, description: body.description ?? null },
  });
  await recordAudit({
    actorId: requireAuth(req).userId,
    action: 'SPECIALTY_CREATED',
    resourceType: 'specialty',
    resourceId: specialty.id,
    ip: req.ip,
  });
  res.status(201).json({ success: true, data: specialty });
});
