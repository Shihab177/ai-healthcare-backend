import { AppError } from '../../common/errors/app-error.js';
import { paginated, toSkipTake, type Pagination } from '../../common/validation/common.schema.js';
import { prisma, type Tx } from '../../database/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrescriptionStatus } from '../../generated/prisma/enums.js';
import type { AuthContext } from '../../types/express.js';
import { recordAudit } from '../audit-logs/audit-log.service.js';
import { notify } from '../notifications/notification.service.js';
import { getPatientIdForUser } from '../patients/patient.service.js';
import type { PrescriptionBody } from './prescription.schema.js';

/** A doctor may write a prescription until this many days after the consultation ends. */
const PRESCRIBE_WINDOW_DAYS = 7;
const RESOURCE = 'prescription';

const include = {
  items: { orderBy: { id: 'asc' } },
  doctor: {
    select: {
      id: true,
      userId: true,
      registrationNumber: true,
      user: { select: { fullName: true } },
      specialties: { select: { specialty: { select: { name: true } } } },
    },
  },
  patient: { select: { id: true, userId: true, dateOfBirth: true, sex: true, user: { select: { fullName: true } } } },
  consultation: { select: { appointmentId: true } },
} satisfies Prisma.PrescriptionInclude;

type Row = Prisma.PrescriptionGetPayload<{ include: typeof include }>;
type Viewer = 'PATIENT' | 'DOCTOR';

function ageFrom(dob: Date | null) {
  if (!dob) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  if (now.getUTCMonth() < dob.getUTCMonth() || (now.getUTCMonth() === dob.getUTCMonth() && now.getUTCDate() < dob.getUTCDate())) age--;
  return age;
}

function toView(row: Row, viewer: Viewer) {
  const actions: string[] = [];
  if (viewer === 'DOCTOR') {
    if (row.status === 'DRAFT') actions.push('update', 'issue', 'cancel');
    if (row.status === 'ISSUED') actions.push('cancel');
  }
  return {
    id: row.id,
    status: row.status,
    diagnosis: row.diagnosis,
    notes: row.notes,
    issuedAt: row.issuedAt,
    cancelledAt: row.cancelledAt,
    cancellationReason: row.cancellationReason,
    createdAt: row.createdAt,
    appointmentId: row.consultation?.appointmentId ?? null,
    items: row.items.map(({ prescriptionId: _p, ...item }) => item),
    doctor: {
      id: row.doctor.id,
      fullName: row.doctor.user.fullName,
      registrationNumber: row.doctor.registrationNumber,
      specialties: row.doctor.specialties.map((s) => s.specialty.name),
    },
    patient: {
      id: row.patient.id,
      fullName: row.patient.user.fullName,
      age: ageFrom(row.patient.dateOfBirth),
      sex: row.patient.sex,
    },
    allowedActions: actions,
  };
}

const itemData = (items: PrescriptionBody['items']) =>
  items.map((i) => ({
    medicineName: i.medicineName,
    strength: i.strength ?? null,
    dosage: i.dosage,
    route: i.route ?? null,
    frequency: i.frequency,
    duration: i.duration ?? null,
    instructions: i.instructions ?? null,
  }));

/**
 * Patients see a prescription only once it has been issued (including one
 * that was issued and later cancelled). Drafts are visible to the author only.
 */
async function loadForViewer(auth: AuthContext, id: string) {
  const row = await prisma.prescription.findUnique({ where: { id }, include });
  if (row) {
    if (row.doctor.userId === auth.userId) return { row, viewer: 'DOCTOR' as Viewer };
    if (row.patient.userId === auth.userId && row.issuedAt) return { row, viewer: 'PATIENT' as Viewer };
  }
  throw AppError.notFound('Prescription');
}

async function loadAsAuthor(auth: AuthContext, id: string) {
  const { row, viewer } = await loadForViewer(auth, id);
  if (viewer !== 'DOCTOR') throw AppError.forbidden('Only the prescribing doctor can change a prescription');
  return row;
}

async function requireApprovedDoctor(userId: string) {
  const doctor = await prisma.doctorProfile.findUnique({ where: { userId }, select: { id: true, verificationStatus: true } });
  if (!doctor || doctor.verificationStatus !== 'APPROVED') {
    throw AppError.forbidden('Only verified doctors can prescribe', 'NOT_VERIFIED_DOCTOR');
  }
  return doctor;
}

async function changeStatus(tx: Tx, row: Row, data: Prisma.PrescriptionUncheckedUpdateManyInput) {
  const { count } = await tx.prescription.updateMany({ where: { id: row.id, status: row.status }, data });
  if (count === 0) throw AppError.conflict('This prescription was changed meanwhile. Please refresh', 'STATUS_CHANGED');
}

// ─────────────────────────── Doctor ───────────────────────────

/** Creates a DRAFT linked to the appointment's consultation. */
export async function createForAppointment(auth: AuthContext, appointmentId: string, body: PrescriptionBody, ip?: string) {
  const doctor = await requireApprovedDoctor(auth.userId);
  const appointment = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    select: { id: true, doctorId: true, patientId: true, status: true, consultation: { select: { id: true, endedAt: true } } },
  });
  if (!appointment || appointment.doctorId !== doctor.id) throw AppError.notFound('Appointment');

  if (!appointment.consultation || (appointment.status !== 'IN_PROGRESS' && appointment.status !== 'COMPLETED')) {
    throw AppError.conflict('Start the consultation before writing a prescription', 'NO_CONSULTATION');
  }
  const endedAt = appointment.consultation.endedAt;
  if (endedAt && Date.now() - endedAt.getTime() > PRESCRIBE_WINDOW_DAYS * 86_400_000) {
    throw AppError.conflict(
      `Prescriptions can be written up to ${PRESCRIBE_WINDOW_DAYS} days after the consultation`,
      'PRESCRIBE_WINDOW_CLOSED',
    );
  }

  const created = await prisma.$transaction(async (tx) => {
    const p = await tx.prescription.create({
      data: {
        patientId: appointment.patientId,
        doctorId: doctor.id,
        consultationId: appointment.consultation!.id,
        diagnosis: body.diagnosis ?? null,
        notes: body.notes ?? null,
        items: { create: itemData(body.items) },
      },
    });
    await recordAudit(
      { actorId: auth.userId, action: 'PRESCRIPTION_DRAFTED', resourceType: RESOURCE, resourceId: p.id, ip, metadata: { appointmentId } },
      tx,
    );
    return p;
  });

  return getPrescription(auth, created.id);
}

/** Drafts can be edited freely. Issued prescriptions are immutable: cancel and write a new one. */
export async function updateDraft(auth: AuthContext, id: string, body: PrescriptionBody, ip?: string) {
  const row = await loadAsAuthor(auth, id);
  if (row.status !== 'DRAFT') {
    throw AppError.conflict('Issued prescriptions cannot be edited. Cancel it and write a new one', 'NOT_A_DRAFT');
  }
  await prisma.$transaction(async (tx) => {
    await changeStatus(tx, row, { diagnosis: body.diagnosis ?? null, notes: body.notes ?? null });
    await tx.prescriptionItem.deleteMany({ where: { prescriptionId: id } });
    await tx.prescriptionItem.createMany({ data: itemData(body.items).map((i) => ({ ...i, prescriptionId: id })) });
    await recordAudit({ actorId: auth.userId, action: 'PRESCRIPTION_UPDATED', resourceType: RESOURCE, resourceId: id, ip }, tx);
  });
  return getPrescription(auth, id);
}

export async function issue(auth: AuthContext, id: string, ip?: string) {
  await requireApprovedDoctor(auth.userId);
  const row = await loadAsAuthor(auth, id);
  if (row.status !== 'DRAFT') throw AppError.conflict('Only drafts can be issued', 'NOT_A_DRAFT');
  if (row.items.length === 0) throw AppError.badRequest('Add at least one medicine before issuing');

  await prisma.$transaction(async (tx) => {
    await changeStatus(tx, row, { status: 'ISSUED', issuedAt: new Date() });
    await recordAudit({ actorId: auth.userId, action: 'PRESCRIPTION_ISSUED', resourceType: RESOURCE, resourceId: id, ip }, tx);
    await notify(tx, row.patient.userId, 'PRESCRIPTION_ISSUED', 'New prescription', 'Your doctor issued a prescription. Open the app to view it.', {
      prescriptionId: id,
    });
  });
  return getPrescription(auth, id);
}

export async function cancel(auth: AuthContext, id: string, reason: string | undefined, ip?: string) {
  const row = await loadAsAuthor(auth, id);
  if (row.status === 'CANCELLED') throw AppError.conflict('This prescription is already cancelled', 'ALREADY_CANCELLED');
  if (row.status === 'ISSUED' && !reason) {
    throw AppError.badRequest('A reason is required to cancel an issued prescription', [{ path: 'reason', message: 'Required' }]);
  }

  await prisma.$transaction(async (tx) => {
    await changeStatus(tx, row, { status: 'CANCELLED', cancelledAt: new Date(), cancellationReason: reason ?? null });
    await recordAudit(
      { actorId: auth.userId, action: 'PRESCRIPTION_CANCELLED', resourceType: RESOURCE, resourceId: id, ip, ...(reason ? { reason } : {}) },
      tx,
    );
    if (row.status === 'ISSUED') {
      await notify(tx, row.patient.userId, 'PRESCRIPTION_CANCELLED', 'Prescription cancelled', 'A prescription was cancelled by your doctor. Open the app for details.', {
        prescriptionId: id,
      });
    }
  });
  return getPrescription(auth, id);
}

// ─────────────────────────── Read ───────────────────────────

export async function getPrescription(auth: AuthContext, id: string) {
  const { row, viewer } = await loadForViewer(auth, id);
  return toView(row, viewer);
}

async function list(where: Prisma.PrescriptionWhereInput, viewer: Viewer, pagination: Pagination) {
  const [rows, total] = await Promise.all([
    prisma.prescription.findMany({
      where,
      include,
      orderBy: [{ issuedAt: 'desc' }, { createdAt: 'desc' }],
      ...toSkipTake(pagination),
    }),
    prisma.prescription.count({ where }),
  ]);
  return paginated(
    rows.map((r) => toView(r, viewer)),
    total,
    pagination,
  );
}

export async function listForPatient(userId: string, query: Pagination & { status?: PrescriptionStatus | undefined }) {
  const patientId = await getPatientIdForUser(userId);
  if (query.status === 'DRAFT') return paginated([], 0, query);
  return list({ patientId, issuedAt: { not: null }, ...(query.status ? { status: query.status } : {}) }, 'PATIENT', query);
}

export async function listForDoctor(userId: string, query: Pagination & { status?: PrescriptionStatus | undefined }) {
  const doctor = await prisma.doctorProfile.findUnique({ where: { userId }, select: { id: true } });
  if (!doctor) throw AppError.forbidden('A doctor profile is required', 'NOT_A_DOCTOR');
  return list({ doctorId: doctor.id, ...(query.status ? { status: query.status } : {}) }, 'DOCTOR', query);
}
