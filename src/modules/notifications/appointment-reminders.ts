import { logger } from '../../common/logger/logger.js';
import { prisma } from '../../database/prisma.js';
import { messages, type Lang } from './messages.js';

const HOUR = 60 * 60_000;

function formatWhen(at: Date, timeZone: string, lang: Lang) {
  return new Intl.DateTimeFormat(lang === 'BN' ? 'bn-BD' : 'en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: lang === 'BN',
    timeZone,
  }).format(at);
}

/**
 * Remind patients of confirmed appointments: once about a day before, once
 * within the last hour. The dedupe key includes the start time, so a
 * rescheduled appointment is reminded again and duplicates are impossible.
 */
export async function createAppointmentReminders(now = new Date()) {
  const windows = [
    { tag: '24h', soon: false, from: new Date(now.getTime() + 2 * HOUR), to: new Date(now.getTime() + 24 * HOUR) },
    { tag: '1h', soon: true, from: now, to: new Date(now.getTime() + HOUR) },
  ];

  let created = 0;
  for (const w of windows) {
    const appointments = await prisma.appointment.findMany({
      where: { status: 'CONFIRMED', startsAt: { gt: w.from, lte: w.to } },
      select: { id: true, startsAt: true, timezone: true, patient: { select: { userId: true, preferredLanguage: true } } },
      take: 1000,
    });
    if (!appointments.length) continue;

    const { count } = await prisma.notification.createMany({
      data: appointments.map((a) => {
        const lang = a.patient.preferredLanguage;
        const text = messages.appointmentReminder(lang, formatWhen(a.startsAt, a.timezone, lang), w.soon);
        return {
          userId: a.patient.userId,
          type: `APPOINTMENT_REMINDER_${w.tag.toUpperCase()}`,
          title: text.title,
          bodyTemplate: text.body,
          data: { appointmentId: a.id },
          dedupeKey: `appt:${w.tag}:${a.id}:${a.startsAt.toISOString()}`,
        };
      }),
      skipDuplicates: true,
    });
    created += count;
  }
  if (created) logger.info({ created }, 'Appointment reminders created');
  return { created };
}
