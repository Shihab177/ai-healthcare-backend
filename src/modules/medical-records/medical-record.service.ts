import { randomUUID } from 'node:crypto';
import { AppError } from '../../common/errors/app-error.js';
import { logger } from '../../common/logger/logger.js';
import { paginated, toSkipTake, type Pagination } from '../../common/validation/common.schema.js';
import { env } from '../../config/env.js';
import { prisma } from '../../database/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { RecordType } from '../../generated/prisma/enums.js';
import { actsAs } from '../../middlewares/authorize.js';
import type { AuthContext } from '../../types/express.js';
import { recordAudit } from '../audit-logs/audit-log.service.js';
import { notify } from '../notifications/notification.service.js';
import { getPatientIdForUser } from '../patients/patient.service.js';
import { getBookableDoctor } from '../scheduling/availability.service.js';
import { ALLOWED_TYPES, inspectFile, type AllowedMime } from '../storage/file-inspection.js';
import { maxUploadBytes, storage } from '../storage/storage.js';
import type { StartUploadInput, UpdateRecordInput } from './medical-record.schema.js';

const MAX_PENDING_UPLOADS_PER_HOUR = 20;
const RESOURCE = 'medical_record';

const recordSelect = {
  id: true,
  patientId: true,
  recordType: true,
  title: true,
  documentDate: true,
  issuingFacility: true,
  mimeType: true,
  sizeBytes: true,
  originalName: true,
  status: true,
  rejectReason: true,
  version: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.MedicalRecordSelect;

const toDate = (value: string | null | undefined) =>
  value === undefined ? undefined : value === null ? null : new Date(`${value}T00:00:00.000Z`);

const activeShareWhere = (now = new Date()): Prisma.RecordShareWhereInput => ({
  revokedAt: null,
  OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
});

// ─────────────────────────── Access ───────────────────────────

type Access = 'OWNER' | 'SHARED';

/**
 * The only way records are loaded for a user. Owners get their own records;
 * an approved doctor gets a record only through an active share. Anyone else
 * gets 404, so record ids reveal nothing. Admins have no access to content.
 */
async function loadForUser(auth: AuthContext, id: string, allowShared: boolean) {
  const record = await prisma.medicalRecord.findFirst({
    where: { id, status: { not: 'DELETED' } },
    include: { patient: { select: { userId: true, user: { select: { fullName: true } } } } },
  });
  if (!record) throw AppError.notFound('Medical record');

  if (record.patient.userId === auth.userId) return { record, access: 'OWNER' as Access };

  if (allowShared && actsAs(auth, 'DOCTOR') && record.status === 'AVAILABLE') {
    const [share, doctor] = await Promise.all([
      prisma.recordShare.findFirst({ where: { recordId: id, sharedWithUserId: auth.userId, ...activeShareWhere() } }),
      prisma.doctorProfile.findUnique({ where: { userId: auth.userId }, select: { verificationStatus: true } }),
    ]);
    if (share && doctor?.verificationStatus === 'APPROVED') return { record, access: 'SHARED' as Access };
  }
  throw AppError.notFound('Medical record');
}

// ─────────────────────────── Upload ───────────────────────────

/** Step 1: create a pending record and return signed upload instructions. */
export async function startUpload(userId: string, input: StartUploadInput, ip?: string) {
  const patientId = await getPatientIdForUser(userId);
  const maxBytes = maxUploadBytes();
  if (input.sizeBytes > maxBytes) {
    throw new AppError(413, 'PAYLOAD_TOO_LARGE', `Files must be ${env.MAX_UPLOAD_MB} MB or smaller`);
  }

  const recent = await prisma.medicalRecord.count({
    where: { patientId, status: 'PENDING_UPLOAD', createdAt: { gt: new Date(Date.now() - 3_600_000) } },
  });
  if (recent >= MAX_PENDING_UPLOADS_PER_HOUR) throw AppError.tooManyRequests('Too many uploads started. Try again later');

  const id = randomUUID();
  // Opaque path: no names or document titles in storage keys.
  const key = `${env.STORAGE_FOLDER}/records/${patientId}/${id}`;
  const provider = storage();

  await prisma.medicalRecord.create({
    data: {
      id,
      patientId,
      uploadedById: userId,
      recordType: input.recordType,
      title: input.title,
      documentDate: toDate(input.documentDate) ?? null,
      issuingFacility: input.issuingFacility ?? null,
      storageProvider: provider.name,
      storagePublicId: key,
      resourceType: 'document',
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      originalName: input.fileName ?? null,
      status: 'PENDING_UPLOAD',
    },
  });
  await recordAudit({ actorId: userId, action: 'RECORD_UPLOAD_STARTED', resourceType: RESOURCE, resourceId: id, ip });

  return { recordId: id, upload: provider.createUpload(key, maxBytes) };
}

/**
 * Step 2: after the client uploaded, the backend reads the stored file itself
 * and validates the real content. The client's upload response is not trusted.
 */
export async function completeUpload(userId: string, id: string, ip?: string) {
  const patientId = await getPatientIdForUser(userId);
  const record = await prisma.medicalRecord.findFirst({ where: { id, patientId } });
  if (!record || record.status === 'DELETED') throw AppError.notFound('Medical record');
  if (record.status === 'AVAILABLE') return getRecordView(record.id); // idempotent retry
  if (record.status !== 'PENDING_UPLOAD') {
    throw AppError.conflict('This upload was already processed', 'UPLOAD_ALREADY_PROCESSED');
  }

  const provider = storage();
  const stat = await provider.stat(record.storagePublicId);
  if (!stat) throw AppError.conflict('The file has not been uploaded yet', 'UPLOAD_NOT_FOUND');

  const maxBytes = maxUploadBytes();
  const result =
    stat.sizeBytes > maxBytes
      ? ({ ok: false, reason: `The file is larger than ${env.MAX_UPLOAD_MB} MB` } as const)
      : await inspectFile(await provider.read(record.storagePublicId), maxBytes);

  if (!result.ok) {
    await provider.remove(record.storagePublicId).catch((err) => logger.error({ err }, 'Failed to delete rejected file'));
    await prisma.medicalRecord.update({
      where: { id },
      data: { status: 'QUARANTINED', rejectReason: result.reason },
    });
    await recordAudit({
      actorId: userId,
      action: 'RECORD_REJECTED',
      resourceType: RESOURCE,
      resourceId: id,
      ip,
      metadata: { reason: result.reason },
    });
    throw new AppError(422, 'FILE_REJECTED', result.reason);
  }

  const duplicate = await prisma.medicalRecord.findFirst({
    where: { patientId, checksum: result.checksum, status: 'AVAILABLE', NOT: { id } },
    select: { id: true },
  });

  await prisma.medicalRecord.update({
    where: { id },
    data: { status: 'AVAILABLE', mimeType: result.mimeType, sizeBytes: result.sizeBytes, checksum: result.checksum },
  });
  await recordAudit({
    actorId: userId,
    action: 'RECORD_UPLOADED',
    resourceType: RESOURCE,
    resourceId: id,
    ip,
    metadata: { mimeType: result.mimeType, sizeBytes: result.sizeBytes, malwareScanned: result.scanned },
  });

  return { ...(await getRecordView(id)), duplicateOf: duplicate?.id ?? null };
}

// ─────────────────────────── Read ───────────────────────────

async function getRecordView(id: string) {
  return prisma.medicalRecord.findUniqueOrThrow({ where: { id }, select: recordSelect });
}

export async function listMine(userId: string, query: Pagination & { recordType?: RecordType | undefined }) {
  const patientId = await getPatientIdForUser(userId);
  const where: Prisma.MedicalRecordWhereInput = {
    patientId,
    status: { in: ['AVAILABLE', 'QUARANTINED'] },
    ...(query.recordType ? { recordType: query.recordType } : {}),
  };
  const [items, total] = await Promise.all([
    prisma.medicalRecord.findMany({
      where,
      select: { ...recordSelect, _count: { select: { shares: { where: activeShareWhere() } } } },
      orderBy: [{ documentDate: 'desc' }, { createdAt: 'desc' }],
      ...toSkipTake(query),
    }),
    prisma.medicalRecord.count({ where }),
  ]);
  return paginated(
    items.map(({ _count, ...r }) => ({ ...r, activeShares: _count.shares })),
    total,
    query,
  );
}

export async function listSharedWithMe(auth: AuthContext, query: Pagination & { patientId?: string | undefined }) {
  const doctor = await prisma.doctorProfile.findUnique({ where: { userId: auth.userId }, select: { verificationStatus: true } });
  if (doctor?.verificationStatus !== 'APPROVED') throw AppError.forbidden('Only verified doctors can view shared records');

  const where: Prisma.MedicalRecordWhereInput = {
    status: 'AVAILABLE',
    shares: { some: { sharedWithUserId: auth.userId, ...activeShareWhere() } },
    ...(query.patientId ? { patientId: query.patientId } : {}),
  };
  const [items, total] = await Promise.all([
    prisma.medicalRecord.findMany({
      where,
      select: { ...recordSelect, patient: { select: { id: true, user: { select: { fullName: true } } } } },
      orderBy: { createdAt: 'desc' },
      ...toSkipTake(query),
    }),
    prisma.medicalRecord.count({ where }),
  ]);
  return paginated(
    items.map(({ patient, ...r }) => ({ ...r, patient: { id: patient.id, fullName: patient.user.fullName } })),
    total,
    query,
  );
}

export async function getRecord(auth: AuthContext, id: string, ip?: string) {
  const { record, access } = await loadForUser(auth, id, true);
  if (access === 'SHARED') {
    await recordAudit({ actorId: auth.userId, action: 'RECORD_VIEWED', resourceType: RESOURCE, resourceId: id, ip });
  }
  return {
    ...(await getRecordView(record.id)),
    access,
    ...(access === 'SHARED' ? { patient: { id: record.patientId, fullName: record.patient.user.fullName } } : {}),
  };
}

/** Short-lived signed URL. Every issue is audited, for owners and doctors alike. */
export async function createDownloadUrl(auth: AuthContext, id: string, ip?: string) {
  const { record } = await loadForUser(auth, id, true);
  if (record.status !== 'AVAILABLE') throw AppError.conflict('This file is not available', 'RECORD_NOT_AVAILABLE');

  const ext = ALLOWED_TYPES[record.mimeType as AllowedMime];
  if (!ext) throw AppError.conflict('This file is not available', 'RECORD_NOT_AVAILABLE');

  const ttl = env.DOWNLOAD_URL_TTL_SECONDS;
  const fileName = record.title.replace(/[^\w\- ]+/g, '').trim().slice(0, 80) || 'document';
  const url = storage().downloadUrl(record.storagePublicId, ext, ttl, fileName);

  await recordAudit({ actorId: auth.userId, action: 'RECORD_DOWNLOAD_URL_ISSUED', resourceType: RESOURCE, resourceId: id, ip });
  return { url, expiresAt: new Date(Date.now() + ttl * 1000).toISOString() };
}

// ─────────────────────────── Owner actions ───────────────────────────

export async function updateRecord(auth: AuthContext, id: string, input: UpdateRecordInput, ip?: string) {
  const { record, access } = await loadForUser(auth, id, false);
  if (access !== 'OWNER' || record.status !== 'AVAILABLE') throw AppError.notFound('Medical record');
  await prisma.medicalRecord.update({
    where: { id },
    data: {
      ...(input.recordType !== undefined ? { recordType: input.recordType } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.documentDate !== undefined ? { documentDate: toDate(input.documentDate) } : {}),
      ...(input.issuingFacility !== undefined ? { issuingFacility: input.issuingFacility } : {}),
    },
  });
  await recordAudit({
    actorId: auth.userId,
    action: 'RECORD_UPDATED',
    resourceType: RESOURCE,
    resourceId: id,
    ip,
    metadata: { fields: Object.keys(input) },
  });
  return getRecordView(id);
}

/** Removes the file from storage and revokes every share. Metadata stays for the audit trail. */
export async function deleteRecord(auth: AuthContext, id: string, ip?: string) {
  const { record } = await loadForUser(auth, id, false);
  await prisma.$transaction(async (tx) => {
    await tx.medicalRecord.update({ where: { id }, data: { status: 'DELETED', deletedAt: new Date() } });
    await tx.recordShare.updateMany({ where: { recordId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    await recordAudit({ actorId: auth.userId, action: 'RECORD_DELETED', resourceType: RESOURCE, resourceId: id, ip }, tx);
  });
  await storage()
    .remove(record.storagePublicId)
    .catch((err) => logger.error({ err, recordId: id }, 'Failed to delete file from storage; needs cleanup'));
}

export async function share(auth: AuthContext, id: string, doctorId: string, expiresInDays: number, ip?: string) {
  const { record } = await loadForUser(auth, id, false);
  if (record.status !== 'AVAILABLE') throw AppError.conflict('Only available records can be shared', 'RECORD_NOT_AVAILABLE');

  const doctor = await getBookableDoctor(doctorId);
  if (doctor.userId === auth.userId) throw AppError.badRequest('You cannot share a record with yourself');

  const expiresAt = new Date(Date.now() + expiresInDays * 86_400_000);
  const result = await prisma.$transaction(async (tx) => {
    const existing = await tx.recordShare.findFirst({
      where: { recordId: id, sharedWithUserId: doctor.userId, ...activeShareWhere() },
    });
    const s = existing
      ? await tx.recordShare.update({ where: { id: existing.id }, data: { expiresAt } })
      : await tx.recordShare.create({ data: { recordId: id, sharedWithUserId: doctor.userId, permission: 'VIEW', expiresAt } });
    await recordAudit(
      { actorId: auth.userId, action: 'RECORD_SHARED', resourceType: RESOURCE, resourceId: id, ip, metadata: { doctorId, expiresAt: expiresAt.toISOString() } },
      tx,
    );
    if (!existing) {
      await notify(tx, doctor.userId, 'RECORD_SHARED', 'Document shared with you', 'A patient shared a document with you. Open the app to view it.', {
        recordId: id,
      });
    }
    return s;
  });
  return { shareId: result.id, doctorId, expiresAt: result.expiresAt };
}

export async function listShares(auth: AuthContext, id: string) {
  await loadForUser(auth, id, false);
  const shares = await prisma.recordShare.findMany({
    where: { recordId: id },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      permission: true,
      createdAt: true,
      expiresAt: true,
      revokedAt: true,
      sharedWith: { select: { fullName: true, doctorProfile: { select: { id: true } } } },
    },
  });
  const now = new Date();
  return shares.map((s) => ({
    id: s.id,
    doctor: { id: s.sharedWith.doctorProfile?.id ?? null, fullName: s.sharedWith.fullName },
    permission: s.permission,
    createdAt: s.createdAt,
    expiresAt: s.expiresAt,
    revokedAt: s.revokedAt,
    active: !s.revokedAt && (!s.expiresAt || s.expiresAt > now),
  }));
}

export async function revokeShare(auth: AuthContext, id: string, shareId: string, ip?: string) {
  await loadForUser(auth, id, false);
  const { count } = await prisma.recordShare.updateMany({
    where: { id: shareId, recordId: id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (count === 0) throw AppError.notFound('Share');
  await recordAudit({ actorId: auth.userId, action: 'RECORD_SHARE_REVOKED', resourceType: RESOURCE, resourceId: id, ip, metadata: { shareId } });
}

/** Who looked at or changed this record, for the patient's own review. */
export async function accessLog(auth: AuthContext, id: string, pagination: Pagination) {
  await loadForUser(auth, id, false);
  const where: Prisma.AuditLogWhereInput = { resourceType: RESOURCE, resourceId: id };
  const [rows, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      select: { id: true, action: true, createdAt: true, actorId: true, actor: { select: { fullName: true } } },
      ...toSkipTake(pagination),
    }),
    prisma.auditLog.count({ where }),
  ]);
  return paginated(
    rows.map((r) => ({
      id: r.id,
      action: r.action,
      at: r.createdAt,
      actor: r.actorId === auth.userId ? { you: true } : { you: false, fullName: r.actor?.fullName ?? 'System' },
    })),
    total,
    pagination,
  );
}

// ─────────────────────────── Cleanup ───────────────────────────

/** Upload links expire after an hour, so a record still pending after this was abandoned. */
const ABANDONED_UPLOAD_MS = 24 * 60 * 60 * 1000;

/**
 * Removes uploads that were started but never completed: the record is marked
 * DELETED and any file the client did upload is deleted from storage, so
 * unchecked files do not pile up. Safe on several instances: each record is
 * claimed with a conditional update before its file is touched.
 */
export async function cleanupAbandonedUploads(now = new Date(), batchSize = 100) {
  const stale = await prisma.medicalRecord.findMany({
    where: { status: 'PENDING_UPLOAD', createdAt: { lt: new Date(now.getTime() - ABANDONED_UPLOAD_MS) } },
    select: { id: true, storagePublicId: true },
    orderBy: { createdAt: 'asc' },
    take: batchSize,
  });

  let removed = 0;
  for (const record of stale) {
    const { count } = await prisma.medicalRecord.updateMany({
      where: { id: record.id, status: 'PENDING_UPLOAD' },
      data: { status: 'DELETED', deletedAt: now, rejectReason: 'Upload was not completed' },
    });
    if (count === 0) continue; // completed or claimed by another instance meanwhile
    removed++;
    await storage()
      .remove(record.storagePublicId)
      .catch((err) => logger.error({ err, recordId: record.id }, 'Failed to delete abandoned upload from storage; needs cleanup'));
    await recordAudit({ actorId: null, action: 'RECORD_UPLOAD_ABANDONED', resourceType: RESOURCE, resourceId: record.id });
  }
  return removed;
}
