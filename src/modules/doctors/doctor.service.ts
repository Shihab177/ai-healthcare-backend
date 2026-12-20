import type { z } from 'zod';
import { AppError } from '../../common/errors/app-error.js';
import { paginated, toSkipTake } from '../../common/validation/common.schema.js';
import { prisma, type Tx } from '../../database/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { recordAudit } from '../audit-logs/audit-log.service.js';
import type { ApplyInput, UpdateDoctorInput, listDoctorsQuery } from './doctor.schema.js';

/** Fields that are safe to show to any user. No email or phone. */
const publicDoctorSelect = {
  id: true,
  bio: true,
  experienceYears: true,
  consultationFee: true,
  currency: true,
  languages: true,
  verificationStatus: true,
  user: { select: { fullName: true } },
  specialties: { select: { specialty: { select: { id: true, name: true, nameBn: true } } } },
  // Inactive clinics are hidden from patients.
  clinics: {
    where: { clinic: { status: 'ACTIVE' } },
    select: { role: true, clinic: { select: { id: true, name: true, city: true } } },
  },
} satisfies Prisma.DoctorProfileSelect;

type PublicDoctorRow = Prisma.DoctorProfileGetPayload<{ select: typeof publicDoctorSelect }>;

function toPublicDoctor(row: PublicDoctorRow) {
  return {
    id: row.id,
    fullName: row.user.fullName,
    bio: row.bio,
    experienceYears: row.experienceYears,
    consultationFee: row.consultationFee?.toString() ?? null,
    currency: row.currency,
    languages: row.languages ? row.languages.split(',') : [],
    verified: row.verificationStatus === 'APPROVED',
    specialties: row.specialties.map((s) => s.specialty),
    clinics: row.clinics.map((c) => ({ ...c.clinic, role: c.role })),
  };
}

const listableWhere: Prisma.DoctorProfileWhereInput = {
  verificationStatus: 'APPROVED',
  user: { status: 'ACTIVE' },
};

export async function listDoctors(query: z.infer<typeof listDoctorsQuery>) {
  const where: Prisma.DoctorProfileWhereInput = {
    ...listableWhere,
    ...(query.q
      ? {
          OR: [
            { user: { fullName: { contains: query.q } } },
            { specialties: { some: { specialty: { name: { contains: query.q } } } } },
            { clinics: { some: { clinic: { status: 'ACTIVE', name: { contains: query.q } } } } },
          ],
        }
      : {}),
    ...(query.specialtyId ? { specialties: { some: { specialtyId: query.specialtyId } } } : {}),
    ...(query.maxFee !== undefined ? { consultationFee: { lte: query.maxFee } } : {}),
    ...(query.language ? { languages: { contains: query.language } } : {}),
    ...(query.clinicId || query.city
      ? {
          clinics: {
            some: {
              clinic: {
                status: 'ACTIVE',
                ...(query.clinicId ? { id: query.clinicId } : {}),
                ...(query.city ? { city: { contains: query.city } } : {}),
              },
            },
          },
        }
      : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.doctorProfile.findMany({
      where,
      select: publicDoctorSelect,
      orderBy: [{ experienceYears: 'desc' }, { id: 'asc' }],
      ...toSkipTake(query),
    }),
    prisma.doctorProfile.count({ where }),
  ]);

  return paginated(rows.map(toPublicDoctor), total, query);
}

export async function getDoctor(id: string) {
  const row = await prisma.doctorProfile.findFirst({ where: { id, ...listableWhere }, select: publicDoctorSelect });
  if (!row) throw AppError.notFound('Doctor');
  return toPublicDoctor(row);
}

export async function getOwnDoctorProfile(userId: string) {
  const profile = await prisma.doctorProfile.findUnique({ where: { userId } });
  if (!profile) throw AppError.forbidden('A doctor profile is required', 'NOT_A_DOCTOR');
  return profile;
}

export async function getMyDoctorProfile(userId: string) {
  const profile = await getOwnDoctorProfile(userId);
  const [row, latestVerification] = await Promise.all([
    prisma.doctorProfile.findUniqueOrThrow({ where: { id: profile.id }, select: publicDoctorSelect }),
    prisma.doctorVerification.findFirst({
      where: { doctorId: profile.id },
      orderBy: { createdAt: 'desc' },
      select: { status: true, reviewNotes: true, reviewedAt: true, createdAt: true },
    }),
  ]);
  return {
    ...toPublicDoctor(row),
    registrationNumber: profile.registrationNumber,
    verificationStatus: profile.verificationStatus,
    autoConfirmBookings: profile.autoConfirmBookings,
    latestVerification,
  };
}

async function assertSpecialtiesExist(ids: string[]) {
  const unique = [...new Set(ids)];
  const count = await prisma.specialty.count({ where: { id: { in: unique } } });
  if (count !== unique.length) {
    throw AppError.badRequest('One or more specialties do not exist', [{ path: 'specialtyIds', message: 'Unknown specialty' }]);
  }
  return unique;
}

async function replaceSpecialties(tx: Tx, doctorId: string, specialtyIds: string[]) {
  await tx.doctorSpecialty.deleteMany({ where: { doctorId } });
  await tx.doctorSpecialty.createMany({ data: specialtyIds.map((specialtyId) => ({ doctorId, specialtyId })) });
}

export async function applyForVerification(userId: string, input: ApplyInput, ip?: string) {
  const profile = await getOwnDoctorProfile(userId);
  if (profile.verificationStatus === 'PENDING') {
    throw AppError.conflict('Your application is already under review', 'APPLICATION_PENDING');
  }
  if (profile.verificationStatus === 'APPROVED') {
    throw AppError.conflict('Your account is already verified', 'ALREADY_VERIFIED');
  }
  const specialtyIds = await assertSpecialtiesExist(input.specialtyIds);

  await prisma.$transaction(async (tx) => {
    await tx.doctorProfile.update({
      where: { id: profile.id },
      data: {
        registrationNumber: input.registrationNumber,
        bio: input.bio,
        experienceYears: input.experienceYears,
        consultationFee: input.consultationFee,
        languages: input.languages.join(','),
        verificationStatus: 'PENDING',
      },
    });
    await replaceSpecialties(tx, profile.id, specialtyIds);
    const verification = await tx.doctorVerification.create({
      data: {
        doctorId: profile.id,
        credentialType: input.credentialType,
        credentialRef: input.credentialRef ?? null,
      },
    });
    await recordAudit(
      { actorId: userId, action: 'DOCTOR_APPLIED', resourceType: 'doctor_verification', resourceId: verification.id, ip },
      tx,
    );
  });

  return getMyDoctorProfile(userId);
}

export async function updateMyDoctorProfile(userId: string, input: UpdateDoctorInput, ip?: string) {
  const profile = await getOwnDoctorProfile(userId);
  const specialtyIds = input.specialtyIds ? await assertSpecialtiesExist(input.specialtyIds) : undefined;

  await prisma.$transaction(async (tx) => {
    await tx.doctorProfile.update({
      where: { id: profile.id },
      data: {
        ...(input.bio !== undefined ? { bio: input.bio } : {}),
        ...(input.experienceYears !== undefined ? { experienceYears: input.experienceYears } : {}),
        ...(input.consultationFee !== undefined ? { consultationFee: input.consultationFee } : {}),
        ...(input.languages !== undefined ? { languages: input.languages.join(',') } : {}),
        ...(input.autoConfirmBookings !== undefined ? { autoConfirmBookings: input.autoConfirmBookings } : {}),
      },
    });
    if (specialtyIds) await replaceSpecialties(tx, profile.id, specialtyIds);
    await recordAudit(
      {
        actorId: userId,
        action: 'DOCTOR_PROFILE_UPDATED',
        resourceType: 'doctor_profile',
        resourceId: profile.id,
        ip,
        metadata: { fields: Object.keys(input) },
      },
      tx,
    );
  });

  return getMyDoctorProfile(userId);
}
