import 'dotenv/config';
import { z } from 'zod';

const csv = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  );

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),

  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  HMAC_SECRET: z.string().min(32, 'HMAC_SECRET must be at least 32 characters'),
  /**
   * 32 random bytes, base64. Encrypts stored secrets such as MFA keys. Required
   * in production; in development a key is derived from HMAC_SECRET.
   */
  DATA_ENCRYPTION_KEY: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z
      .string()
      .optional()
      .refine((v) => v === undefined || Buffer.from(v, 'base64').length === 32, 'DATA_ENCRYPTION_KEY must be 32 bytes, base64-encoded'),
  ),
  /** Roles that must use two-factor sign-in, comma separated. Empty string = none. */
  MFA_REQUIRED_ROLES: z
    .string()
    .default('ADMIN')
    .transform((v) => v.split(',').map((r) => r.trim()).filter(Boolean))
    .pipe(z.array(z.enum(['PATIENT', 'DOCTOR', 'ADMIN', 'SUPPORT']))),
  /** Name shown in authenticator apps. */
  MFA_ISSUER: z.string().default('AI Healthcare'),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),

  OTP_TTL_MINUTES: z.coerce.number().int().positive().default(10),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),

  /** Requests per 15 minutes per IP on login/OTP/reset endpoints. */
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
  API_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),

  CORS_ORIGINS: csv,
  TRUST_PROXY: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),

  /** Public base URL of this API; used to build local-storage URLs. */
  PUBLIC_API_URL: z.url().optional(),

  // ── File storage ──
  STORAGE_DRIVER: z.enum(['local', 'cloudinary']).default('local'),
  LOCAL_STORAGE_DIR: z.string().default('storage-dev'),
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),
  /** Root folder for medical files inside the storage provider. */
  STORAGE_FOLDER: z.string().regex(/^[a-z0-9_-]+$/i).default('healthcare'),
  MAX_UPLOAD_MB: z.coerce.number().positive().max(50).default(10),
  DOWNLOAD_URL_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),

  /** "none" means content checks only. Plug in an antivirus before launch. */
  MALWARE_SCANNER: z.enum(['none']).default('none'),
  ALLOW_UNSCANNED_UPLOADS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),

  // ── AI assistant ──
  /** anthropic = Claude API; fake = deterministic stand-in for dev/tests; disabled = feature off. */
  AI_PROVIDER: z.enum(['anthropic', 'fake', 'disabled']).default('anthropic'),
  // An empty AI_MODEL= line means "use the default", not an empty model name.
  AI_MODEL: z.preprocess((v) => (v === '' ? undefined : v), z.string().trim().min(1).default('claude-opus-5-5')),
  AI_EFFORT: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).default('medium'),
  AI_MESSAGES_PER_HOUR: z.coerce.number().int().positive().default(30),
  /** Share (0..1) of a question's terms a passage must contain to count as evidence. */
  AI_MIN_TERM_COVERAGE: z.coerce.number().min(0).max(1).default(0.5),

  // ── Notifications and background jobs ──
  /** expo = Expo Push service; log = print instead of sending (development); none = no push. */
  PUSH_PROVIDER: z.enum(['expo', 'log', 'none']).default('log'),
  /** Optional: required only if "enhanced push security" is turned on in the Expo project. */
  EXPO_ACCESS_TOKEN: z.string().optional(),
  /** Run reminder, push and cleanup jobs in this process. Turn off on API-only instances. */
  JOBS_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  PUSH_DISPATCH_INTERVAL_MS: z.coerce.number().int().min(500).default(15_000),
  REMINDER_JOB_INTERVAL_MS: z.coerce.number().int().min(500).default(60_000),
}).superRefine((e, ctx) => {
  if (e.STORAGE_DRIVER === 'cloudinary') {
    for (const key of ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'] as const) {
      if (!e[key]) ctx.addIssue({ code: 'custom', path: [key], message: `${key} is required when STORAGE_DRIVER=cloudinary` });
    }
  }
  if (e.NODE_ENV === 'production') {
    if (e.STORAGE_DRIVER === 'local') {
      ctx.addIssue({ code: 'custom', path: ['STORAGE_DRIVER'], message: 'Local storage is for development only' });
    }
    if (!e.DATA_ENCRYPTION_KEY) {
      ctx.addIssue({ code: 'custom', path: ['DATA_ENCRYPTION_KEY'], message: 'DATA_ENCRYPTION_KEY is required in production' });
    }
    if (e.PUSH_PROVIDER === 'log') {
      ctx.addIssue({ code: 'custom', path: ['PUSH_PROVIDER'], message: 'Set PUSH_PROVIDER to expo (or none) in production' });
    }
    if (e.AI_PROVIDER === 'fake') {
      ctx.addIssue({ code: 'custom', path: ['AI_PROVIDER'], message: 'The fake AI provider is for development and tests only' });
    }
    if (e.MALWARE_SCANNER === 'none' && !e.ALLOW_UNSCANNED_UPLOADS) {
      ctx.addIssue({
        code: 'custom',
        path: ['MALWARE_SCANNER'],
        message: 'Configure a malware scanner, or set ALLOW_UNSCANNED_UPLOADS=true to accept the risk explicitly',
      });
    }
  }
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  // Logger depends on env, so print directly and stop.
  console.error('Invalid environment configuration:\n' + z.prettifyError(parsed.error));
  process.exit(1);
}

export const env = parsed.data;
export const isProduction = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';
