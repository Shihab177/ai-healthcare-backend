# AI Healthcare — Backend API

Express 5 + TypeScript + Prisma 7 (MySQL 8). Modular monolith.
Product and technical plan: [redme.md](redme.md).

## Requirements

- Node.js 22+
- A MySQL 8 compatible database. The team uses TiDB Cloud; any MySQL 8 works.

## Getting started

```bash
npm install                     # also runs `prisma generate`
cp .env.example .env            # then fill DATABASE_URL, JWT_ACCESS_SECRET, HMAC_SECRET
npx prisma migrate deploy       # create tables
npm run db:seed                 # specialties + admin from SEED_ADMIN_* vars
npm run dev                     # http://localhost:5000
```

**Database:** put the TiDB Cloud URL in `DATABASE_URL` with
`?sslaccept=strict`; the app then connects over TLS and checks the
certificate. Tested on TiDB v8.5 (serverless): all migrations and tests pass.
Automated tests use a separate database, `TEST_DATABASE_URL` (its name must
contain `_test`), so test data never mixes with dev data. Create it once:
`DATABASE_URL=<test url> npx prisma migrate deploy` and `npm run db:seed`.
Run the same two commands on it after adding a new migration.

Generate a secret:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

In development, OTP codes are **not sent**. They are printed in the server
log (`DEV ONLY: OTP code`). In production, OTP delivery throws until an SMS or
email provider is wired into `src/modules/auth/otp.service.ts`.

**Admins must use two-factor sign-in.** After the first login, the seed admin
gets `403 MFA_REQUIRED` on `/admin/*` until they enrol: `POST /auth/mfa/setup`,
add the secret to an authenticator app, then `POST /auth/mfa/enable` with a code.
For local scripts you can set `MFA_REQUIRED_ROLES=` (empty) to switch this off.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Run with auto-reload |
| `npm run build` / `npm start` | Compile to `dist/` and run |
| `npm run typecheck` | TypeScript check |
| `npm test` | Unit + HTTP tests (no database or AI credentials needed) |
| `npm run test:integration` | End-to-end test of every API against `TEST_DATABASE_URL`: starts the server on port 5055 (`INTEGRATION_PORT`), runs patient, doctor, admin and support flows, then stops it. Needs `SEED_ADMIN_EMAIL`/`SEED_ADMIN_PASSWORD`; uses the fake AI provider and local storage. Adds `full-*@example.com` test data on each run |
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
│   ├── auth/               register, OTP, login, refresh, sessions, passwords, MFA
│   ├── patients/           profile, allergies, conditions, medications
│   ├── doctors/            discovery, apply for verification, own profile + schedule
│   ├── scheduling/         weekly availability, time off, free-slot engine, slot locking
│   ├── appointments/       hold, book, reschedule, cancel, consultation workflow
│   ├── notifications/      in-app + push outbox, devices, preferences, reminder texts
│   ├── medical-records/    private upload, validation, sharing, access log
│   ├── prescriptions/      draft → issue → cancel, medication history
│   ├── ai/                 AI assistant: safety gate, retrieval, Claude, knowledge base
│   ├── health-metrics/     BP, glucose, weight, etc.: units, trends, doctor access
│   ├── medication-reminders/ daily doses, taken/skipped/missed, adherence
│   ├── storage/            Cloudinary + local dev driver, file inspection
│   ├── specialties/
│   ├── admin/              overview, users, roles, doctor verification, appointments, audit logs
│   ├── reports/            aggregate summary + daily time series (JSON/CSV)
│   ├── support/            support tickets: requester and staff sides
│   ├── privacy/            data export + account deletion requests
│   ├── feature-flags/      runtime switches (AI kill switch) + public app config
│   ├── audit-logs/
│   └── health/
├── jobs/                   background jobs: reminders, push dispatch, cleanup
└── generated/prisma/       Generated client (git-ignored)
prisma/schema.prisma        Full data model from the plan (section 8)
```

## API (v1)

All responses look like `{ success, data }` or `{ success: false, error: { code, message, details? } }`.

**Postman:** import `postman/AI-Healthcare-API.postman_collection.json`. Set `adminPassword` and the
test emails in the collection variables; tokens and ids are saved automatically as you go.

**Auth** `/api/v1/auth`: `POST register`, `verify-otp`, `resend-otp`, `login`,
`refresh`, `forgot-password`, `reset-password`; authenticated: `GET me`,
`POST logout`, `logout-all`, `change-password`, `GET sessions`, `DELETE sessions/:id`;
two-factor: `POST mfa/verify` (second login step); authenticated: `GET mfa/status`,
`POST mfa/setup`, `mfa/enable`, `mfa/disable`, `mfa/recovery-codes`

**Privacy** `/api/v1/me` (any signed-in user): `GET export` (JSON download),
`GET/POST/DELETE deletion-request`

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

**AI assistant** `/api/v1/ai` (PATIENT): `GET/POST/DELETE consent`,
`POST/GET conversations`, `GET conversations/:id/messages`, `POST conversations/:id/messages`,
`POST conversations/:id/archive|unarchive`, `DELETE conversations/:id`, `POST messages/:id/feedback`

**Health metrics** `/api/v1/health-metrics`: `GET types`; PATIENT: `POST /`, `GET /?type=&from=&to=`,
`GET summary`, `GET series?type=&from=&to=&timezone=`, `DELETE /:id`;
DOCTOR (around an appointment): `GET patients/:patientId`, `POST patients/:patientId`

**Medication reminders** `/api/v1/medication-reminders` (PATIENT): `GET /`, `POST /`, `PATCH /:id`,
`DELETE /:id`, `GET schedule?date=`, `POST /:id/logs`, `GET adherence?days=7`

**Notifications** `/api/v1/notifications`: `GET /?unreadOnly=true`, `POST /:id/read`, `POST read-all`,
`GET/POST devices`, `POST devices/unregister`, `GET/PUT preferences`

**Specialties** `/api/v1/specialties`: `GET /`; ADMIN: `POST /`

**Support** `/api/v1/support` (any signed-in user): `POST/GET tickets`, `GET tickets/:id`, `POST tickets/:id/messages`

**Config** `GET /api/v1/config` (public): feature flags for the apps

**Admin** `/api/v1/admin` (ADMIN): `GET overview`, `GET users`, `GET users/:id`,
`PATCH users/:id/status`, `PUT users/:id/roles`, `GET doctors/pending`, `POST doctors/:id/verify`, `GET audit-logs`;
`GET appointments`, `GET appointments/:id`; `GET reports/summary?from=&to=`,
`GET reports/timeseries?metric=&from=&to=&format=json|csv`;
`GET feature-flags`, `PUT/DELETE feature-flags/:key`;
`GET deletion-requests?status=`, `POST deletion-requests/:id/complete|reject`;
AI review: `GET ai/review-queue`, `POST ai/messages/:id/view`, `POST ai/messages/:id/review`;
ADMIN or SUPPORT: `GET support/tickets`, `GET/PATCH support/tickets/:id`, `POST support/tickets/:id/messages`;
knowledge base: `GET/POST ai/sources`, `GET/PATCH ai/sources/:id`, `POST ai/sources/:id/approve`,
`POST ai/sources/:id/retire`, `POST ai/search-preview`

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

## Health tracking

- Metrics: blood pressure (systolic + diastolic), glucose (with timing such as
  `FASTING`), weight, height, temperature, pulse, SpO₂. `GET /health-metrics/types`
  lists units, so the app does not hard-code them.
- Values are stored in one unit per metric (mmol/L, °C, kg, cm); mg/dL, °F, lb
  and inches are converted on entry. Physically impossible values (typos) are
  rejected. These limits are **not** clinical reference ranges.
- Each reading keeps its source (`PATIENT_REPORTED` or `CLINICIAN_ENTERED`), who
  entered it, and when it was measured. Patients can delete their own entries,
  not a doctor's.
- Offline-friendly: send a client-generated `clientRef` UUID; a retry returns
  the existing reading instead of creating a duplicate.
- `series` returns daily min/max/average in the patient's time zone for charts.
- A verified doctor can read a patient's readings from 24 h before a confirmed
  appointment until 7 days after it is completed, and enter readings only during
  the visit. Every doctor read is in the audit log.
- **Not included yet**: reference ranges and abnormal-value alerts. They need
  thresholds approved by a clinician (plan section 3.9).

## Medication reminders and notifications

- A reminder is one daily dose time in the patient's time zone, optionally linked
  to an item of their issued prescription, with optional start/end dates.
- `GET schedule?date=` shows each dose as `UPCOMING`, `DUE`, `TAKEN`, `SKIPPED`
  or `MISSED`. A dose can be recorded from 1 h before to 12 h after its time;
  after that an unrecorded dose counts as missed. `adherence` summarises the period.
- Every notification row is also a **push outbox** entry. The push job sends
  through Expo (`PUSH_PROVIDER=expo`), retries with backoff, skips pushes older
  than 1 hour, and revokes tokens Expo reports as `DeviceNotRegistered`.
- Push text is generic and safe on a locked screen ("It's time for your scheduled
  dose"); medicine names, diagnoses and doctor names are never pushed. The
  payload carries ids only.
- Preferences (`appointmentReminders`, `medicationReminders`, `careUpdates`)
  turn **push** off; in-app notifications are always kept. Security alerts
  (password changed) cannot be turned off.
- A push token belongs to one user: if someone else signs in on the phone, the
  token moves to them. "Log out everywhere" and password reset revoke all
  of a user's tokens. The app should call `devices/unregister` before signing out.
- **Background jobs** ([src/jobs/](src/jobs/)): dose reminders, appointment
  reminders (about 24 h and 1 h before), push dispatch and hourly cleanup of
  expired OTPs, old sessions and dead device tokens. They are safe to run on
  several instances at once (conditional updates and unique dedupe keys; tested
  with three parallel workers). Set `JOBS_ENABLED=false` on API-only instances.

## Admin and reporting

The admin web dashboard (plan section 13, a separate React app) uses these APIs.

- **Roles**: `PUT /admin/users/:id/roles` grants or removes `ADMIN` / `SUPPORT`
  with a reason. Admins cannot change their own roles, and the last active admin
  cannot be removed. The user is signed out everywhere so new roles apply at once.
- **Support staff** (`SUPPORT`) reach only `/admin/support/*`. They see the
  requester's contact details and, for disputes, the appointment's time, status
  and fee, never visit reasons, notes or other health data.
- **Support tickets**: users open tickets (optionally about their own
  appointment); privacy requests start at `HIGH`. Staff assign, set
  priority/status, reply, and add internal notes the requester never sees.
  Requesters see staff replies as "Support", without names. Replying to a
  resolved ticket reopens it. The queue is sorted by priority, then by waiting time.
- **Feature flags**: `ai_assistant`, `health_tracking`, `medication_reminders`,
  `support_tickets` switch features off at runtime with a logged reason. Turning
  off `ai_assistant` stops all AI replies within about 10 seconds on every
  instance, without a deploy: the **kill switch for an AI safety incident**.
  Admins can add client-only flags; the apps read them from `GET /config`.
- **AI safety review**: the queue (thumbs-down, emergencies, refusals) shows
  metadata only. Reading an answer and its question needs a written reason, is
  audit-logged, and never shows who the patient is. Reviewers record an outcome.
- **Reports**: `reports/summary` gives counts and rates for a period (sign-ups,
  appointments and completion/no-show/cancellation rates, uploads, prescriptions,
  AI answers by kind and feedback, push delivery, support volume and first-response
  time). `reports/timeseries` gives daily counts for a fixed list of metrics, as
  JSON or CSV. Only aggregates; no names or health content.
- **Appointment monitoring** lists appointments with doctor/patient names and
  timestamps, without visit reasons, notes or cancellation text.

## Two-factor sign-in and privacy

- **Two-factor sign-in (TOTP)** works with any authenticator app (Google
  Authenticator, Microsoft Authenticator, 1Password...). The secret is stored
  encrypted with AES-256-GCM (`DATA_ENCRYPTION_KEY`). Each code works once; a
  code from the previous or next 30 seconds is accepted for clock drift.
- When MFA is on, `POST /auth/login` returns `{ mfaRequired: true, mfaToken }`
  (valid 5 minutes) instead of tokens; the app then calls `POST /auth/mfa/verify`
  with the token and a 6-digit code or a recovery code. Wrong codes count
  towards the same lockout as wrong passwords.
- 10 recovery codes (`ABCD-EF23`) are shown once at enrolment, stored as HMACs,
  single use. Using one sends a security notification. New codes need an
  authenticator code, not a recovery code.
- **Enforcement**: roles in `MFA_REQUIRED_ROLES` (default `ADMIN`) only count
  when the session passed MFA. Refreshing keeps that status. Those users cannot
  turn MFA off. Turning MFA on signs out the user's other sessions.
- **Data export** (`GET /me/export`): the account, profile, appointments,
  issued prescriptions, record list, metrics, reminders, AI chats, notifications
  and support tickets as one JSON file. Secrets, storage ids, doctors' private
  notes and internal support notes are left out. Once per 10 minutes; audit-logged.
- **Account deletion** is a request (password needed) that an admin completes
  or rejects with notes. Completing it:
  - removes identity (name becomes "Deleted user"; email, phone, address and
    emergency contact are cleared; the password becomes unusable; the account is
    `DEACTIVATED`);
  - deletes sessions, devices, MFA, notifications, preferences, AI chats,
    reminders, support tickets and everything the patient reported themselves;
  - revokes consents and record shares;
  - **keeps** appointments, prescriptions, uploaded records and clinician-entered
    data, now attached to the anonymous account, for legal retention.
  Doctor and staff accounts, and patients with upcoming appointments, are
  refused (409) and need manual handling. **How long clinical data is kept, and
  when it is finally erased, is a legal decision still to be made.**

## AI assistant

The assistant gives general health information **only from a knowledge base
that a clinician has reviewed**. It never diagnoses or changes medication.
Each patient message goes through these steps in
[assistant.service.ts](src/modules/ai/assistant.service.ts):

1. **Checks**: patient role, own conversation, AI consent (`POST /ai/consent`,
   versioned), and an hourly limit (`AI_MESSAGES_PER_HOUR`).
2. **Redaction**: emails and 9+ digit numbers (phones, NID) are removed before
   the text is stored or sent anywhere. No profile, record or prescription data
   is sent to the model.
3. **Red flags** ([safety.ts](src/modules/ai/safety.ts)): chest pain,
   breathing trouble, unconsciousness, seizures, stroke signs, heavy bleeding,
   self-harm, poisoning, anaphylaxis, pregnancy emergencies, in English and
   Bangla. A match returns fixed guidance to call **999**; the model is not called.
4. **Retrieval** ([retrieval.ts](src/modules/ai/retrieval.ts)): BM25 over the
   passages of **approved** sources only. A passage is used only if it contains
   at least `AI_MIN_TERM_COVERAGE` of the question's key terms. Nothing relevant
   → "I don't have verified information, please see a doctor"; the model is not called.
5. **Claude** ([provider.ts](src/modules/ai/provider.ts)): `claude-opus-5-5`
   with structured output `{ kind, text, citations[] }`, a cached system prompt,
   and **server-side fallbacks enabled** (`fallbacks: "default"`): if Claude's
   safety classifiers decline, the API retries on a fallback model. A
   `refusal` or cut-off reply is handled, never shown raw.
6. **Output checks**: every citation's quote must appear word for word in the
   cited passage, otherwise it is dropped. An answer with no verified citation
   is **withheld** and replaced by the "see a doctor" reply. A model
   `emergency` reply is replaced by the fixed emergency text.
7. **Storage**: both messages are saved in one transaction with the
   kind, safety status, model, prompt version, retrieved passages, citation
   snapshot, latency and tokens. `ai_audit_events` keeps metadata only, never
   message text. If the model call fails, nothing is stored (502 `AI_UNAVAILABLE`).

Patients can archive or delete a conversation; deletion erases its messages.

**Knowledge base** (admin): `POST /admin/ai/sources` with reviewed text
(`# Heading` lines start sections) → `DRAFT`, split into passages.
`POST /admin/ai/sources/:id/approve` requires `clinicalReviewer` and
`attest: true`; approved text cannot be edited (create a new version).
`retire` removes a source from answers at once; old answers keep their citation snapshot.
`POST /admin/ai/search-preview` shows what a question would retrieve, without calling the model.

**Providers**: `AI_PROVIDER=anthropic` (needs credentials: `ant auth login` on a
dev machine, or `ANTHROPIC_API_KEY` on a server), `fake` (offline, deterministic,
for development and tests; refused in production), or `disabled`.

**Before launch**: a clinician must review the red-flag list and the fixed
replies, and approve the knowledge base content. The knowledge base starts empty.
For semantic search (synonyms, mixed-language questions), the `Retriever`
interface can be backed by a vector database plus an embedding model.

## Security decisions

- Passwords: Argon2id. Lockout for 15 minutes after 5 failed logins.
- Access token: 15-minute HS256 JWT. Every request also checks the session
  in the database, so logout and suspension take effect immediately.
- Refresh token: opaque, rotated on every use, stored only as an HMAC.
  Reusing an old token revokes all of that user's sessions.
  Mobile reads it from the JSON body (keep it in SecureStore); the web admin
  uses the `httpOnly` cookie.
- OTP: 6 digits, HMAC-stored, single use, expiry, attempt limit, resend cooldown.
- Responses do not reveal whether an account exists (login, forgot password),
  with one accepted exception: after 5 wrong passwords the API answers `423`,
  which shows the account exists and lets someone lock it for 15 minutes on
  purpose. The alternative (silent lockout) confuses real users more.
- Audit log for auth, profile and admin actions; IP addresses stored as HMAC.
- Logs redact tokens/passwords and drop query strings.
- Public doctor data never includes email or phone. Only approved doctors are listed.
- Users cannot self-register as ADMIN; admins are created by the seed script.
- Admins (by default) must use two-factor sign-in; see above.
- Sensitive fields (TOTP secrets) are encrypted at rest with AES-256-GCM.
  Production refuses to start without `DATA_ENCRYPTION_KEY`. Changing that key
  makes existing MFA secrets unreadable, so users would need to enrol again.
- Admin views of a user's or an appointment's details are audit-logged.
- AI prompts: patient text cannot open or close the prompt's own tags
  (`<sources>`, `<question>`...), and the system prompt treats it as data.
- `x-request-id` from callers is accepted only if it is short and plain.
- `effect` (a Prisma CLI dependency) is pinned to a fixed version through
  `overrides` in `package.json` (advisory GHSA-7589-6fvf-x4pw). Remove the
  override once Prisma ships the fix itself.
