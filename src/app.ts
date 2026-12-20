import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { Router } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { randomUUID } from 'node:crypto';
import { logger } from './common/logger/logger.js';
import { env } from './config/env.js';
import { errorHandler, notFoundHandler } from './middlewares/error-handler.js';
import { apiLimiter } from './middlewares/rate-limit.js';
import { adminRouter } from './modules/admin/admin.routes.js';
import { aiRouter } from './modules/ai/ai.routes.js';
import { configRouter } from './modules/feature-flags/feature-flag.routes.js';
import { privacyRouter } from './modules/privacy/privacy.routes.js';
import { supportRouter } from './modules/support/support.routes.js';
import { healthMetricRouter } from './modules/health-metrics/health-metric.routes.js';
import { medicationReminderRouter } from './modules/medication-reminders/medication-reminder.routes.js';
import { clinicRouter } from './modules/clinics/clinic.routes.js';
import { appointmentRouter } from './modules/appointments/appointment.routes.js';
import { medicalRecordRouter } from './modules/medical-records/medical-record.routes.js';
import { notificationRouter } from './modules/notifications/notification.routes.js';
import { prescriptionRouter } from './modules/prescriptions/prescription.routes.js';
import { devStorageRouter } from './modules/storage/dev-storage.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { doctorRouter } from './modules/doctors/doctor.routes.js';
import { healthRouter } from './modules/health/health.routes.js';
import { patientRouter } from './modules/patients/patient.routes.js';
import { specialtyRouter } from './modules/specialties/specialty.routes.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  if (env.TRUST_PROXY) app.set('trust proxy', 1);

  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        // Accept a caller's id only if it is short and plain: it goes into logs and a header.
        const given = req.headers['x-request-id'];
        const id = typeof given === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(given) ? given : randomUUID();
        res.setHeader('x-request-id', id);
        return id;
      },
      // Never log query strings: they may contain search terms about health.
      serializers: {
        req: (req: { id: string; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          path: req.url.split('?')[0],
        }),
      },
    }),
  );

  app.use(helmet());
  app.use(
    cors({
      // Mobile apps send no Origin header; browsers must be on the allowlist.
      origin: (origin, callback) => callback(null, !origin || env.CORS_ORIGINS.includes(origin)),
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  app.use('/health', healthRouter);

  const v1 = Router();
  v1.use(apiLimiter);
  v1.use('/auth', authRouter);
  v1.use('/patients', patientRouter);
  v1.use('/doctors', doctorRouter);
  v1.use('/specialties', specialtyRouter);
  v1.use('/clinics', clinicRouter);
  v1.use('/appointments', appointmentRouter);
  v1.use('/notifications', notificationRouter);
  v1.use('/medical-records', medicalRecordRouter);
  v1.use('/prescriptions', prescriptionRouter);
  v1.use('/ai', aiRouter);
  v1.use('/health-metrics', healthMetricRouter);
  v1.use('/medication-reminders', medicationReminderRouter);
  v1.use('/support', supportRouter);
  v1.use('/config', configRouter);
  v1.use('/me', privacyRouter);
  // Stand-in for Cloudinary during development. Env validation forbids it in production.
  if (env.STORAGE_DRIVER === 'local') v1.use('/dev-storage', devStorageRouter);
  v1.use('/admin', adminRouter);
  app.use('/api/v1', v1);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
