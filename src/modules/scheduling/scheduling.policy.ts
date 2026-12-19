/**
 * Booking rules in one place so product/clinical owners can review them.
 * All values are minutes unless the name says otherwise.
 */
export const SchedulingPolicy = {
  /** How long a held slot stays reserved for the patient before booking. */
  HOLD_MINUTES: 5,
  /** Patients cannot book a slot that starts sooner than this. */
  MIN_LEAD_MINUTES: 30,
  /** How far ahead patients can book. */
  MAX_ADVANCE_DAYS: 60,
  /** Maximum days returned by one availability request. */
  MAX_AVAILABILITY_QUERY_DAYS: 14,
  /** Patients can cancel or reschedule only until this long before the start. */
  PATIENT_CHANGE_CUTOFF_MINUTES: 60,
  /** A patient may reschedule one appointment at most this many times. */
  MAX_RESCHEDULES: 2,
  /** Check-in opens this long before the start time. */
  CHECK_IN_OPENS_MINUTES: 30,
  /** A doctor may start a consultation this early. */
  START_EARLY_MINUTES: 15,
  /** A doctor may mark a no-show only after this much time past the start. */
  NO_SHOW_AFTER_MINUTES: 15,
  /** Longest single time-off block a doctor can enter. */
  MAX_TIME_OFF_DAYS: 90,
} as const;

/** Statuses that still occupy the doctor's time. */
export const ACTIVE_APPOINTMENT_STATUSES = ['REQUESTED', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS'] as const;
