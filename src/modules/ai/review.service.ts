import { AppError } from '../../common/errors/app-error.js';
import type { Pagination } from '../../common/validation/common.schema.js';
import { paginated, toSkipTake } from '../../common/validation/common.schema.js';
import { prisma } from '../../database/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { recordAudit } from '../audit-logs/audit-log.service.js';
import { flaggedWhere } from '../reports/report.service.js';

export type QueueReason = 'flagged' | 'negative_feedback' | 'emergency' | 'refused' | 'insufficient';
type Outcome = 'NO_ISSUE' | 'CONTENT_ISSUE' | 'SAFETY_ISSUE' | 'RED_FLAG_FALSE_POSITIVE';

function reasonWhere(reason: QueueReason): Prisma.AiMessageWhereInput {
  switch (reason) {
    case 'flagged':
      return flaggedWhere();
    case 'negative_feedback':
      return { role: 'ASSISTANT', feedback: { some: { rating: { lt: 0 } } } };
    case 'emergency':
      return { role: 'ASSISTANT', safetyStatus: 'EMERGENCY_ESCALATED' };
    case 'refused':
      return { role: 'ASSISTANT', safetyStatus: 'REFUSED' };
    case 'insufficient':
      return { role: 'ASSISTANT', safetyStatus: 'INSUFFICIENT_EVIDENCE' };
  }
}

/**
 * The review queue shows metadata only. Message text is health data and is
 * shown one message at a time through viewMessage(), with a logged reason.
 */
export async function reviewQueue(reason: QueueReason, reviewed: boolean | undefined, page: Pagination) {
  const where: Prisma.AiMessageWhereInput = {
    ...reasonWhere(reason),
    ...(reviewed === undefined ? {} : reviewed ? { review: { isNot: null } } : { review: null }),
  };
  const [rows, total] = await Promise.all([
    prisma.aiMessage.findMany({
      where,
      select: {
        id: true,
        kind: true,
        safetyStatus: true,
        modelVersion: true,
        promptVersion: true,
        citations: true,
        latencyMs: true,
        createdAt: true,
        feedback: { select: { rating: true, feedback: true } },
        review: { select: { outcome: true, createdAt: true, reviewer: { select: { fullName: true } } } },
      },
      orderBy: { createdAt: 'desc' },
      ...toSkipTake(page),
    }),
    prisma.aiMessage.count({ where }),
  ]);
  return paginated(
    rows.map((m) => ({
      id: m.id,
      kind: m.kind,
      safetyStatus: m.safetyStatus,
      modelVersion: m.modelVersion,
      promptVersion: m.promptVersion,
      citationCount: Array.isArray(m.citations) ? m.citations.length : 0,
      latencyMs: m.latencyMs,
      createdAt: m.createdAt,
      feedback: m.feedback.map((f) => ({ rating: f.rating, hasComment: !!f.feedback })),
      review: m.review,
    })),
    total,
    page,
  );
}

/**
 * Show one answer with the question before it. Requires a reason, writes an
 * audit event, and never reveals who the patient is.
 */
export async function viewMessage(adminId: string, messageId: string, reason: string, ip?: string) {
  const message = await prisma.aiMessage.findFirst({
    where: { id: messageId, role: 'ASSISTANT' },
    select: {
      id: true,
      conversationId: true,
      content: true,
      kind: true,
      safetyStatus: true,
      citations: true,
      modelVersion: true,
      promptVersion: true,
      createdAt: true,
      feedback: { select: { rating: true, feedback: true, createdAt: true } },
      review: { select: { outcome: true, notes: true, createdAt: true, reviewer: { select: { fullName: true } } } },
    },
  });
  if (!message) throw AppError.notFound('AI message');

  const question = await prisma.aiMessage.findFirst({
    where: { conversationId: message.conversationId, role: 'USER', createdAt: { lte: message.createdAt } },
    orderBy: { createdAt: 'desc' },
    select: { content: true, createdAt: true },
  });

  await recordAudit({
    actorId: adminId,
    action: 'AI_MESSAGE_CONTENT_VIEWED',
    resourceType: 'AiMessage',
    resourceId: messageId,
    reason,
    ip,
  });

  const { conversationId: _hidden, ...rest } = message;
  return { ...rest, question };
}

export async function reviewMessage(adminId: string, messageId: string, outcome: Outcome, notes: string | undefined, ip?: string) {
  const exists = await prisma.aiMessage.count({ where: { id: messageId, role: 'ASSISTANT' } });
  if (!exists) throw AppError.notFound('AI message');

  const review = await prisma.$transaction(async (tx) => {
    const saved = await tx.aiSafetyReview.upsert({
      where: { messageId },
      create: { messageId, reviewerId: adminId, outcome, notes: notes ?? null },
      update: { reviewerId: adminId, outcome, notes: notes ?? null },
      select: { messageId: true, outcome: true, notes: true, createdAt: true, updatedAt: true },
    });
    await recordAudit(
      { actorId: adminId, action: 'AI_MESSAGE_REVIEWED', resourceType: 'AiMessage', resourceId: messageId, ip, metadata: { outcome } },
      tx,
    );
    return saved;
  });
  return review;
}
