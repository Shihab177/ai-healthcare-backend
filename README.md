# AI Healthcare — Backend API

Express 5 + TypeScript + Prisma 7 (MySQL 8). Modular monolith.
Product and technical plan: [redme.md](redme.md).

## Requirements

- Node.js 22+
- Docker Desktop (for local MySQL and Redis)

## Getting started

```bash
npm install                     # also runs `prisma generate`
cp .env.example .env            # then fill JWT_ACCESS_SECRET and HMAC_SECRET
docker compose up -d            # MySQL on localhost:3307, Redis on 6379
npx prisma migrate dev          # create tables
npm run db:seed                 # specialties + admin from SEED_ADMIN_* vars
npm run dev                     # http://localhost:5000
```

Generate a secret:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

In development, OTP codes are **not sent**. They are printed in the server
log (`DEV ONLY: OTP code`). In production, OTP delivery throws until an SMS or
email provider is wired into `src/modules/auth/otp.service.ts`.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Run with auto-reload |
| `npm run build` / `npm start` | Compile to `dist/` and run |
| `npm run typecheck` | TypeScript check |
| `npm test` | Unit + HTTP tests (no database needed) |
| `npm run prisma:migrate` | Create/apply a migration |
| `npm run prisma:studio` | Browse the database |
| `npm run db:seed` | Seed reference data |

## Structure

```text
src/
├── app.ts / server.ts      Express app and process entry
├── config/env.ts           Validated environment variables
├── common/                 errors, logger, validation, crypto helpers
├── database/prisma.ts      Prisma client (MariaDB/MySQL driver adapter)
├── middlewares/            authenticate, authorize, rate-limit, error handler
├── modules/
│   ├── auth/               register, OTP, login, refresh, sessions, passwords
│   ├── patients/           profile, allergies, conditions, medications
│   ├── doctors/            discovery, apply for verification, own profile + schedule
│   ├── scheduling/         weekly availability, time off, free-slot engine, slot locking
│   ├── appointments/       hold, book, reschedule, cancel, consultation workflow
│   ├── notifications/      in-app notifications (lock-screen-safe text)
│   ├── medical-records/    private upload, validation, sharing, access log
│   ├── prescriptions/      draft → issue → cancel, medication history
│   ├── storage/            Cloudinary + local dev driver, file inspection
│   ├── specialties/
│   ├── admin/              overview, users, doctor verification, audit logs
│   ├── audit-logs/
│   └── health/
└── generated/prisma/       Generated client (git-ignored)
prisma/schema.prisma        Full data model from the plan (section 8)
```

## API (v1)

All responses look like `{ success, data }` or `{ success: false, error: { code, message, details? } }`.

**Auth** `/api/v1/auth`: `POST register`, `verify-otp`, `resend-otp`, `login`,
`refresh`, `forgot-password`, `reset-password`; authenticated: `GET me`,
`POST logout`, `logout-all`, `change-password`, `GET sessions`, `DELETE sessions/:id`

**Patients** `/api/v1/patients` (PATIENT): `GET/PATCH me`,
`POST/DELETE me/allergies`, `me/conditions`, `GET/POST/DELETE me/medications`

**Doctors** `/api/v1/doctors`: `GET /` (search verified doctors), `GET /:id`,
`GET /:id/availability?from=YYYY-MM-DD&days=7`;
DOCTOR: `GET/PATCH me`, `POST apply`, `GET/PUT me/availability`,
`GET/POST me/time-off`, `DELETE me/time-off/:id`, `GET me/appointments?date=&scope=&status=`

**Appointments** `/api/v1/appointments`:
PATIENT: `POST holds`, `DELETE holds/:id`, `POST /` (book), `GET /?scope=upcoming|past|all`;
participants: `GET /:id`, `PATCH /:id/reschedule`, `POST /:id/cancel`, `POST /:id/check-in`;
doctor: `POST /:id/confirm`, `/:id/start`, `/:id/complete`, `/:id/no-show`, `/:id/notes`

doctor: `POST /:id/prescriptions` (create draft)

**Medical records** `/api/v1/medical-records`:
PATIENT: `POST upload-signature`, `POST /:id/complete-upload`, `GET /`, `PATCH /:id`, `DELETE /:id`,
`POST /:id/share`, `GET /:id/shares`, `DELETE /:id/share/:shareId`, `GET /:id/access-log`;
DOCTOR: `GET shared-with-me?patientId=`; owner or shared doctor: `GET /:id`, `GET /:id/download-url`

**Prescriptions** `/api/v1/prescriptions`: PATIENT `GET /`; DOCTOR `GET authored`,
`PUT /:id` (draft only), `POST /:id/issue`, `POST /:id/cancel`; author or patient: `GET /:id`

**Notifications** `/api/v1/notifications`: `GET /?unreadOnly=true`, `POST /:id/read`, `POST read-all`

**Specialties** `/api/v1/specialties`: `GET /`; ADMIN: `POST /`

**Admin** `/api/v1/admin` (ADMIN): `GET overview`, `GET users`,
`PATCH users/:id/status`, `GET doctors/pending`, `POST doctors/:id/verify`, `GET audit-logs`

**Health**: `GET /health`, `GET /health/ready`

## Appointment scheduling

- Doctors set **weekly rules** in local time (`PUT /doctors/me/availability`,
  e.g. Sunday 10:00–13:00, 15-minute slots, `Asia/Dhaka`) plus **time off**.
- Free slots are **computed** from the rules, minus time off, active
  appointments and other patients' holds. A slot row is written only when a
  patient holds or books it.
- **No double booking**: unique `(doctorId, startsAt)` plus an optimistic
  `version` check. Tested with 8 simultaneous bookings of one slot: exactly one wins.
- Booking flow: `POST /appointments/holds` (reserved for 5 minutes) →
  `POST /appointments { slotId, type }`. Booking directly with `doctorId + startsAt` also works.
- Status flow and every rule live in
  [appointment.rules.ts](src/modules/appointments/appointment.rules.ts); each
  response includes `allowedActions` so the app shows only buttons that work.
- Policy values (hold time, 30-minute lead, 60-day window, 60-minute patient
  cancel cutoff, 2 reschedules, check-in/no-show windows) are in
  [scheduling.policy.ts](src/modules/scheduling/scheduling.policy.ts).
- Times are stored in UTC; each appointment keeps the doctor's time zone for display.
- `autoConfirmBookings: false` on a doctor makes bookings start as `REQUESTED`.

## Medical records

Upload flow (plan section 10):

1. `POST /medical-records/upload-signature` → a pending record plus signed upload
   instructions (`url`, `fields`, `fileField`). The app uploads the file **directly**
   to storage as `multipart/form-data`.
2. `POST /medical-records/:id/complete-upload` → the backend reads the stored file
   itself and checks the **real** type from its bytes (PDF/JPG/PNG only), size,
   PDF active content (JavaScript, launch actions, embedded files), then the
   malware-scanner hook. Rejected files are deleted and the record is `QUARANTINED`.
3. `GET /medical-records/:id/download-url` → a signed URL valid for 5 minutes.

- Cloudinary uploads are signed with `type=private`, `overwrite=false` and
  `allowed_formats=pdf,jpg,png`; the client cannot change any of them.
- The database stores the storage key, size, SHA-256 and detected type, never a URL.
- Doctors see a record only through an active, unexpired share from the patient.
  Admins cannot open record content. Patients see every view/download in `access-log`.
- `STORAGE_DRIVER=local` imitates the same flow on disk for development. Production
  refuses to start with it, and also without a malware scanner unless
  `ALLOW_UNSCANNED_UPLOADS=true` is set deliberately.

**Prescriptions** are written by the appointment's verified doctor during the
consultation or up to 7 days after. Drafts are private to the doctor; issued
prescriptions are immutable (cancel with a reason and write a new one). Each
prescription shows the doctor's registration number.

## Security decisions

- Passwords: Argon2id. Lockout for 15 minutes after 5 failed logins.
- Access token: 15-minute HS256 JWT. Every request also checks the session
  in the database, so logout and suspension take effect immediately.
- Refresh token: opaque, rotated on every use, stored only as an HMAC.
  Reusing an old token revokes all of that user's sessions.
  Mobile reads it from the JSON body (keep it in SecureStore); the web admin
  uses the `httpOnly` cookie.
- OTP: 6 digits, HMAC-stored, single use, expiry, attempt limit, resend cooldown.
- Responses do not reveal whether an account exists (login, forgot password).
- Audit log for auth, profile and admin actions; IP addresses stored as HMAC.
- Logs redact tokens/passwords and drop query strings.
- Public doctor data never includes email or phone. Only approved doctors are listed.
- Users cannot self-register as ADMIN; admins are created by the seed script.
