/**
 * Texts for notifications created by scheduled jobs and security events.
 * Everything here can appear on a locked screen, so it never names a
 * medicine, condition, doctor or specialty.
 */

export type Lang = 'EN' | 'BN';

export type PushCategory = 'appointmentReminders' | 'medicationReminders' | 'careUpdates' | 'security';

/** Which preference switch controls push for a notification type. */
export function categoryOf(type: string): PushCategory {
  if (type.startsWith('SECURITY_')) return 'security';
  if (type === 'MEDICATION_REMINDER') return 'medicationReminders';
  if (type.startsWith('APPOINTMENT_REMINDER')) return 'appointmentReminders';
  return 'careUpdates';
}

export const messages = {
  medicationReminder: (lang: Lang) =>
    lang === 'BN'
      ? { title: 'ওষুধের সময়', body: 'আপনার নির্ধারিত ডোজের সময় হয়েছে। অ্যাপ খুলে রেকর্ড করুন।' }
      : { title: 'Medication reminder', body: "It's time for your scheduled dose. Open the app to record it." },

  appointmentReminder: (lang: Lang, when: string, soon: boolean) =>
    lang === 'BN'
      ? { title: 'অ্যাপয়েন্টমেন্ট রিমাইন্ডার', body: soon ? `আপনার অ্যাপয়েন্টমেন্ট শীঘ্রই শুরু হবে (${when})।` : `আপনার একটি অ্যাপয়েন্টমেন্ট আছে: ${when}।` }
      : { title: 'Appointment reminder', body: soon ? `Your appointment starts soon (${when}).` : `You have an appointment on ${when}.` },

  passwordChanged: () => ({
    title: 'Password changed',
    body: "Your account password was changed. If this wasn't you, reset your password and contact support.",
  }),
};
