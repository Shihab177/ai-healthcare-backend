import type { AppointmentStatus } from '../../generated/prisma/enums.js';
import { SchedulingPolicy } from '../scheduling/scheduling.policy.js';

export type Actor = 'PATIENT' | 'DOCTOR' | 'ADMIN';
export type AppointmentAction =
  | 'cancel'
  | 'reschedule'
  | 'confirm'
  | 'checkIn'
  | 'start'
  | 'complete'
  | 'noShow'
  | 'addNote';

export const ALL_ACTIONS: AppointmentAction[] = [
  'cancel',
  'reschedule',
  'confirm',
  'checkIn',
  'start',
  'complete',
  'noShow',
  'addNote',
];

interface AppointmentState {
  status: AppointmentStatus;
  startsAt: Date;
  endsAt: Date;
  rescheduleCount: number;
}

export interface Denial {
  /** 403 for "not your action", 409 for "not right now". */
  statusCode: 403 | 409;
  code: string;
  message: string;
}

const label = (status: AppointmentStatus) => status.toLowerCase().replace('_', ' ');

/**
 * The single source of truth for the appointment state machine. Services
 * call it to enforce rules and the API returns `allowedActions` from it so
 * the app can show only buttons that will work.
 *
 *   REQUESTED ─confirm─▶ CONFIRMED ─checkIn─▶ CHECKED_IN ─start─▶ IN_PROGRESS ─complete─▶ COMPLETED
 *       │                   │  └──────────────start──────────────▲
 *       └──cancel──▶ CANCELLED ◀──cancel──┘     CONFIRMED ─noShow─▶ NO_SHOW
 */
export function checkAction(
  appt: AppointmentState,
  actor: Actor,
  action: AppointmentAction,
  now = new Date(),
): Denial | null {
  const s = appt.status;
  const minutesToStart = (appt.startsAt.getTime() - now.getTime()) / 60_000;
  const notYours = (message: string): Denial => ({ statusCode: 403, code: 'ACTION_NOT_ALLOWED', message });
  const badStatus = (verb: string): Denial => ({
    statusCode: 409,
    code: 'INVALID_STATUS',
    message: `Cannot ${verb} an appointment that is ${label(s)}`,
  });
  const notNow = (message: string, code = 'NOT_ALLOWED_NOW'): Denial => ({ statusCode: 409, code, message });

  switch (action) {
    case 'cancel':
      if (actor === 'PATIENT') {
        if (s !== 'REQUESTED' && s !== 'CONFIRMED') return badStatus('cancel');
        if (minutesToStart < SchedulingPolicy.PATIENT_CHANGE_CUTOFF_MINUTES) {
          return notNow(
            `Appointments can be cancelled up to ${SchedulingPolicy.PATIENT_CHANGE_CUTOFF_MINUTES} minutes before the start`,
            'TOO_LATE_TO_CHANGE',
          );
        }
        return null;
      }
      if (s !== 'REQUESTED' && s !== 'CONFIRMED' && s !== 'CHECKED_IN') return badStatus('cancel');
      if (now >= appt.endsAt) return notNow('This appointment has already ended', 'TOO_LATE_TO_CHANGE');
      return null;

    case 'reschedule':
      if (actor !== 'PATIENT') return notYours('Only the patient can reschedule. Cancel with a reason instead');
      if (s !== 'REQUESTED' && s !== 'CONFIRMED') return badStatus('reschedule');
      if (minutesToStart < SchedulingPolicy.PATIENT_CHANGE_CUTOFF_MINUTES) {
        return notNow(
          `Appointments can be rescheduled up to ${SchedulingPolicy.PATIENT_CHANGE_CUTOFF_MINUTES} minutes before the start`,
          'TOO_LATE_TO_CHANGE',
        );
      }
      if (appt.rescheduleCount >= SchedulingPolicy.MAX_RESCHEDULES) {
        return notNow(`An appointment can be rescheduled at most ${SchedulingPolicy.MAX_RESCHEDULES} times`, 'RESCHEDULE_LIMIT');
      }
      return null;

    case 'confirm':
      if (actor !== 'DOCTOR') return notYours('Only the doctor can confirm');
      if (s !== 'REQUESTED') return badStatus('confirm');
      if (minutesToStart <= 0) return notNow('This appointment time has passed');
      return null;

    case 'checkIn':
      if (actor === 'ADMIN') return notYours('Only the patient or doctor can check in');
      if (s !== 'CONFIRMED') return badStatus('check in');
      if (minutesToStart > SchedulingPolicy.CHECK_IN_OPENS_MINUTES) {
        return notNow(`Check-in opens ${SchedulingPolicy.CHECK_IN_OPENS_MINUTES} minutes before the start`);
      }
      if (now >= appt.endsAt) return notNow('This appointment has already ended');
      return null;

    case 'start':
      if (actor !== 'DOCTOR') return notYours('Only the doctor can start the consultation');
      if (s !== 'CONFIRMED' && s !== 'CHECKED_IN') return badStatus('start');
      if (minutesToStart > SchedulingPolicy.START_EARLY_MINUTES) {
        return notNow(`A consultation can start at most ${SchedulingPolicy.START_EARLY_MINUTES} minutes early`);
      }
      return null;

    case 'complete':
      if (actor !== 'DOCTOR') return notYours('Only the doctor can complete the consultation');
      if (s !== 'IN_PROGRESS') return badStatus('complete');
      return null;

    case 'noShow':
      if (actor !== 'DOCTOR') return notYours('Only the doctor can mark a no-show');
      if (s !== 'CONFIRMED') return badStatus('mark as no-show');
      if (-minutesToStart < SchedulingPolicy.NO_SHOW_AFTER_MINUTES) {
        return notNow(`No-show can be marked ${SchedulingPolicy.NO_SHOW_AFTER_MINUTES} minutes after the start`);
      }
      return null;

    case 'addNote':
      if (actor !== 'DOCTOR') return notYours('Only the doctor can add consultation notes');
      if (s !== 'IN_PROGRESS' && s !== 'COMPLETED') return badStatus('add notes to');
      return null;
  }
}

export function allowedActions(appt: AppointmentState, actor: Actor, now = new Date()): AppointmentAction[] {
  return ALL_ACTIONS.filter((action) => checkAction(appt, actor, action, now) === null);
}
