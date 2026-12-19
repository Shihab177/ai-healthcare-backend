import type { z } from 'zod';
import { AppError } from '../../common/errors/app-error.js';
import { prisma } from '../../database/prisma.js';
import { recordAudit } from '../audit-logs/audit-log.service.js';
import type {
  createAllergySchema,
  createConditionSchema,
  createMedicationSchema,
  updatePatientSchema,
} from './patient.schema.js';

/** Resolve the patient profile owned by the logged-in user. */
export async function getPatientIdForUser(userId: string): Promise<string> {
  const profile = await prisma.patientProfile.findUnique({ where: { userId }, select: { id: true } });
  if (!profile) throw AppError.forbidden('A patient profile is required', 'NOT_A_PATIENT');
  return profile.id;
}

const toDate = (value: string | null | undefined) =>
  value === undefined ? undefined : value === null ? null : new Date(`${value}T00:00:00.000Z`);

export async function getMyProfile(userId: string) {
  const profile = await prisma.patientProfile.findUnique({
    where: { userId },
    include: {
      user: { select: { fullName: true, email: true, phone: true } },
      allergies: { orderBy: { recordedAt: 'desc' } },
      conditions: { orderBy: { recordedAt: 'desc' } },
      medications: { where: { status: 'ACTIVE' }, orderBy: { medicationName: 'asc' } },
    },
  });
  if (!profile) throw AppError.forbidden('A patient profile is required', 'NOT_A_PATIENT');

  const required = [profile.dateOfBirth, profile.emergencyContactName, profile.emergencyContactPhone, profile.city];
  const completion = Math.round((required.filter(Boolean).length / required.length) * 100);

  return { ...profile, profileCompletion: completion };
}

export async function updateMyProfile(userId: string, input: z.infer<typeof updatePatientSchema>, ip?: string) {
  const patientId = await getPatientIdForUser(userId);
  const { fullName, dateOfBirth, bloodGroup, ...rest } = input;

  await prisma.$transaction(async (tx) => {
    if (fullName !== undefined) {
      await tx.user.update({ where: { id: userId }, data: { fullName } });
    }
    await tx.patientProfile.update({
      where: { id: patientId },
      data: {
        ...rest,
        ...(dateOfBirth !== undefined ? { dateOfBirth: toDate(dateOfBirth) } : {}),
        // Any patient edit resets verification of the blood group.
        ...(bloodGroup !== undefined ? { bloodGroup, bloodGroupVerified: false } : {}),
      },
    });
    await recordAudit(
      {
        actorId: userId,
        action: 'PATIENT_PROFILE_UPDATED',
        resourceType: 'patient_profile',
        resourceId: patientId,
        ip,
        metadata: { fields: Object.keys(input) },
      },
      tx,
    );
  });

  return getMyProfile(userId);
}

// ───────────── Allergies / conditions / medications (patient-reported) ─────────────

export async function addAllergy(userId: string, input: z.infer<typeof createAllergySchema>) {
  const patientId = await getPatientIdForUser(userId);
  return prisma.patientAllergy.create({
    data: { patientId, allergen: input.allergen, reaction: input.reaction ?? null, severity: input.severity },
  });
}

export async function deleteAllergy(userId: string, id: string) {
  const patientId = await getPatientIdForUser(userId);
  const { count } = await prisma.patientAllergy.deleteMany({ where: { id, patientId } });
  if (count === 0) throw AppError.notFound('Allergy');
}

export async function addCondition(userId: string, input: z.infer<typeof createConditionSchema>) {
  const patientId = await getPatientIdForUser(userId);
  return prisma.patientCondition.create({ data: { patientId, ...input } });
}

export async function deleteCondition(userId: string, id: string) {
  const patientId = await getPatientIdForUser(userId);
  const { count } = await prisma.patientCondition.deleteMany({ where: { id, patientId } });
  if (count === 0) throw AppError.notFound('Condition');
}

export async function listMedications(userId: string) {
  const patientId = await getPatientIdForUser(userId);
  return prisma.patientMedication.findMany({ where: { patientId }, orderBy: [{ status: 'asc' }, { medicationName: 'asc' }] });
}

export async function addMedication(userId: string, input: z.infer<typeof createMedicationSchema>) {
  const patientId = await getPatientIdForUser(userId);
  return prisma.patientMedication.create({
    data: {
      patientId,
      medicationName: input.medicationName,
      strength: input.strength ?? null,
      instructions: input.instructions ?? null,
      startDate: toDate(input.startDate) ?? null,
      endDate: toDate(input.endDate) ?? null,
      status: input.status,
    },
  });
}

export async function deleteMedication(userId: string, id: string) {
  const patientId = await getPatientIdForUser(userId);
  const { count } = await prisma.patientMedication.deleteMany({ where: { id, patientId } });
  if (count === 0) throw AppError.notFound('Medication');
}
