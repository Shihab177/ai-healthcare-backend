import type { z } from 'zod';
import { AppError } from '../../common/errors/app-error.js';
import type { Pagination } from '../../common/validation/common.schema.js';
import { paginated, toSkipTake } from '../../common/validation/common.schema.js';
import { env } from '../../config/env.js';
import { prisma } from '../../database/prisma.js';
import { recordAudit } from '../audit-logs/audit-log.service.js';
import { MAX_PASSAGES } from './ai.policy.js';
import { chunkText, retriever } from './retrieval.js';
import type { approveSourceSchema, createSourceSchema, updateSourceSchema } from './ai.schema.js';

type CreateInput = z.infer<typeof createSourceSchema>;
type UpdateInput = z.infer<typeof updateSourceSchema>;
type ApproveInput = z.infer<typeof approveSourceSchema>;

const sourceSelect = {
  id: true,
  title: true,
  publisher: true,
  sourceUrl: true,
  license: true,
  language: true,
  version: true,
  status: true,
  clinicalReviewer: true,
  reviewNotes: true,
  reviewedById: true,
  reviewedAt: true,
  chunkCount: true,
  createdAt: true,
  updatedAt: true,
} as const;

export async function listSources(filters: { status?: 'DRAFT' | 'APPROVED' | 'RETIRED' | undefined }, page: Pagination) {
  const where = filters.status ? { status: filters.status } : {};
  const [items, total] = await Promise.all([
    prisma.aiSource.findMany({ where, select: sourceSelect, orderBy: { updatedAt: 'desc' }, ...toSkipTake(page) }),
    prisma.aiSource.count({ where }),
  ]);
  return paginated(items, total, page);
}

export async function getSource(id: string) {
  const source = await prisma.aiSource.findUnique({
    where: { id },
    select: { ...sourceSelect, chunks: { orderBy: { ordinal: 'asc' }, select: { id: true, ordinal: true, heading: true, content: true } } },
  });
  if (!source) throw AppError.notFound('Knowledge source');
  return source;
}

export async function createSource(adminId: string, input: CreateInput, ip?: string) {
  const chunks = chunkText(input.content);
  if (!chunks.length) throw AppError.badRequest('The content has no text to index');

  const source = await prisma.$transaction(async (tx) => {
    const created = await tx.aiSource.create({
      data: {
        title: input.title,
        publisher: input.publisher ?? null,
        sourceUrl: input.sourceUrl ?? null,
        license: input.license ?? null,
        language: input.language,
        version: input.version ?? null,
        chunkCount: chunks.length,
      },
      select: { id: true },
    });
    await tx.aiSourceChunk.createMany({ data: chunks.map((c) => ({ ...c, sourceId: created.id })) });
    await recordAudit(
      { actorId: adminId, action: 'AI_SOURCE_CREATED', resourceType: 'AiSource', resourceId: created.id, ip, metadata: { chunks: chunks.length } },
      tx,
    );
    return created;
  });
  return getSource(source.id);
}

/** Only drafts can change: an approved text is what the clinician signed off. */
export async function updateSource(adminId: string, id: string, input: UpdateInput, ip?: string) {
  const existing = await prisma.aiSource.findUnique({ where: { id }, select: { status: true } });
  if (!existing) throw AppError.notFound('Knowledge source');
  if (existing.status !== 'DRAFT') {
    throw AppError.conflict('Only draft sources can be edited. Create a new version instead.', 'SOURCE_NOT_DRAFT');
  }

  const chunks = input.content !== undefined ? chunkText(input.content) : null;
  if (chunks && !chunks.length) throw AppError.badRequest('The content has no text to index');

  await prisma.$transaction(async (tx) => {
    const { content: _content, ...fields } = input;
    await tx.aiSource.update({
      where: { id },
      data: { ...fields, ...(chunks ? { chunkCount: chunks.length } : {}) },
    });
    if (chunks) {
      await tx.aiSourceChunk.deleteMany({ where: { sourceId: id } });
      await tx.aiSourceChunk.createMany({ data: chunks.map((c) => ({ ...c, sourceId: id })) });
    }
    await recordAudit({ actorId: adminId, action: 'AI_SOURCE_UPDATED', resourceType: 'AiSource', resourceId: id, ip }, tx);
  });
  return getSource(id);
}

export async function approveSource(adminId: string, id: string, input: ApproveInput, ip?: string) {
  const existing = await prisma.aiSource.findUnique({ where: { id }, select: { status: true } });
  if (!existing) throw AppError.notFound('Knowledge source');
  if (existing.status !== 'DRAFT') throw AppError.conflict('Only draft sources can be approved', 'SOURCE_NOT_DRAFT');

  await prisma.$transaction(async (tx) => {
    // Conditional update: two admins approving at once cannot both succeed.
    const { count } = await tx.aiSource.updateMany({
      where: { id, status: 'DRAFT' },
      data: {
        status: 'APPROVED',
        clinicalReviewer: input.clinicalReviewer,
        reviewNotes: input.reviewNotes ?? null,
        reviewedById: adminId,
        reviewedAt: new Date(),
      },
    });
    if (!count) throw AppError.conflict('Only draft sources can be approved', 'SOURCE_NOT_DRAFT');
    await recordAudit(
      { actorId: adminId, action: 'AI_SOURCE_APPROVED', resourceType: 'AiSource', resourceId: id, ip, metadata: { clinicalReviewer: input.clinicalReviewer } },
      tx,
    );
  });
  retriever.invalidate();
  return getSource(id);
}

/** Takes a source out of answers at once. Past answers keep their citation snapshot. */
export async function retireSource(adminId: string, id: string, ip?: string) {
  const existing = await prisma.aiSource.findUnique({ where: { id }, select: { status: true } });
  if (!existing) throw AppError.notFound('Knowledge source');
  if (existing.status === 'RETIRED') return getSource(id);

  await prisma.$transaction(async (tx) => {
    await tx.aiSource.update({ where: { id }, data: { status: 'RETIRED' } });
    await recordAudit({ actorId: adminId, action: 'AI_SOURCE_RETIRED', resourceType: 'AiSource', resourceId: id, ip }, tx);
  });
  retriever.invalidate();
  return getSource(id);
}

/** Lets an admin see which approved passages a question would retrieve, without calling the model. */
export async function previewSearch(query: string) {
  const results = await retriever.search(query, MAX_PASSAGES, 0);
  return {
    minCoverage: env.AI_MIN_TERM_COVERAGE,
    results: results.map((r) => ({
      sourceId: r.sourceId,
      chunkId: r.chunkId,
      title: r.title,
      heading: r.heading,
      score: Math.round(r.score * 100) / 100,
      coverage: Math.round(r.coverage * 100) / 100,
      wouldBeUsed: r.coverage >= env.AI_MIN_TERM_COVERAGE,
      excerpt: r.content.slice(0, 300),
    })),
  };
}
