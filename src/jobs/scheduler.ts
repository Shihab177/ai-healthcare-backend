import { logger } from '../common/logger/logger.js';
import { env } from '../config/env.js';
import { processDueDoses } from '../modules/medication-reminders/medication-reminder.service.js';
import { createAppointmentReminders } from '../modules/notifications/appointment-reminders.js';
import { dispatchPendingPush } from '../modules/notifications/push-dispatcher.js';
import { runCleanup } from './cleanup.js';

/**
 * In-process interval jobs. Every job is safe to run on several instances at
 * once (conditional updates and unique dedupe keys), so no distributed lock is
 * needed. Set JOBS_ENABLED=false on instances that should only serve the API.
 */
interface Job {
  name: string;
  intervalMs: number;
  run: () => Promise<unknown>;
}

const jobs: Job[] = [
  { name: 'medication-reminders', intervalMs: env.REMINDER_JOB_INTERVAL_MS, run: () => processDueDoses() },
  { name: 'appointment-reminders', intervalMs: env.REMINDER_JOB_INTERVAL_MS, run: () => createAppointmentReminders() },
  { name: 'push-dispatch', intervalMs: env.PUSH_DISPATCH_INTERVAL_MS, run: () => dispatchPendingPush() },
  { name: 'cleanup', intervalMs: 60 * 60_000, run: () => runCleanup() },
];

const timers: NodeJS.Timeout[] = [];
const running = new Map<string, Promise<unknown>>();

async function tick(job: Job) {
  if (running.has(job.name)) return; // previous run still busy: skip, never overlap
  const p = job
    .run()
    .catch((err: unknown) => logger.error({ err, job: job.name }, 'Job failed'))
    .finally(() => running.delete(job.name));
  running.set(job.name, p);
  await p;
}

export function startJobs() {
  for (const job of jobs) {
    timers.push(setInterval(() => void tick(job), job.intervalMs));
    // First run shortly after start, staggered so jobs do not all hit the database at once.
    timers.push(setTimeout(() => void tick(job), 1_000 + timers.length * 250));
  }
  logger.info({ jobs: jobs.map((j) => j.name) }, 'Background jobs started');
}

/** Stop scheduling and wait for runs in progress, for graceful shutdown. */
export async function stopJobs() {
  for (const t of timers) clearTimeout(t);
  timers.length = 0;
  await Promise.allSettled(running.values());
}
