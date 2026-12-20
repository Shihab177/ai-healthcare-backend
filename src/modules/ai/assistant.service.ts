import { AppError } from '../../common/errors/app-error.js';
import { logger } from '../../common/logger/logger.js';
import type { Pagination } from '../../common/validation/common.schema.js';
import { paginated, toSkipTake } from '../../common/validation/common.schema.js';
import { env } from '../../config/env.js';
import { prisma } from '../../database/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { requireEnabled } from '../feature-flags/feature-flag.service.js';
import { recordConsent, revokeConsentByPurpose } from '../patients/consent.service.js';
import { getPatientIdForUser } from '../patients/patient.service.js';
import {
  AI_CONSENT_PURPOSE,
  AI_CONSENT_VERSION,
  EMERGENCY_NUMBER,
  HISTORY_TURNS,
  MAX_PASSAGES,
  MIN_QUOTE_CHARS,
  PROMPT_VERSION,
} from './ai.policy.js';
import { AiProviderError, getAiProvider, type ModelReply, type ReplyKind } from './provider.js';
import { retriever, type RetrievedPassage } from './retrieval.js';
import {
  DISCLAIMER,
  detectLanguage,
  detectRedFlags,
  emergencyReply,
  insufficientReply,
  redactPersonalData,
  refusalReply,
  stripRedactionMarkers,
  type ReplyLanguage,
} from './safety.js';

/** Audit actions that use up the hourly AI message allowance. */
const COUNTED_AI_ACTIONS = ['AI_MESSAGE', 'AI_MESSAGE_FAILED'] as const;

type SafetyStatus = 'OK' | 'EMERGENCY_ESCALATED' | 'REFUSED' | 'BLOCKED' | 'INSUFFICIENT_EVIDENCE';

export interface StoredCitation {
  sourceId: string;
  chunkId: string;
  title: string;
  publisher: string | null;
  sourceUrl: string | null;
  heading: string | null;
  quote: string;
}

// ───────────────────────────── Consent ─────────────────────────────

async function currentConsent(patientId: string) {
  return prisma.patientConsent.findFirst({
    where: { patientId, purpose: AI_CONSENT_PURPOSE, status: 'GRANTED' },
    orderBy: { grantedAt: 'desc' },
  });
}

export async function getConsent(userId: string) {
  const patientId = await getPatientIdForUser(userId);
  const consent = await currentConsent(patientId);
  return {
    granted: !!consent && consent.version === AI_CONSENT_VERSION,
    grantedAt: consent?.grantedAt ?? null,
    grantedVersion: consent?.version ?? null,
    currentVersion: AI_CONSENT_VERSION,
  };
}

// Same records as /patients/me/consents; this endpoint stays for the AI screen.
export async function grantConsent(userId: string, ip?: string) {
  const patientId = await getPatientIdForUser(userId);
  await prisma.$transaction((tx) =>
    recordConsent(tx, { userId, patientId, purpose: AI_CONSENT_PURPOSE, version: AI_CONSENT_VERSION, ip }),
  );
  return getConsent(userId);
}

export async function revokeConsent(userId: string, ip?: string) {
  await revokeConsentByPurpose(userId, AI_CONSENT_PURPOSE, ip);
  return getConsent(userId);
}

// ─────────────────────────── Conversations ───────────────────────────

const conversationSelect = { id: true, title: true, status: true, createdAt: true, updatedAt: true } as const;

async function ownConversation(patientId: string, id: string) {
  const conversation = await prisma.aiConversation.findFirst({ where: { id, patientId }, select: conversationSelect });
  // 404 rather than 403: do not reveal that someone else's conversation exists.
  if (!conversation) throw AppError.notFound('Conversation');
  return conversation;
}

export async function createConversation(userId: string, title?: string) {
  const patientId = await getPatientIdForUser(userId);
  return prisma.aiConversation.create({ data: { patientId, title: title ?? null }, select: conversationSelect });
}

export async function listConversations(userId: string, status: 'ACTIVE' | 'ARCHIVED' | undefined, page: Pagination) {
  const patientId = await getPatientIdForUser(userId);
  const where = { patientId, ...(status ? { status } : {}) };
  const [items, total] = await Promise.all([
    prisma.aiConversation.findMany({ where, select: conversationSelect, orderBy: { updatedAt: 'desc' }, ...toSkipTake(page) }),
    prisma.aiConversation.count({ where }),
  ]);
  return paginated(items, total, page);
}

const messageSelect = {
  id: true,
  role: true,
  content: true,
  kind: true,
  safetyStatus: true,
  citations: true,
  createdAt: true,
} as const;

type MessageRow = Prisma.AiMessageGetPayload<{ select: typeof messageSelect }>;

function presentMessage(m: MessageRow) {
  if (m.role !== 'ASSISTANT') return { id: m.id, role: m.role, content: m.content, createdAt: m.createdAt };
  const lang = detectLanguage(m.content);
  return {
    ...m,
    citations: (m.citations as StoredCitation[] | null) ?? [],
    disclaimer: DISCLAIMER[lang],
    ...(m.safetyStatus === 'EMERGENCY_ESCALATED' ? { emergency: { callNumber: EMERGENCY_NUMBER } } : {}),
  };
}

export async function listMessages(userId: string, conversationId: string, page: Pagination) {
  const patientId = await getPatientIdForUser(userId);
  await ownConversation(patientId, conversationId);
  const where = { conversationId, role: { in: ['USER', 'ASSISTANT'] as ('USER' | 'ASSISTANT')[] } };
  const [items, total] = await Promise.all([
    prisma.aiMessage.findMany({ where, select: messageSelect, orderBy: { createdAt: 'asc' }, ...toSkipTake(page) }),
    prisma.aiMessage.count({ where }),
  ]);
  return paginated(items.map(presentMessage), total, page);
}

export async function setConversationStatus(userId: string, id: string, status: 'ACTIVE' | 'ARCHIVED') {
  const patientId = await getPatientIdForUser(userId);
  await ownConversation(patientId, id);
  return prisma.aiConversation.update({ where: { id }, data: { status }, select: conversationSelect });
}

/** The patient can erase a conversation. Audit events stay, without content, detached from it. */
export async function deleteConversation(userId: string, id: string) {
  const patientId = await getPatientIdForUser(userId);
  await ownConversation(patientId, id);
  await prisma.$transaction(async (tx) => {
    await tx.aiConversation.delete({ where: { id } });
    await tx.aiAuditEvent.create({ data: { userId, action: 'AI_CONVERSATION_DELETED', metadata: { conversationId: id } } });
  });
}

// ───────────────────────────── Messages ─────────────────────────────

const normaliseForMatch = (s: string) => s.normalize('NFC').replace(/[\s\u00A0]+/g, ' ').trim().toLowerCase();

/**
 * Keep only citations whose quote really appears in the passage they point
 * to. A quote the model invented, or attached to the wrong passage, is dropped.
 */
export function verifyCitations(reply: ModelReply, passages: RetrievedPassage[]): StoredCitation[] {
  const seen = new Set<string>();
  const out: StoredCitation[] = [];
  for (const c of reply.citations) {
    const passage = passages[c.sourceIndex - 1];
    const quote = c.quote.trim();
    if (!passage || quote.length < MIN_QUOTE_CHARS) continue;
    if (!normaliseForMatch(passage.content).includes(normaliseForMatch(quote))) continue;
    const key = `${passage.chunkId}:${normaliseForMatch(quote)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      sourceId: passage.sourceId,
      chunkId: passage.chunkId,
      title: passage.title,
      publisher: passage.publisher,
      sourceUrl: passage.sourceUrl,
      heading: passage.heading,
      quote,
    });
  }
  return out;
}

const SAFETY_BY_KIND: Record<ReplyKind, SafetyStatus> = {
  answer: 'OK',
  clarify: 'OK',
  insufficient: 'INSUFFICIENT_EVIDENCE',
  refuse: 'REFUSED',
  emergency: 'EMERGENCY_ESCALATED',
};

interface AssistantDraft {
  kind: ReplyKind;
  text: string;
  citations: StoredCitation[];
  retrievedChunkIds: string[];
  modelVersion: string | null;
  inputTokens?: number | undefined;
  outputTokens?: number | undefined;
  /** Why the server overrode or skipped the model, for the audit trail. */
  gate: string;
}

/** Earlier turns as user/assistant pairs, oldest first. Only answers and clarifying questions are replayed. */
async function loadHistory(conversationId: string) {
  const rows = await prisma.aiMessage.findMany({
    where: { conversationId, role: { in: ['USER', 'ASSISTANT'] } },
    orderBy: { createdAt: 'desc' },
    take: HISTORY_TURNS * 2,
    select: { role: true, content: true, kind: true },
  });
  rows.reverse();
  const history: { role: 'user' | 'assistant'; text: string }[] = [];
  for (let i = 0; i + 1 < rows.length; i++) {
    const u = rows[i]!;
    const a = rows[i + 1]!;
    if (u.role === 'USER' && a.role === 'ASSISTANT') {
      if (a.kind === 'answer' || a.kind === 'clarify') {
        history.push({ role: 'user', text: u.content }, { role: 'assistant', text: a.content });
      }
      i++;
    }
  }
  return history;
}

async function draftReply(conversationId: string, question: string, lang: ReplyLanguage): Promise<AssistantDraft> {
  // 1. Red flags: fixed guidance, no model call.
  const redFlag = detectRedFlags(question);
  if (redFlag) {
    return {
      kind: 'emergency',
      text: emergencyReply(lang, redFlag.ruleId),
      citations: [],
      retrievedChunkIds: [],
      modelVersion: null,
      gate: `red_flag:${redFlag.ruleId}`,
    };
  }

  // 2. Retrieval. Follow-ups like "and for children?" lean on the previous question.
  const previousQuestion = await prisma.aiMessage.findFirst({
    where: { conversationId, role: 'USER' },
    orderBy: { createdAt: 'desc' },
    select: { content: true },
  });
  const searchText = stripRedactionMarkers(question);
  let passages = await retriever.search(searchText, MAX_PASSAGES, env.AI_MIN_TERM_COVERAGE);
  if (!passages.length && previousQuestion) {
    const combined = `${stripRedactionMarkers(previousQuestion.content)} ${searchText}`;
    passages = await retriever.search(combined, MAX_PASSAGES, env.AI_MIN_TERM_COVERAGE);
  }
  if (!passages.length) {
    return {
      kind: 'insufficient',
      text: insufficientReply(lang),
      citations: [],
      retrievedChunkIds: [],
      modelVersion: null,
      gate: 'no_evidence',
    };
  }

  // 3. Model.
  const provider = getAiProvider();
  if (!provider) throw AppError.serviceUnavailable('The AI assistant is turned off');
  const history = await loadHistory(conversationId);
  let result;
  try {
    result = await provider.generate({
      question,
      language: lang,
      history,
      passages: passages.map((p, i) => ({ index: i + 1, title: p.title, publisher: p.publisher, heading: p.heading, content: p.content })),
    });
  } catch (err) {
    logger.error({ err: err instanceof AiProviderError ? (err.cause ?? err) : err }, 'AI provider failed');
    throw new AppError(502, 'AI_UNAVAILABLE', 'The AI assistant is not available right now. Please try again later.');
  }

  const retrievedChunkIds = passages.map((p) => p.chunkId);
  const base = { retrievedChunkIds, modelVersion: result.modelVersion, inputTokens: result.inputTokens, outputTokens: result.outputTokens };
  const { reply } = result;

  // 4. Server-side checks on what came back.
  switch (reply.kind) {
    case 'emergency':
      return { ...base, kind: 'emergency', text: emergencyReply(lang), citations: [], gate: 'model_emergency' };
    case 'refuse':
      return { ...base, kind: 'refuse', text: reply.text.trim() || refusalReply(lang), citations: [], gate: 'model_refuse' };
    case 'insufficient':
      return { ...base, kind: 'insufficient', text: insufficientReply(lang), citations: [], gate: 'model_insufficient' };
    case 'clarify':
      return reply.text.trim()
        ? { ...base, kind: 'clarify', text: reply.text.trim(), citations: [], gate: 'model_clarify' }
        : { ...base, kind: 'insufficient', text: insufficientReply(lang), citations: [], gate: 'empty_reply' };
    case 'answer': {
      const citations = verifyCitations(reply, passages);
      // An answer we cannot tie to reviewed text is not shown.
      if (!citations.length || !reply.text.trim()) {
        return { ...base, kind: 'insufficient', text: insufficientReply(lang), citations: [], gate: 'unverified_citations' };
      }
      return { ...base, kind: 'answer', text: reply.text.trim(), citations, gate: 'model_answer' };
    }
  }
}

export async function sendMessage(userId: string, conversationId: string, rawContent: string) {
  const patientId = await getPatientIdForUser(userId);
  const conversation = await ownConversation(patientId, conversationId);
  if (conversation.status !== 'ACTIVE') throw AppError.conflict('This conversation is archived', 'CONVERSATION_ARCHIVED');
  if (env.AI_PROVIDER === 'disabled') throw AppError.serviceUnavailable('The AI assistant is turned off');
  await requireEnabled('ai_assistant', 'The AI assistant is temporarily unavailable. For urgent problems call 999.');

  const consent = await currentConsent(patientId);
  if (!consent || consent.version !== AI_CONSENT_VERSION) {
    throw AppError.forbidden('Please read and accept the AI assistant terms first', 'AI_CONSENT_REQUIRED');
  }

  // Hourly limit. The audit row is written first, as a reservation, and then
  // counted, so parallel requests cannot all slip under the limit. Audit rows
  // outlive deleted conversations, so deleting a chat does not reset the count,
  // and a failed request keeps its row (as AI_MESSAGE_FAILED), so it counts too.
  const reservation = await prisma.aiAuditEvent.create({
    data: { userId, conversationId, action: 'AI_MESSAGE', metadata: { pending: true } },
    select: { id: true },
  });
  const used = await prisma.aiAuditEvent.count({
    where: { userId, action: { in: [...COUNTED_AI_ACTIONS] }, createdAt: { gte: new Date(Date.now() - 60 * 60 * 1000) } },
  });
  if (used > env.AI_MESSAGES_PER_HOUR) {
    await prisma.aiAuditEvent.delete({ where: { id: reservation.id } });
    throw AppError.tooManyRequests('You have reached the hourly limit for the AI assistant. Please try again later.');
  }

  // Contact details never leave the server and are not stored.
  const { text: question, redactions } = redactPersonalData(rawContent);
  const lang = detectLanguage(question);

  const started = Date.now();
  let draft: AssistantDraft;
  try {
    draft = await draftReply(conversationId, question, lang);
  } catch (err) {
    await prisma.aiAuditEvent
      .update({
        where: { id: reservation.id },
        data: { action: 'AI_MESSAGE_FAILED', metadata: { error: err instanceof AppError ? err.code : 'INTERNAL_ERROR' } },
      })
      .catch((e: unknown) => logger.error({ err: e }, 'Failed to record failed AI message'));
    throw err;
  }
  const latencyMs = Date.now() - started;
  const safetyStatus = SAFETY_BY_KIND[draft.kind];

  const [userMessage, assistantMessage] = await prisma.$transaction(async (tx) => {
    const now = Date.now();
    const u = await tx.aiMessage.create({
      data: { conversationId, role: 'USER', content: question, createdAt: new Date(now) },
      select: messageSelect,
    });
    // One millisecond later so ordering by createdAt is stable.
    const a = await tx.aiMessage.create({
      data: {
        conversationId,
        role: 'ASSISTANT',
        content: draft.text,
        kind: draft.kind,
        safetyStatus,
        modelVersion: draft.modelVersion,
        promptVersion: PROMPT_VERSION,
        sourceIds: draft.retrievedChunkIds,
        citations: draft.citations as unknown as Prisma.InputJsonValue,
        latencyMs,
        inputTokens: draft.inputTokens ?? null,
        outputTokens: draft.outputTokens ?? null,
        createdAt: new Date(now + 1),
      },
      select: messageSelect,
    });
    await tx.aiConversation.update({
      where: { id: conversationId },
      data: { title: conversation.title ?? question.slice(0, 60), updatedAt: new Date() },
    });
    // Metadata only. Message text stays in the conversation, which the patient can delete.
    await tx.aiAuditEvent.update({
      where: { id: reservation.id },
      data: {
        modelVersion: draft.modelVersion,
        metadata: {
          kind: draft.kind,
          safetyStatus,
          gate: draft.gate,
          language: lang,
          redactions,
          retrieved: draft.retrievedChunkIds.length,
          citations: draft.citations.length,
          latencyMs,
          promptVersion: PROMPT_VERSION,
        },
      },
    });
    return [u, a];
  });

  return { userMessage: presentMessage(userMessage), assistantMessage: presentMessage(assistantMessage) };
}

// ───────────────────────────── Feedback ─────────────────────────────

export async function giveFeedback(userId: string, messageId: string, rating: 1 | -1, feedback?: string) {
  const patientId = await getPatientIdForUser(userId);
  const message = await prisma.aiMessage.findFirst({
    where: { id: messageId, role: 'ASSISTANT', conversation: { patientId } },
    select: { id: true },
  });
  if (!message) throw AppError.notFound('Message');

  const existing = await prisma.aiFeedback.findFirst({ where: { messageId, userId }, select: { id: true } });
  const data = { rating, feedback: feedback ?? null };
  const saved = existing
    ? await prisma.aiFeedback.update({ where: { id: existing.id }, data })
    : await prisma.aiFeedback.create({ data: { ...data, messageId, userId } });
  return { id: saved.id, messageId, rating: saved.rating, feedback: saved.feedback };
}
