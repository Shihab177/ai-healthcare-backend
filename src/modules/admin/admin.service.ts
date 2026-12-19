import { AppError } from '../../common/errors/app-error.js';
import { paginated, toSkipTake, type Pagination } from '../../common/validation/common.schema.js';
import { prisma } from '../../database/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { RoleName, UserStatus } from '../../generated/prisma/enums.js';
import { recordAudit } from '../audit-logs/audit-log.service.js';

export async function overview() {
  const [patients, doctors, pendingDoctors, activeUsers, appointments] = await Promise.all([
    prisma.userRole.count({ where: { role: 'PATIENT' } }),
    prisma.userRole.count({ where: { role: 'DOCTOR' } }),
    prisma.doctorProfile.count({ where: { verificationStatus: 'PENDING' } }),
    prisma.user.count({ where: { status: 'ACTIVE' } }),
    prisma.appointment.count(),
  ]);
  return { patients, doctors, pendingDoctors, activeUsers, appointments };
}

export async function listUsers(
  filters: { status?: UserStatus | undefined; role?: RoleName | undefined; q?: string | undefined },
  pagination: Pagination,
) {
  const where: Prisma.UserWhereInput = {
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.role ? { roles: { some: { role: filters.role } } } : {}),
    ...(filters.q
      ? { OR: [{ fullName: { contains: filters.q } }, { email: { contains: filters.q } }, { phone: { contains: filters.q } }] }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.user.findMany({
      where,
      select: {
        id: true,
        fullName: true,
        email: true,
        phone: true,
        status: true,
        lastLoginAt: true,
        createdAt: true,
        roles: { select: { role: true } },
      },
      orderBy: { createdAt: 'desc' },
      ...toSkipTake(pagination),
    }),
    prisma.user.count({ where }),
  ]);
  return paginated(
    rows.map((u) => ({ ...u, roles: u.roles.map((r) => r.role) })),
    total,
    pagination,
  );
}

export async function setUserStatus(
  adminId: string,
  userId: string,
  status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED',
  reason: string,
  ip?: string,
) {
  if (adminId === userId) throw AppError.badRequest('You cannot change your own status');

  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { status } });
    if (status !== 'ACTIVE') {
      await tx.refreshSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    }
    await recordAudit(
      { actorId: adminId, action: 'ADMIN_USER_STATUS_CHANGED', resourceType: 'user', resourceId: userId, reason, ip, metadata: { status } },
      tx,
    );
  });
}

export async function listPendingDoctors(pagination: Pagination) {
  const where: Prisma.DoctorProfileWhereInput = { verificationStatus: 'PENDING' };
  const [rows, total] = await Promise.all([
    prisma.doctorProfile.findMany({
      where,
      select: {
        id: true,
        registrationNumber: true,
        experienceYears: true,
        updatedAt: true,
        user: { select: { id: true, fullName: true, email: true, phone: true } },
        specialties: { select: { specialty: { select: { id: true, name: true } } } },
        verifications: {
          where: { status: 'PENDING' },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { id: true, credentialType: true, credentialRef: true, createdAt: true },
        },
      },
      orderBy: { updatedAt: 'asc' },
      ...toSkipTake(pagination),
    }),
    prisma.doctorProfile.count({ where }),
  ]);
  return paginated(rows, total, pagination);
}

export async function reviewDoctor(
  adminId: string,
  doctorId: string,
  decision: 'APPROVE' | 'REJECT',
  notes: string | undefined,
  ip?: string,
) {
  const profile = await prisma.doctorProfile.findUnique({ where: { id: doctorId }, select: { verificationStatus: true } });
  if (!profile) throw AppError.notFound('Doctor');
  if (profile.verificationStatus !== 'PENDING') {
    throw AppError.conflict('This doctor has no pending application', 'NOT_PENDING');
  }

  const status = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';

  await prisma.$transaction(async (tx) => {
    await tx.doctorProfile.update({ where: { id: doctorId }, data: { verificationStatus: status } });
    await tx.doctorVerification.updateMany({
      where: { doctorId, status: 'PENDING' },
      data: { status, reviewerId: adminId, reviewNotes: notes ?? null, reviewedAt: new Date() },
    });
    await recordAudit(
      {
        actorId: adminId,
        action: decision === 'APPROVE' ? 'ADMIN_DOCTOR_APPROVED' : 'ADMIN_DOCTOR_REJECTED',
        resourceType: 'doctor_profile',
        resourceId: doctorId,
        ip,
        ...(notes ? { reason: notes.slice(0, 500) } : {}),
      },
      tx,
    );
  });

  return { doctorId, verificationStatus: status };
}
