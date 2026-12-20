import { AppError } from '../../common/errors/app-error.js';
import { paginated, toSkipTake } from '../../common/validation/common.schema.js';
import { prisma } from '../../database/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { recordAudit } from '../audit-logs/audit-log.service.js';
import type { AdminListClinicsQuery, CreateClinicInput, ListClinicsQuery, UpdateClinicInput } from './clinic.schema.js';

const RESOURCE = 'clinic';

const clinicSelect = { id: true, name: true, address: true, city: true, phone: true, status: true, createdAt: true } as const;

/** Doctors patients can see: verified and with an active account. */
const listableDoctor: Prisma.DoctorProfileWhereInput = { verificationStatus: 'APPROVED', user: { status: 'ACTIVE' } };

function searchWhere(query: ListClinicsQuery): Prisma.ClinicWhereInput {
  return {
    ...(query.q ? { OR: [{ name: { contains: query.q } }, { address: { contains: query.q } }] } : {}),
    ...(query.city ? { city: { contains: query.city } } : {}),
  };
}

// ─────────────────────────── Public ───────────────────────────

export async function listClinics(query: ListClinicsQuery) {
  const where: Prisma.ClinicWhereInput = { status: 'ACTIVE', ...searchWhere(query) };
  const [rows, total] = await Promise.all([
    prisma.clinic.findMany({
      where,
      select: {
        id: true,
        name: true,
        address: true,
        city: true,
        phone: true,
        _count: { select: { doctors: { where: { doctor: listableDoctor } } } },
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      ...toSkipTake(query),
    }),
    prisma.clinic.count({ where }),
  ]);
  return paginated(
    rows.map(({ _count, ...c }) => ({ ...c, doctorCount: _count.doctors })),
    total,
    query,
  );
}

export async function getClinic(id: string) {
  const clinic = await prisma.clinic.findFirst({
    where: { id, status: 'ACTIVE' },
    select: {
      id: true,
      name: true,
      address: true,
      city: true,
      phone: true,
      doctors: {
        where: { doctor: listableDoctor },
        select: {
          role: true,
          doctor: {
            select: {
              id: true,
              experienceYears: true,
              consultationFee: true,
              currency: true,
              user: { select: { fullName: true } },
              specialties: { select: { specialty: { select: { id: true, name: true, nameBn: true } } } },
            },
          },
        },
      },
    },
  });
  if (!clinic) throw AppError.notFound('Clinic');
  return {
    ...clinic,
    doctors: clinic.doctors.map(({ role, doctor }) => ({
      id: doctor.id,
      fullName: doctor.user.fullName,
      role,
      experienceYears: doctor.experienceYears,
      consultationFee: doctor.consultationFee?.toString() ?? null,
      currency: doctor.currency,
      specialties: doctor.specialties.map((s) => s.specialty),
    })),
  };
}

// ─────────────────────────── Admin ───────────────────────────

export async function adminListClinics(query: AdminListClinicsQuery) {
  const where: Prisma.ClinicWhereInput = { ...(query.status ? { status: query.status } : {}), ...searchWhere(query) };
  const [rows, total] = await Promise.all([
    prisma.clinic.findMany({
      where,
      select: { ...clinicSelect, _count: { select: { doctors: true, appointments: true } } },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      ...toSkipTake(query),
    }),
    prisma.clinic.count({ where }),
  ]);
  return paginated(
    rows.map(({ _count, ...c }) => ({ ...c, doctorCount: _count.doctors, appointmentCount: _count.appointments })),
    total,
    query,
  );
}

/** Admin view: every linked doctor, whatever their verification status. */
export async function adminGetClinic(id: string) {
  const clinic = await prisma.clinic.findUnique({
    where: { id },
    select: {
      ...clinicSelect,
      doctors: {
        select: {
          role: true,
          doctor: { select: { id: true, verificationStatus: true, user: { select: { id: true, fullName: true, status: true } } } },
        },
      },
    },
  });
  if (!clinic) throw AppError.notFound('Clinic');
  return {
    ...clinic,
    doctors: clinic.doctors.map(({ role, doctor }) => ({
      id: doctor.id,
      userId: doctor.user.id,
      fullName: doctor.user.fullName,
      accountStatus: doctor.user.status,
      verificationStatus: doctor.verificationStatus,
      role,
    })),
  };
}

export async function createClinic(adminId: string, input: CreateClinicInput, ip?: string) {
  const clinic = await prisma.$transaction(async (tx) => {
    const created = await tx.clinic.create({
      data: { name: input.name, address: input.address ?? null, city: input.city ?? null, phone: input.phone ?? null },
      select: clinicSelect,
    });
    await recordAudit({ actorId: adminId, action: 'CLINIC_CREATED', resourceType: RESOURCE, resourceId: created.id, ip }, tx);
    return created;
  });
  return clinic;
}

export async function updateClinic(adminId: string, id: string, input: UpdateClinicInput, ip?: string) {
  const exists = await prisma.clinic.findUnique({ where: { id }, select: { id: true } });
  if (!exists) throw AppError.notFound('Clinic');
  await prisma.$transaction(async (tx) => {
    await tx.clinic.update({ where: { id }, data: input });
    await recordAudit(
      { actorId: adminId, action: 'CLINIC_UPDATED', resourceType: RESOURCE, resourceId: id, ip, metadata: { fields: Object.keys(input) } },
      tx,
    );
  });
  return adminGetClinic(id);
}

/** Link a doctor to a clinic, or change their role there. */
export async function linkDoctor(adminId: string, clinicId: string, doctorId: string, role: string, ip?: string) {
  const [clinic, doctor] = await Promise.all([
    prisma.clinic.findUnique({ where: { id: clinicId }, select: { id: true } }),
    prisma.doctorProfile.findUnique({ where: { id: doctorId }, select: { id: true } }),
  ]);
  if (!clinic) throw AppError.notFound('Clinic');
  if (!doctor) throw AppError.notFound('Doctor');

  await prisma.$transaction(async (tx) => {
    await tx.clinicDoctor.upsert({
      where: { clinicId_doctorId: { clinicId, doctorId } },
      create: { clinicId, doctorId, role },
      update: { role },
    });
    await recordAudit(
      { actorId: adminId, action: 'CLINIC_DOCTOR_LINKED', resourceType: RESOURCE, resourceId: clinicId, ip, metadata: { doctorId, role } },
      tx,
    );
  });
  return adminGetClinic(clinicId);
}

export async function unlinkDoctor(adminId: string, clinicId: string, doctorId: string, ip?: string) {
  const { count } = await prisma.clinicDoctor.deleteMany({ where: { clinicId, doctorId } });
  if (count === 0) throw AppError.notFound('Clinic doctor');
  await recordAudit({ actorId: adminId, action: 'CLINIC_DOCTOR_UNLINKED', resourceType: RESOURCE, resourceId: clinicId, ip, metadata: { doctorId } });
}
