import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import { AppError } from '../../common/errors/app-error.js';
import { paginated, toSkipTake, type Pagination } from '../../common/validation/common.schema.js';
import { prisma } from '../../database/prisma.js';
import type { DeletionRequestStatus } from '../../generated/prisma/enums.js';
import { recordAudit } from '../audit-logs/audit-log.service.js';
import { notify } from '../notifications/notification.service.js';

const EXPORT_COOLDOWN_MS = 10 * 60 * 1000;

// ---- Data export -------------------------------------------------------------

/**
 * Everything the account holder can see about themselves, in one JSON file.
 * Left out on purpose: password and MFA secrets, refresh/device tokens,
 * storage identifiers, doctors' private consultation notes, internal support
 * notes and push delivery internals.
 */
export async function exportMyData(userId: string, ip?: string) {
  const recent = await prisma.auditLog.findFirst({
    where: { actorId: userId, action: 'DATA_EXPORTED', createdAt: { gt: new Date(Date.now() - EXPORT_COOLDOWN_MS) } },
    select: { createdAt: true },
  });
  if (recent) {
    throw new AppError(429, 'EXPORT_RATE_LIMITED', 'You can download your data once every 10 minutes');
  }

  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      phone: true,
      fullName: true,
      status: true,
      emailVerifiedAt: true,
      phoneVerifiedAt: true,
      lastLoginAt: true,
      mfaEnabledAt: true,
      createdAt: true,
      roles: { select: { role: true } },
      notificationPrefs: { select: { appointmentReminders: true, medicationReminders: true, careUpdates: true, updatedAt: true } },
      deviceTokens: { select: { platform: true, createdAt: true, lastSeenAt: true, revokedAt: true } },
      sessions: { select: { deviceInfo: true, createdAt: true, lastUsedAt: true, expiresAt: true, revokedAt: true }, orderBy: { createdAt: 'desc' } },
      notifications: { select: { type: true, title: true, bodyTemplate: true, data: true, readAt: true, createdAt: true }, orderBy: { createdAt: 'desc' } },
      supportTickets: {
        select: {
          id: true,
          category: true,
          subject: true,
          body: true,
          status: true,
          priority: true,
          createdAt: true,
          resolvedAt: true,
          closedAt: true,
          messages: { where: { internal: false }, select: { fromStaff: true, body: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
        },
      },
      deletionRequests: { select: { status: true, reason: true, requestedAt: true, processedAt: true } },
      doctorProfile: {
        select: {
          registrationNumber: true,
          bio: true,
          experienceYears: true,
          consultationFee: true,
          currency: true,
          languages: true,
          verificationStatus: true,
          createdAt: true,
          specialties: { select: { specialty: { select: { name: true } } } },
        },
      },
      patientProfile: {
        select: {
          dateOfBirth: true,
          sex: true,
          preferredLanguage: true,
          addressLine: true,
          city: true,
          country: true,
          emergencyContactName: true,
          emergencyContactPhone: true,
          bloodGroup: true,
          bloodGroupVerified: true,
          createdAt: true,
          conditions: { select: { conditionName: true, status: true, source: true, recordedAt: true } },
          allergies: { select: { allergen: true, reaction: true, severity: true, source: true, recordedAt: true } },
          medications: { select: { medicationName: true, strength: true, instructions: true, startDate: true, endDate: true, status: true, source: true } },
          consents: { select: { purpose: true, grantedTo: true, status: true, version: true, grantedAt: true, revokedAt: true } },
          appointments: {
            select: {
              id: true,
              type: true,
              status: true,
              startsAt: true,
              endsAt: true,
              timezone: true,
              feeAmount: true,
              currency: true,
              reason: true,
              cancellationReason: true,
              createdAt: true,
              doctor: { select: { user: { select: { fullName: true } } } },
            },
            orderBy: { startsAt: 'desc' },
          },
          prescriptions: {
            where: { status: { not: 'DRAFT' } },
            select: {
              id: true,
              status: true,
              diagnosis: true,
              notes: true,
              issuedAt: true,
              cancelledAt: true,
              doctor: { select: { user: { select: { fullName: true } } } },
              items: { select: { medicineName: true, strength: true, dosage: true, route: true, frequency: true, duration: true, instructions: true } },
            },
            orderBy: { issuedAt: 'desc' },
          },
          medicalRecords: {
            where: { deletedAt: null },
            select: { id: true, recordType: true, title: true, documentDate: true, issuingFacility: true, mimeType: true, sizeBytes: true, originalName: true, status: true, createdAt: true },
          },
          healthMetrics: {
            select: { metricType: true, value: true, value2: true, unit: true, measuredAt: true, source: true, context: true, notes: true },
            orderBy: { measuredAt: 'desc' },
          },
          medicationReminders: {
            select: {
              label: true,
              reminderTime: true,
              timezone: true,
              enabled: true,
              startDate: true,
              endDate: true,
              createdAt: true,
              logs: { select: { scheduledAt: true, status: true, recordedAt: true }, orderBy: { scheduledAt: 'desc' } },
            },
          },
          aiConversations: {
            select: {
              title: true,
              status: true,
              createdAt: true,
              messages: { select: { role: true, content: true, kind: true, citations: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
            },
          },
        },
      },
    },
  });

  await recordAudit({ actorId: userId, action: 'DATA_EXPORTED', resourceType: 'user', resourceId: userId, ip });

  const { roles, ...account } = user;
  return {
    exportVersion: 1,
    generatedAt: new Date().toISOString(),
    note: 'Medical record files are listed here; download each one from the app. Doctors’ private consultation notes are not included.',
    account: { ...account, roles: roles.map((r) => r.role) },
  };
}

// ---- Deletion requests (account holder) ---------------------------------------

const requestSelect = { id: true, status: true, reason: true, requestedAt: true, processedAt: true } as const;

export async function requestDeletion(userId: string, password: string, reason: string | undefined, ip?: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { passwordHash: true } });
  if (!(await argon2.verify(user.passwordHash, password))) throw AppError.badRequest('Password is incorrect');

  const open = await prisma.accountDeletionRequest.findFirst({ where: { userId, status: 'PENDING' }, select: { id: true } });
  if (open) throw AppError.conflict('A deletion request is already pending', 'DELETION_ALREADY_REQUESTED');

  return prisma.$transaction(async (tx) => {
    const request = await tx.accountDeletionRequest.create({ data: { userId, reason: reason ?? null }, select: requestSelect });
    await recordAudit({ actorId: userId, action: 'ACCOUNT_DELETION_REQUESTED', resourceType: 'account_deletion_request', resourceId: request.id, ip }, tx);
    await notify(tx, userId, 'SECURITY_DELETION_REQUESTED', 'Account deletion requested', "We received a request to delete your account. If this wasn't you, cancel it in the app and change your password.");
    return request;
  });
}

export async function getMyDeletionRequest(userId: string) {
  return prisma.accountDeletionRequest.findFirst({ where: { userId }, orderBy: { requestedAt: 'desc' }, select: requestSelect });
}

export async function cancelMyDeletionRequest(userId: string, ip?: string) {
  const open = await prisma.accountDeletionRequest.findFirst({ where: { userId, status: 'PENDING' }, select: { id: true } });
  if (!open) throw AppError.notFound('Pending deletion request');
  const { count } = await prisma.accountDeletionRequest.updateMany({
    where: { id: open.id, status: 'PENDING' },
    data: { status: 'CANCELLED', processedAt: new Date() },
  });
  if (!count) throw AppError.conflict('This request has already been processed', 'DELETION_ALREADY_PROCESSED');
  await recordAudit({ actorId: userId, action: 'ACCOUNT_DELETION_CANCELLED', resourceType: 'account_deletion_request', resourceId: open.id, ip });
  return { id: open.id, status: 'CANCELLED' as const };
}

// ---- Deletion requests (admin) -------------------------------------------------

export async function listDeletionRequests(status: DeletionRequestStatus | undefined, pagination: Pagination) {
  const where = status ? { status } : {};
  const [items, total] = await Promise.all([
    prisma.accountDeletionRequest.findMany({
      where,
      select: {
        ...requestSelect,
        notes: true,
        processedById: true,
        user: { select: { id: true, fullName: true, status: true, roles: { select: { role: true } } } },
      },
      orderBy: { requestedAt: 'asc' },
      ...toSkipTake(pagination),
    }),
    prisma.accountDeletionRequest.count({ where }),
  ]);
  return paginated(items, total, pagination);
}

async function loadPending(id: string) {
  const request = await prisma.accountDeletionRequest.findUnique({
    where: { id },
    select: { id: true, status: true, userId: true, user: { select: { email: true, phone: true, roles: { select: { role: true } }, patientProfile: { select: { id: true } } } } },
  });
  if (!request) throw AppError.notFound('Deletion request');
  if (request.status !== 'PENDING') throw AppError.conflict('This request has already been processed', 'DELETION_ALREADY_PROCESSED');
  return request;
}

export async function rejectDeletion(adminId: string, id: string, notes: string, ip?: string) {
  const request = await loadPending(id);
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.accountDeletionRequest.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: 'REJECTED', processedById: adminId, processedAt: new Date(), notes },
    });
    if (!count) throw AppError.conflict('This request has already been processed', 'DELETION_ALREADY_PROCESSED');
    await recordAudit({ actorId: adminId, action: 'ACCOUNT_DELETION_REJECTED', resourceType: 'account_deletion_request', resourceId: id, reason: notes, ip }, tx);
    await notify(tx, request.userId, 'ACCOUNT_DELETION_REJECTED', 'Account deletion update', 'Your account deletion request needs attention. Please open the app or contact support.');
  });
  return { id, status: 'REJECTED' as const };
}

/**
 * Removes the person's identity and the data they gave us for convenience.
 * Clinical records (appointments, prescriptions, uploaded records,
 * clinician-entered data) stay, linked to an anonymous account, until the
 * legal retention period decides otherwise.
 */
export async function completeDeletion(adminId: string, id: string, notes: string, ip?: string) {
  const request = await loadPending(id);
  const { userId, user } = request;
  if (userId === adminId) throw AppError.badRequest('You cannot process your own deletion request');

  const roles = user.roles.map((r) => r.role);
  if (roles.includes('DOCTOR')) {
    throw AppError.conflict('Doctor accounts are closed by hand: their clinical records must stay attributable', 'DOCTOR_ACCOUNT');
  }
  if (roles.includes('ADMIN') || roles.includes('SUPPORT')) {
    throw AppError.conflict('Remove staff roles before deleting this account', 'STAFF_ACCOUNT');
  }

  const patientId = user.patientProfile?.id;
  const now = new Date();
  if (patientId) {
    const upcoming = await prisma.appointment.count({
      where: { patientId, status: { in: ['REQUESTED', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS'] }, endsAt: { gt: now } },
    });
    if (upcoming) throw AppError.conflict('Cancel this person’s upcoming appointments first', 'ACTIVE_APPOINTMENTS');
  }

  // Unusable password: a valid hash of random bytes, so sign-in fails normally.
  const passwordHash = await argon2.hash(randomBytes(32).toString('base64url'), { type: argon2.argon2id });
  const destinations = [user.email, user.phone].filter((d): d is string => !!d);

  const counts = await prisma.$transaction(async (tx) => {
    const { count: claimed } = await tx.accountDeletionRequest.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: 'COMPLETED', processedById: adminId, processedAt: now, notes },
    });
    if (!claimed) throw AppError.conflict('This request has already been processed', 'DELETION_ALREADY_PROCESSED');

    await tx.user.update({
      where: { id: userId },
      data: {
        fullName: 'Deleted user',
        email: null,
        phone: null,
        emailVerifiedAt: null,
        phoneVerifiedAt: null,
        passwordHash,
        status: 'DEACTIVATED',
        failedLoginAttempts: 0,
        lockedUntil: null,
        mfaSecretEnc: null,
        mfaPendingSecretEnc: null,
        mfaEnabledAt: null,
        mfaLastUsedStep: null,
      },
    });
    const sessions = await tx.refreshSession.deleteMany({ where: { userId } });
    await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
    await tx.deviceToken.deleteMany({ where: { userId } });
    const notifications = await tx.notification.deleteMany({ where: { userId } });
    await tx.notificationPreference.deleteMany({ where: { userId } });
    if (destinations.length) await tx.otpVerification.deleteMany({ where: { destination: { in: destinations } } });
    const tickets = await tx.supportTicket.deleteMany({ where: { userId } });
    await tx.aiFeedback.deleteMany({ where: { userId } });
    await tx.aiAuditEvent.updateMany({ where: { userId }, data: { userId: null } });

    let patient = {};
    if (patientId) {
      const conversations = await tx.aiConversation.deleteMany({ where: { patientId } });
      const reminders = await tx.medicationReminder.deleteMany({ where: { patientId } });
      const metrics = await tx.healthMetric.deleteMany({ where: { patientId, source: 'PATIENT_REPORTED' } });
      await tx.patientCondition.deleteMany({ where: { patientId, source: 'PATIENT_REPORTED' } });
      await tx.patientAllergy.deleteMany({ where: { patientId, source: 'PATIENT_REPORTED' } });
      await tx.patientMedication.deleteMany({ where: { patientId, source: 'PATIENT_REPORTED' } });
      await tx.patientConsent.updateMany({ where: { patientId, status: 'GRANTED' }, data: { status: 'REVOKED', revokedAt: now } });
      await tx.recordShare.updateMany({ where: { record: { patientId }, revokedAt: null }, data: { revokedAt: now } });
      await tx.patientProfile.update({
        where: { id: patientId },
        data: { addressLine: null, city: null, emergencyContactName: null, emergencyContactPhone: null },
      });
      patient = { aiConversations: conversations.count, reminders: reminders.count, patientReportedMetrics: metrics.count };
    }

    const counts = { sessions: sessions.count, notifications: notifications.count, supportTickets: tickets.count, ...patient };
    await recordAudit(
      { actorId: adminId, action: 'ACCOUNT_DELETION_COMPLETED', resourceType: 'user', resourceId: userId, reason: notes, ip, metadata: { requestId: id, removed: counts } },
      tx,
    );
    return counts;
  });

  return { id, status: 'COMPLETED' as const, removed: counts };
}
