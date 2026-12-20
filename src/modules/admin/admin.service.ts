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

// ───────────────────────────── User detail and roles ─────────────────────────────

/** Account facts for support and admin work. No health data. */
export async function getUserDetail(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      fullName: true,
      email: true,
      phone: true,
      status: true,
      emailVerifiedAt: true,
      phoneVerifiedAt: true,
      failedLoginAttempts: true,
      lockedUntil: true,
      lastLoginAt: true,
      mfaEnabledAt: true,
      createdAt: true,
      roles: { select: { role: true, createdAt: true } },
      doctorProfile: { select: { id: true, verificationStatus: true, registrationNumber: true } },
      patientProfile: { select: { id: true } },
    },
  });
  if (!user) throw AppError.notFound('User');
  const now = new Date();
  const [activeSessions, activeDevices, openTickets, recentAdminActions] = await Promise.all([
    prisma.refreshSession.count({ where: { userId, revokedAt: null, expiresAt: { gt: now } } }),
    prisma.deviceToken.count({ where: { userId, revokedAt: null } }),
    prisma.supportTicket.count({ where: { userId, status: { in: ['OPEN', 'IN_PROGRESS'] } } }),
    prisma.auditLog.findMany({
      where: { resourceType: 'user', resourceId: userId, action: { startsWith: 'ADMIN_' } },
      select: { action: true, reason: true, metadata: true, createdAt: true, actorId: true },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
  ]);
  return { ...user, activeSessions, activeDevices, openTickets, recentAdminActions };
}

const MANAGED_ROLES = ['ADMIN', 'SUPPORT'] as const;
type ManagedRole = (typeof MANAGED_ROLES)[number];

/**
 * Grant or remove staff roles. Patient and doctor roles come from sign-up and
 * verification, not from here. The user is signed out everywhere so the new
 * roles take effect on their next sign-in.
 */
export async function setStaffRoles(
  adminId: string,
  userId: string,
  input: { add: ManagedRole[]; remove: ManagedRole[]; reason: string },
  ip?: string,
) {
  if (adminId === userId) throw AppError.badRequest('You cannot change your own roles');
  if (input.add.some((r) => input.remove.includes(r))) throw AppError.badRequest('A role cannot be added and removed at once');

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { status: true, roles: { select: { role: true } } } });
  if (!user) throw AppError.notFound('User');
  if (input.add.length && user.status !== 'ACTIVE') throw AppError.conflict('Only active users can be given staff roles', 'USER_NOT_ACTIVE');

  await prisma.$transaction(async (tx) => {
    if (input.remove.includes('ADMIN')) {
      const admins = await tx.userRole.count({ where: { role: 'ADMIN', user: { status: 'ACTIVE' } } });
      const isAdmin = user.roles.some((r) => r.role === 'ADMIN');
      if (isAdmin && admins <= 1) throw AppError.conflict('The last admin cannot be removed', 'LAST_ADMIN');
    }
    if (input.add.length) {
      await tx.userRole.createMany({ data: input.add.map((role) => ({ userId, role })), skipDuplicates: true });
    }
    if (input.remove.length) {
      await tx.userRole.deleteMany({ where: { userId, role: { in: input.remove } } });
    }
    await tx.refreshSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    await recordAudit(
      {
        actorId: adminId,
        action: 'ADMIN_USER_ROLES_CHANGED',
        resourceType: 'user',
        resourceId: userId,
        reason: input.reason,
        ip,
        metadata: { add: input.add, remove: input.remove },
      },
      tx,
    );
  });

  const roles = await prisma.userRole.findMany({ where: { userId }, select: { role: true } });
  return { userId, roles: roles.map((r) => r.role) };
}

// ───────────────────────────── Appointment monitoring ─────────────────────────────

/** Operational view. The visit reason, notes and cancellation text are clinical and are left out. */
const adminAppointmentSelect = {
  id: true,
  type: true,
  status: true,
  startsAt: true,
  endsAt: true,
  timezone: true,
  feeAmount: true,
  currency: true,
  rescheduleCount: true,
  createdAt: true,
  confirmedAt: true,
  checkedInAt: true,
  completedAt: true,
  cancelledAt: true,
  cancelledById: true,
  doctor: { select: { id: true, user: { select: { id: true, fullName: true } } } },
  patient: { select: { id: true, user: { select: { id: true, fullName: true } } } },
  clinic: { select: { id: true, name: true, city: true } },
} as const;

export async function listAppointments(
  filters: {
    status?: 'REQUESTED' | 'CONFIRMED' | 'CHECKED_IN' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW' | undefined;
    from?: string | undefined;
    to?: string | undefined;
    doctorId?: string | undefined;
    patientId?: string | undefined;
    clinicId?: string | undefined;
  },
  pagination: Pagination,
) {
  const where: Prisma.AppointmentWhereInput = {
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.doctorId ? { doctorId: filters.doctorId } : {}),
    ...(filters.patientId ? { patientId: filters.patientId } : {}),
    ...(filters.clinicId ? { clinicId: filters.clinicId } : {}),
    ...(filters.from || filters.to
      ? { startsAt: { ...(filters.from ? { gte: new Date(filters.from) } : {}), ...(filters.to ? { lte: new Date(filters.to) } : {}) } }
      : {}),
  };
  const [items, total] = await Promise.all([
    prisma.appointment.findMany({ where, select: adminAppointmentSelect, orderBy: { startsAt: 'desc' }, ...toSkipTake(pagination) }),
    prisma.appointment.count({ where }),
  ]);
  return paginated(items, total, pagination);
}

export async function getAppointment(id: string) {
  const appt = await prisma.appointment.findUnique({
    where: { id },
    select: { ...adminAppointmentSelect, supportTickets: { select: { id: true, subject: true, status: true, createdAt: true } } },
  });
  if (!appt) throw AppError.notFound('Appointment');
  return appt;
}
