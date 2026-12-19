import { AppError } from '../../common/errors/app-error.js';
import { addMinutes } from '../../common/utils/time.js';
import type { Tx } from '../../database/prisma.js';
import { Prisma } from '../../generated/prisma/client.js';
import { SchedulingPolicy } from './scheduling.policy.js';

const slotTaken = () =>
  AppError.conflict('Someone else just took this slot. Please choose another time', 'SLOT_UNAVAILABLE');

/**
 * Atomically reserves (HOLD) or books (BOOK) the slot for one patient.
 *
 * Double booking is prevented twice over:
 *  1. The unique key (doctorId, startsAt) means only one row per time.
 *  2. Updates to an existing row require the version we read; a concurrent
 *     writer bumps the version, so the loser's update matches 0 rows.
 */
export async function claimSlot(
  tx: Tx,
  args: { doctorId: string; startsAt: Date; endsAt: Date; patientId: string; mode: 'HOLD' | 'BOOK' },
) {
  const now = new Date();
  const data =
    args.mode === 'HOLD'
      ? { status: 'HELD' as const, heldByPatientId: args.patientId, heldUntil: addMinutes(now, SchedulingPolicy.HOLD_MINUTES) }
      : { status: 'BOOKED' as const, heldByPatientId: null, heldUntil: null };

  const existing = await tx.appointmentSlot.findUnique({
    where: { doctorId_startsAt: { doctorId: args.doctorId, startsAt: args.startsAt } },
  });

  if (!existing) {
    try {
      return await tx.appointmentSlot.create({
        data: { doctorId: args.doctorId, startsAt: args.startsAt, endsAt: args.endsAt, ...data },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw slotTaken();
      throw err;
    }
  }

  const claimable =
    existing.status === 'AVAILABLE' ||
    (existing.status === 'HELD' &&
      (existing.heldByPatientId === args.patientId || !existing.heldUntil || existing.heldUntil <= now));
  if (!claimable) throw slotTaken();

  const { count } = await tx.appointmentSlot.updateMany({
    where: { id: existing.id, version: existing.version },
    data: { ...data, endsAt: args.endsAt, version: { increment: 1 } },
  });
  if (count === 0) throw slotTaken();

  return { ...existing, ...data, endsAt: args.endsAt, version: existing.version + 1 };
}

/** Frees a slot so it can be booked again. */
export async function releaseSlot(tx: Tx, slotId: string) {
  await tx.appointmentSlot.update({
    where: { id: slotId },
    data: { status: 'AVAILABLE', heldByPatientId: null, heldUntil: null, version: { increment: 1 } },
  });
}

/** Drops a patient's other active holds with this doctor (one hold at a time). */
export async function releasePatientHolds(tx: Tx, patientId: string, doctorId: string, exceptStartsAt?: Date) {
  await tx.appointmentSlot.updateMany({
    where: {
      doctorId,
      heldByPatientId: patientId,
      status: 'HELD',
      ...(exceptStartsAt ? { NOT: { startsAt: exceptStartsAt } } : {}),
    },
    data: { status: 'AVAILABLE', heldByPatientId: null, heldUntil: null, version: { increment: 1 } },
  });
}
