import { AppError } from '../../common/errors/app-error.js';
import { prisma } from '../../database/prisma.js';
import { summary as latestMetrics } from '../health-metrics/health-metric.service.js';
import { ACTIVE_APPOINTMENT_STATUSES } from '../scheduling/scheduling.policy.js';

const RECENT_PRESCRIPTIONS = 5;
const RECENT_RECORDS = 5;
const UPCOMING_APPOINTMENTS = 3;
const FOLLOW_UPS = 5;

function ageFrom(dob: Date | null, now: Date) {
  if (!dob) return null;
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const m = now.getUTCMonth() - dob.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < dob.getUTCDate())) age--;
  return age;
}

/**
 * The patient's own health overview in one call. Every item carries its
 * source and date, so the app can show where a fact came from and how old
 * it is. Patient-reported facts are labelled as such, never as verified.
 */
export async function getMedicalSummary(userId: string) {
  const now = new Date();
  const profile = await prisma.patientProfile.findUnique({
    where: { userId },
    select: {
      id: true,
      dateOfBirth: true,
      sex: true,
      bloodGroup: true,
      bloodGroupVerified: true,
      user: { select: { fullName: true } },
      allergies: {
        select: { id: true, allergen: true, reaction: true, severity: true, source: true, recordedAt: true },
        orderBy: { recordedAt: 'desc' },
      },
      conditions: {
        select: { id: true, conditionName: true, status: true, source: true, recordedAt: true },
        orderBy: [{ status: 'asc' }, { recordedAt: 'desc' }],
      },
      medications: {
        where: { status: 'ACTIVE' },
        select: { id: true, medicationName: true, strength: true, instructions: true, startDate: true, endDate: true, source: true },
        orderBy: { medicationName: 'asc' },
      },
    },
  });
  if (!profile) throw AppError.forbidden('A patient profile is required', 'NOT_A_PATIENT');
  const patientId = profile.id;

  const [prescriptions, appointments, records, followUps, metrics] = await Promise.all([
    prisma.prescription.findMany({
      where: { patientId, status: 'ISSUED' },
      select: {
        id: true,
        diagnosis: true,
        issuedAt: true,
        doctor: { select: { id: true, user: { select: { fullName: true } } } },
        items: {
          select: { medicineName: true, strength: true, dosage: true, route: true, frequency: true, duration: true, instructions: true },
          orderBy: { id: 'asc' },
        },
      },
      orderBy: { issuedAt: 'desc' },
      take: RECENT_PRESCRIPTIONS,
    }),
    prisma.appointment.findMany({
      where: { patientId, status: { in: [...ACTIVE_APPOINTMENT_STATUSES] }, endsAt: { gte: now } },
      select: {
        id: true,
        status: true,
        type: true,
        startsAt: true,
        endsAt: true,
        timezone: true,
        doctor: { select: { id: true, user: { select: { fullName: true } } } },
      },
      orderBy: { startsAt: 'asc' },
      take: UPCOMING_APPOINTMENTS,
    }),
    prisma.medicalRecord.findMany({
      where: { patientId, status: 'AVAILABLE' },
      select: { id: true, title: true, recordType: true, documentDate: true, issuingFacility: true, createdAt: true },
      orderBy: [{ documentDate: 'desc' }, { createdAt: 'desc' }],
      take: RECENT_RECORDS,
    }),
    prisma.followUpPlan.findMany({
      where: {
        consultation: { appointment: { patientId } },
        OR: [{ dueAt: null }, { dueAt: { gte: now } }],
      },
      select: {
        id: true,
        instructions: true,
        dueAt: true,
        consultation: { select: { appointmentId: true, endedAt: true, appointment: { select: { doctor: { select: { user: { select: { fullName: true } } } } } } } },
      },
      orderBy: { consultation: { endedAt: 'desc' } },
      take: FOLLOW_UPS,
    }),
    latestMetrics(userId),
  ]);

  return {
    generatedAt: now,
    patient: {
      fullName: profile.user.fullName,
      age: ageFrom(profile.dateOfBirth, now),
      sex: profile.sex,
      // Patient-entered unless verified by staff.
      bloodGroup: profile.bloodGroup ? { value: profile.bloodGroup, verified: profile.bloodGroupVerified } : null,
    },
    allergies: profile.allergies,
    conditions: profile.conditions,
    medications: {
      /** Medicines the patient listed themselves. */
      selfReported: profile.medications,
      /** Latest issued prescriptions from doctors in the app. */
      prescribed: prescriptions.map((p) => ({
        prescriptionId: p.id,
        issuedAt: p.issuedAt,
        diagnosis: p.diagnosis,
        doctor: { id: p.doctor.id, fullName: p.doctor.user.fullName },
        items: p.items,
      })),
    },
    latestMetrics: metrics.filter((m) => m.latest !== null),
    upcomingAppointments: appointments.map((a) => ({
      id: a.id,
      status: a.status,
      type: a.type,
      startsAt: a.startsAt,
      endsAt: a.endsAt,
      timezone: a.timezone,
      doctor: { id: a.doctor.id, fullName: a.doctor.user.fullName },
    })),
    followUps: followUps.map((f) => ({
      id: f.id,
      instructions: f.instructions,
      dueAt: f.dueAt,
      givenAt: f.consultation.endedAt,
      appointmentId: f.consultation.appointmentId,
      doctorName: f.consultation.appointment.doctor.user.fullName,
    })),
    recentRecords: records,
  };
}
