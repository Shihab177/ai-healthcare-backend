# AI Healthcare Application

## Full Product & Technical Development Plan

**Project type:** Advanced AI-powered healthcare mobile application\
**Primary mobile stack:** React Native + Expo + TypeScript\
**Backend:** Node.js + Express.js + TypeScript\
**Database:** MySQL\
**Media storage:** Cloudinary\
**Architecture:** Modular monolith first, with clear service boundaries
for future scaling\
**Target platforms:** Android and iOS\
**Product scope:** Patient app, Doctor mode, Admin web dashboard, AI
healthcare assistant

------------------------------------------------------------------------

# 1. Product Vision

Build a secure, accessible healthcare platform that helps patients
manage health information, communicate with doctors, organize
appointments, understand medical documents, and receive carefully
bounded AI assistance.

The application is an information and care-coordination tool. It must
not claim to diagnose disease, replace a licensed clinician, or
independently prescribe medication. High-risk symptoms should trigger
clear emergency guidance. Clinical decision-support features require
clinical review, validation, monitoring, and jurisdiction-specific
regulatory assessment before release.

## Primary goals

-   Make patient health information easy to organize and access.
-   Help patients discover verified doctors and book consultations.
-   Enable doctors to review patient-submitted records and document
    consultations.
-   Provide explainable AI assistance based on approved medical sources.
-   Support Bangla and English.
-   Protect sensitive medical information through privacy-by-design.
-   Build a maintainable codebase that can grow into a commercial
    product.

# 2. User Roles & Permissions

## Patient

-   Register and manage personal profile.
-   Manage dependants only where legally permitted and with appropriate
    authorization.
-   Add allergies, conditions, medications, and emergency contacts.
-   Upload and view medical documents.
-   Book, reschedule, and cancel appointments.
-   Attend online consultations.
-   Receive prescriptions and follow-up instructions.
-   Use AI health information assistant.
-   Manage consent, privacy, data export, and account deletion requests.

## Doctor

-   Apply for an account and submit credentials.
-   Complete identity and professional verification.
-   Manage specialty, qualifications, clinic details, fees, and
    availability.
-   View assigned/consented patient information.
-   Review uploaded reports.
-   Manage appointments and consultations.
-   Create and sign consultation notes and prescriptions, subject to
    local law.
-   Review AI-generated summaries before relying on them.
-   Maintain an auditable access history.

## Admin / Support

-   Manage users, doctors, clinics, specialties, and verification
    workflow.
-   Manage appointment disputes and support tickets.
-   Configure approved AI knowledge sources and safety rules.
-   View operational analytics.
-   Review audit events and security alerts.
-   Manage content, notifications, and feature flags.
-   Admin access to clinical data must be restricted, justified, logged,
    and audited.

## Clinic / Hospital (future organization role)

-   Manage clinic profile, departments, doctors, schedules, and staff.
-   Manage organization-level appointments and reports.
-   Access only records permitted by patient consent and applicable law.

Implement permissions on the backend. Hiding a button in the mobile UI
is not authorization.

# 3. Mobile Application Modules

## 3.1 Authentication & Onboarding

-   Splash screen and onboarding slides.
-   Phone/email registration and login.
-   OTP verification through a suitable SMS/email provider.
-   Password reset and secure session handling.
-   Optional social sign-in if business requirements justify it.
-   Patient/doctor role selection and doctor verification workflow.
-   Terms, privacy notice, consent capture, and version tracking.
-   Optional MFA for doctors and administrators.
-   Device/session management and logout from other devices.

## 3.2 Patient Profile

-   Personal details and profile photo.
-   Date of birth and optional sex-related clinical fields where needed.
-   Address and emergency contact.
-   Blood group as user-provided information, clearly marked unverified
    unless verified.
-   Allergies, conditions, current medications, and relevant history.
-   Preferred language and accessibility settings.
-   Consent and data-sharing preferences.

Collect only information needed for a defined feature. Do not request
sensitive fields without a clear purpose.

## 3.3 Patient Home Dashboard

-   Greeting and profile completion.
-   Upcoming appointment card.
-   Medication reminders.
-   Recent medical documents.
-   Quick actions: Book doctor, AI assistant, Upload report, My health.
-   Health metrics entered by the patient or imported from an authorized
    source.
-   Notifications and care-plan reminders.
-   Clear source and timestamp for every health metric.

## 3.4 Doctor Discovery

-   Search by name, specialty, clinic, and location.
-   Filters for availability, language, consultation type, and fee.
-   Verified doctor badge with explanation of verification.
-   Doctor profile, qualifications, experience, services, and clinic.
-   Availability calendar and appointment slot selection.
-   Ratings/reviews only with a fair moderation and authenticity policy.

## 3.5 Appointment Management

-   Book, confirm, reschedule, and cancel appointments.
-   In-person or online appointment type.
-   Slot locking and expiry to prevent double booking.
-   Appointment status: requested, confirmed, checked-in, in-progress,
    completed, cancelled, no-show.
-   Time-zone-safe date storage and display.
-   Reminders and cancellation policy.
-   Payment integration only after selecting a supported payment
    provider and defining refund handling.

## 3.6 Consultation

-   Secure consultation room.
-   Video/audio integration through a specialist provider or WebRTC
    infrastructure.
-   Pre-consultation patient notes.
-   Doctor consultation notes.
-   Follow-up plan and next appointment.
-   Connection status and fallback instructions.
-   Do not record calls by default. If recording is ever added, obtain
    explicit consent and meet local legal requirements.

## 3.7 Medical Records

-   Upload PDF, JPG, and PNG files.
-   Organize by type: lab report, imaging report, prescription,
    discharge summary, other.
-   Record date, issuing facility, and document metadata.
-   Preview and download with authorized access.
-   Patient-controlled sharing with a doctor.
-   Revoke sharing where supported.
-   Versioning and audit history.
-   File size/type validation and malware scanning before making files
    available.

## 3.8 Prescriptions & Medication

-   View doctor-issued prescriptions.
-   Medication name, dosage, route, frequency, duration, and
    instructions.
-   Reminder schedule and adherence check-ins.
-   Refill reminders.
-   Medication history.
-   AI must not generate or change a prescription. Only an authorized
    clinician may issue or modify one.

## 3.9 Health Tracking

-   Patient-entered blood pressure, glucose, weight, temperature, pulse,
    and other approved metrics.
-   Trend charts and date filters.
-   Source labels: manual entry, device integration, clinician-entered.
-   Units and reference ranges displayed carefully.
-   Optional Apple Health and Android Health Connect integration after
    permissions and privacy review.
-   Alerts should be conservative, transparent, and clinically reviewed.

## 3.10 Notifications

-   Appointment reminders.
-   Medication reminders.
-   Doctor updates.
-   Report availability.
-   Follow-up reminders.
-   Security and account alerts.
-   Push notifications must not expose diagnosis, medication, or other
    sensitive content on a locked screen by default.

## 3.11 Settings & Help

-   Profile and security settings.
-   Language: Bangla / English.
-   Notification preferences.
-   Consent and data-sharing controls.
-   Privacy policy and terms.
-   Data export and account deletion request.
-   Help center and support ticket.
-   Accessibility: font scaling, screen reader labels, contrast, and
    reduced motion.

# 4. AI Healthcare Features

AI features must be released in stages and use strict safety boundaries.

## 4.1 AI Health Information Assistant

-   Natural-language conversation in Bangla and English.
-   Answers general health-information questions using approved,
    reviewed sources.
-   Shows source references and last-reviewed date where possible.
-   Clearly distinguishes general information from personalized clinical
    advice.
-   Asks clarifying questions when context is insufficient.
-   Advises contacting a clinician when appropriate.
-   Emergency red-flag detection and escalation guidance.
-   Refuses unsafe requests such as self-prescribing or changing
    medication dosage.

## 4.2 Medical RAG (Retrieval-Augmented Generation)

-   Maintain an approved medical knowledge library.
-   Ingest only licensed or otherwise permitted documents.
-   Parse, clean, chunk, and attach source metadata.
-   Generate embeddings and store vectors.
-   Retrieve relevant passages for each question.
-   Use grounded prompts that require citations to retrieved sources.
-   Return "not enough reliable information" when retrieval is weak.
-   Track model version, prompt version, retrieved source IDs, and
    response metadata.
-   Clinical content must be reviewed by qualified medical
    professionals.

**Possible implementation:** MySQL for transactional data; a vector
store such as Qdrant or a supported vector extension/service for
embeddings. Do not force vector search into MySQL if it does not meet
retrieval requirements.

## 4.3 Medical Report Explanation

-   Patient uploads a report.
-   Secure file validation and OCR/text extraction.
-   Extract test name, result, unit, reference interval, and report
    date.
-   Preserve original report and extracted text separately.
-   Show extracted values for patient confirmation.
-   Explain terms in plain Bangla/English.
-   Flag missing units, ambiguous values, or unreadable sections.
-   Never independently diagnose from a report.
-   Encourage clinician review, especially for abnormal or urgent
    findings.

## 4.4 Prescription OCR

-   Extract medicine text, strength, dosage instructions, and duration.
-   Display confidence and source image.
-   Require patient confirmation of extracted text.
-   Do not treat OCR output as a valid prescription.
-   Never infer a missing dose or silently correct ambiguous medicine
    names.

## 4.5 AI Patient Summary for Doctors

-   Summarize consented records, allergies, medication list, and
    relevant history.
-   Cite the underlying record/document and date for each item.
-   Mark missing, conflicting, stale, and patient-reported data.
-   Doctor must review and approve before use in clinical documentation.
-   Never silently write AI output into the official medical record.

## 4.6 Voice Assistant (future phase)

-   Speech-to-text and text-to-speech.
-   Bangla and English support.
-   Explicit microphone permission.
-   User can review transcripts before saving.
-   No voice recording retention by default.
-   Avoid voice-based diagnosis.

## 4.7 AI Safety Requirements

-   Medical disclaimer and scope boundary.
-   Emergency escalation rules reviewed by clinicians.
-   No autonomous diagnosis or prescription.
-   No fabricated citations; show only real retrieved sources.
-   Human review for clinical workflows.
-   Red-team testing for unsafe medical prompts.
-   Model/prompt versioning and incident reporting.
-   Data minimization: do not send unnecessary patient identifiers to an
    AI provider.
-   Vendor data retention and training policies must be reviewed before
    integration.

# 5. Technology Stack

## Mobile

-   React Native
-   Expo (managed workflow initially; use development builds for native
    modules)
-   TypeScript
-   Expo Router
-   React Native Reanimated
-   Gesture Handler
-   React Native Safe Area Context
-   React Native Screens

## UI & Component Packages

Choose a consistent component system rather than mixing many UI
libraries.

**Recommended default:** - React Native Paper for accessible, ready-made
components. - React Native Vector Icons or Expo Vector Icons for
icons. - React Native Reanimated for animations. - React Native SVG for
charts/illustrations where needed. - React Native Skia only for advanced
custom visualizations.

**Alternative:** NativeWind + custom reusable design-system components.
Do not use NativeWind and multiple competing component libraries without
a clear reason.

Suggested UI components: - AppButton, IconButton, AppInput,
PasswordInput. - AppText, AppHeading, AppCard, AppBadge. - AppModal,
BottomSheet, AppDialog. - AppHeader, AppTabBar, AppSearchBar. - Avatar,
DoctorCard, AppointmentCard. - MedicalRecordCard, PrescriptionCard. -
HealthMetricCard, EmptyState, ErrorState. - LoadingSkeleton,
OfflineBanner, Toast. - FormField, DatePickerField, SelectField. -
Accessible chart and metric components.

## Mobile State, Data & Forms

-   TanStack Query: server state, caching, retries, invalidation.
-   Zustand: small client-side state.
-   React Hook Form: forms.
-   Zod: runtime validation.
-   Axios: API client with interceptors and refresh handling.
-   dayjs or date-fns: dates and time formatting.
-   expo-secure-store: secure token storage.
-   AsyncStorage: non-sensitive preferences only.
-   NetInfo: network state.
-   expo-notifications: push/local notifications.
-   expo-image-picker and expo-document-picker: file selection.
-   expo-localization: language/locale.
-   i18next + react-i18next: translations.
-   expo-camera: camera capture when needed.
-   expo-file-system: controlled file handling.
-   expo-linking: deep links.

## Backend

-   Node.js LTS
-   Express.js
-   TypeScript
-   Prisma ORM (MySQL provider)
-   Zod: request validation
-   JWT or secure session strategy
-   Argon2: password hashing
-   Helmet: security headers
-   CORS: allowlisted origins
-   express-rate-limit: request throttling
-   cookie-parser if cookie-based web sessions are used
-   Pino: structured logging
-   Swagger / OpenAPI: API documentation
-   Multer: controlled upload handling
-   Cloudinary SDK: media upload and management
-   In-process background jobs (MySQL-backed, safe on several instances)
-   Socket.IO: realtime events if required
-   Sentry: error monitoring

## Database & Infrastructure

-   MySQL 8.x
-   No Redis: jobs and state live in MySQL; rate limits are in memory per instance
-   Cloudinary for images and approved document media
-   Qdrant or managed vector database for RAG
-   Docker / Docker Compose
-   GitHub Actions for CI
-   Sentry for error monitoring
-   Backup and restore automation

**Cloudinary note:** Medical documents are highly sensitive. Configure
authenticated/private delivery, signed access, strict access controls,
retention policies, and appropriate contractual/privacy review. Do not
put public URLs for private medical files in the database or app. If
Cloudinary's configuration or contractual terms do not satisfy the
required healthcare privacy obligations, use a compliant private
object-storage provider instead. Store Cloudinary `public_id`, resource
type, format, size, checksum, and access metadata---not unrestricted
public access links.

# 6. Suggested Package Installation

Versions should be selected and locked at implementation time based on
the current Expo SDK and React Native compatibility matrix. Install
Expo-native packages using `npx expo install` where instructed by Expo.

## Mobile setup

``` bash
npx create-expo-app@latest mobile
cd mobile

npx expo install expo-router expo-linking expo-constants expo-status-bar
npx expo install react-native-screens react-native-safe-area-context
npx expo install react-native-gesture-handler react-native-reanimated

npx expo install expo-secure-store @react-native-async-storage/async-storage
npx expo install expo-notifications expo-device expo-constants
npx expo install expo-image-picker expo-document-picker expo-file-system
npx expo install expo-localization expo-camera
npx expo install @react-native-community/netinfo

npm install @tanstack/react-query zustand axios
npm install react-hook-form zod @hookform/resolvers
npm install dayjs i18next react-i18next
npm install react-native-paper
npm install @expo/vector-icons
npm install react-native-svg
```

For charts, select one maintained library compatible with the chosen
Expo SDK, and verify accessibility and performance before adopting it.

## Backend setup

``` bash
mkdir backend
cd backend
npm init -y

npm install express cors helmet express-rate-limit
npm install @prisma/client
npm install zod dotenv
npm install argon2 jsonwebtoken
npm install cookie-parser
npm install multer cloudinary
npm install pino pino-http
npm install swagger-ui-express
npm install socket.io
npm install express-async-errors

npm install -D typescript tsx ts-node
npm install -D prisma
npm install -D @types/node @types/express @types/cors
npm install -D @types/jsonwebtoken @types/cookie-parser
npm install -D @types/multer @types/swagger-ui-express
npm install -D eslint prettier
```

Check package maintenance and compatibility before installing. Some
packages may be unnecessary depending on the final implementation.
Prefer native Express 5 async error handling instead of adding an
async-errors helper if the selected Express version handles it.

## Prisma / MySQL

``` bash
npx prisma init
```

Configure the MySQL connection in the environment file, define the
schema, then run:

``` bash
npx prisma migrate dev --name init
npx prisma generate
```

Never commit `.env` files or credentials.

# 7. Backend Architecture

Start with a modular monolith. It is easier to build, test, deploy, and
operate than premature microservices. Each module should have clear
ownership and boundaries so it can be extracted later if justified.

``` text
backend/
├── src/
│   ├── app.ts
│   ├── server.ts
│   ├── config/
│   ├── database/
│   ├── middlewares/
│   ├── common/
│   │   ├── errors/
│   │   ├── logger/
│   │   ├── validation/
│   │   └── utils/
│   ├── modules/
│   │   ├── auth/
│   │   ├── users/
│   │   ├── patients/
│   │   ├── doctors/
│   │   ├── clinics/
│   │   ├── specialties/
│   │   ├── appointments/
│   │   ├── consultations/
│   │   ├── medical-records/
│   │   ├── prescriptions/
│   │   ├── medications/
│   │   ├── health-metrics/
│   │   ├── notifications/
│   │   ├── ai-assistant/
│   │   ├── ai-knowledge/
│   │   ├── payments/
│   │   ├── support/
│   │   └── audit-logs/
│   └── jobs/
├── prisma/
├── tests/
├── uploads-temp/
├── docs/
├── Dockerfile
└── package.json
```

Each module can contain: - `module.routes.ts` - `module.controller.ts` -
`module.service.ts` - `module.repository.ts` (when useful) -
`module.schema.ts` - `module.types.ts` - `module.test.ts`

Keep controllers thin. Business rules belong in services. Validate all
input at the API boundary.

# 8. Database Design (MySQL)

Use UUIDs or carefully designed opaque IDs for externally exposed
records. Use UTC timestamps in storage and convert to the user's time
zone for display. Use foreign keys, indexes, constraints, and
transactions.

## Core tables

### Identity & access

-   `users`: id, email, phone, password_hash, status, created_at,
    updated_at.
-   `roles`: id, name.
-   `user_roles`: user_id, role_id.
-   `refresh_sessions`: id, user_id, token_hash, device_info,
    expires_at, revoked_at.
-   `otp_verifications`: id, destination, purpose, code_hash,
    expires_at, attempts.
-   `doctor_verifications`: id, doctor_id, credential_type, status,
    reviewer_id, reviewed_at.

### Patient

-   `patient_profiles`: user_id, date_of_birth, preferred_language,
    emergency_contact, profile fields.
-   `patient_conditions`: id, patient_id, condition_name, status,
    source, recorded_at.
-   `patient_allergies`: id, patient_id, allergen, reaction, severity,
    source.
-   `patient_medications`: id, patient_id, medication_name, strength,
    instructions, start_date, end_date, status.
-   `patient_consents`: id, patient_id, purpose, granted_to, status,
    granted_at, revoked_at.

### Doctor & clinic

-   `doctor_profiles`: user_id, registration_number, bio, experience,
    consultation_fee, verification_status.
-   `specialties`: id, name, description.
-   `doctor_specialties`: doctor_id, specialty_id.
-   `clinics`: id, name, address, contact, status.
-   `clinic_doctors`: clinic_id, doctor_id, role.

### Appointment & consultation

-   `doctor_availability`: id, doctor_id, weekday, start_time, end_time,
    timezone.
-   `appointment_slots`: id, doctor_id, starts_at, ends_at, status,
    version.
-   `appointments`: id, patient_id, doctor_id, clinic_id, slot_id, type,
    status, reason, created_at.
-   `consultations`: id, appointment_id, started_at, ended_at, status.
-   `consultation_notes`: id, consultation_id, author_id, note,
    created_at.
-   `follow_up_plans`: id, consultation_id, instructions, due_at.

### Medical records

-   `medical_records`: id, patient_id, uploaded_by, record_type, title,
    document_date, storage_provider, storage_public_id, resource_type,
    mime_type, size_bytes, checksum, visibility, created_at.
-   `record_shares`: id, record_id, shared_with_user_id, permission,
    expires_at, revoked_at.
-   `record_extractions`: id, record_id, extraction_status,
    extracted_text, model_version, reviewed_by, reviewed_at.

### Prescription & medication

-   `prescriptions`: id, patient_id, doctor_id, consultation_id, status,
    issued_at.
-   `prescription_items`: id, prescription_id, medicine_name, strength,
    dosage, route, frequency, duration, instructions.
-   `medication_reminders`: id, patient_id, prescription_item_id,
    reminder_time, timezone, enabled.
-   `medication_logs`: id, reminder_id, scheduled_at, status,
    recorded_at.

### Health metrics

-   `health_metrics`: id, patient_id, metric_type, value, unit,
    measured_at, source, notes.
-   Add indexes on `(patient_id, metric_type, measured_at)`.

### AI & knowledge

-   `ai_conversations`: id, patient_id, status, created_at.
-   `ai_messages`: id, conversation_id, role, content, safety_status,
    model_version, created_at.
-   `ai_sources`: id, title, publisher, source_url, license,
    reviewed_by, reviewed_at, version, status.
-   `ai_feedback`: id, message_id, user_id, rating, feedback,
    created_at.
-   `ai_audit_events`: id, user_id, conversation_id, action,
    model_version, metadata, created_at.

Keep embeddings in the chosen vector store and store source identifiers
and metadata in MySQL.

### Platform

-   `notifications`: id, user_id, type, title, body_template, read_at,
    created_at.
-   `device_tokens`: id, user_id, token, platform, last_seen_at,
    revoked_at.
-   `payments`: id, appointment_id, provider, provider_reference,
    amount, currency, status.
-   `audit_logs`: id, actor_id, action, resource_type, resource_id,
    reason, ip_hash, created_at.
-   `support_tickets`: id, user_id, subject, status, priority,
    created_at.

This is a logical starting model, not a final migration. Normalize where
appropriate, define retention rules, and review the schema with security
and clinical stakeholders.

# 9. API Design

Use versioned REST endpoints under `/api/v1`. Return consistent response
and error formats. Use pagination for lists and idempotency keys for
sensitive create/payment operations.

## Authentication

-   `POST /api/v1/auth/register`
-   `POST /api/v1/auth/login`
-   `POST /api/v1/auth/verify-otp`
-   `POST /api/v1/auth/refresh`
-   `POST /api/v1/auth/logout`
-   `POST /api/v1/auth/forgot-password`
-   `POST /api/v1/auth/reset-password`
-   `POST /api/v1/auth/mfa/verify`

## Patient

-   `GET /api/v1/patients/me`
-   `PATCH /api/v1/patients/me`
-   `GET /api/v1/patients/me/medical-summary`
-   `GET /api/v1/patients/me/consents`
-   `POST /api/v1/patients/me/consents`
-   `DELETE /api/v1/patients/me/consents/:id`

## Doctors

-   `GET /api/v1/doctors`
-   `GET /api/v1/doctors/:doctorId`
-   `POST /api/v1/doctors/apply`
-   `PATCH /api/v1/doctors/me`
-   `GET /api/v1/doctors/me/appointments`

## Appointments

-   `GET /api/v1/doctors/:doctorId/availability`
-   `POST /api/v1/appointments`
-   `GET /api/v1/appointments`
-   `GET /api/v1/appointments/:id`
-   `PATCH /api/v1/appointments/:id/reschedule`
-   `POST /api/v1/appointments/:id/cancel`
-   `POST /api/v1/appointments/:id/check-in`

## Medical records

-   `POST /api/v1/medical-records/upload-signature`
-   `POST /api/v1/medical-records`
-   `GET /api/v1/medical-records`
-   `GET /api/v1/medical-records/:id`
-   `POST /api/v1/medical-records/:id/share`
-   `DELETE /api/v1/medical-records/:id/share/:shareId`

## Prescriptions & metrics

-   `GET /api/v1/prescriptions`
-   `GET /api/v1/prescriptions/:id`
-   `POST /api/v1/doctor/consultations/:id/prescriptions`
-   `GET /api/v1/health-metrics`
-   `POST /api/v1/health-metrics`
-   `DELETE /api/v1/health-metrics/:id`

## AI

-   `POST /api/v1/ai/conversations`
-   `GET /api/v1/ai/conversations`
-   `GET /api/v1/ai/conversations/:id/messages`
-   `POST /api/v1/ai/conversations/:id/messages`
-   `POST /api/v1/ai/reports/:recordId/explain`
-   `POST /api/v1/ai/records/:recordId/extract`
-   `POST /api/v1/ai/messages/:id/feedback`

## Admin

-   `GET /api/v1/admin/overview`
-   `GET /api/v1/admin/users`
-   `PATCH /api/v1/admin/users/:id/status`
-   `GET /api/v1/admin/doctors/pending`
-   `POST /api/v1/admin/doctors/:id/verify`
-   `GET /api/v1/admin/audit-logs`

All endpoints require explicit authentication and authorization
policies. A doctor must not access a patient record merely by guessing
its ID. Check consent, assignment, purpose, and access policy on every
request.

# 10. Cloudinary File Upload Workflow

1.  Mobile requests an upload authorization from Express.
2.  Backend authenticates user and checks ownership/permission.
3.  Backend creates a short-lived signed upload configuration or
    performs a controlled server-side upload.
4.  Mobile uploads directly to a restricted Cloudinary resource where
    supported.
5.  Backend verifies the upload result and validates ownership, resource
    type, format, size, and metadata.
6.  Backend stores the Cloudinary public ID and private asset metadata
    in MySQL.
7.  Authorized viewers request a backend-generated short-lived signed
    delivery URL.
8.  Backend logs access and checks consent before issuing the URL.

Requirements: - Allowlist MIME types and file extensions. - Enforce file
size limits. - Do not trust client-provided MIME type. - Use
private/authenticated delivery for medical records. - Keep API secrets
only on the backend. - Never expose permanent public medical-document
URLs. - Consider malware scanning and PDF/image content validation. -
Define deletion and retention workflows.

# 11. Security, Privacy & Compliance

-   HTTPS everywhere.
-   Argon2 password hashing.
-   Short-lived access tokens and rotating refresh sessions, or secure
    server-side sessions.
-   Secure token storage on mobile using SecureStore/Keychain/Keystore.
-   Never store auth tokens in plain AsyncStorage.
-   RBAC plus resource-level authorization.
-   Rate limiting and brute-force protection.
-   OTP expiry, attempt limits, and abuse monitoring.
-   Input validation and output encoding.
-   SQL injection prevention through parameterized ORM queries.
-   File upload restrictions and malware scanning.
-   Secrets management and key rotation.
-   Encryption at rest and in transit.
-   Audit logs for access to sensitive data.
-   Backups with restore testing.
-   Data retention, export, correction, and deletion workflows.
-   Consent records and privacy notices.
-   Vendor security review for Cloudinary, AI, SMS, video, analytics,
    and push providers.
-   Avoid sending patient identifiers to analytics platforms.
-   Security incident response and breach notification process.
-   Independent penetration test before production launch.

Do a legal and privacy assessment for every target country. HIPAA is not
a universal certification and GDPR does not automatically apply to every
product; determine the laws and contractual obligations that actually
apply.

# 12. UI/UX Design System

## Design direction

-   Clean, calm, trustworthy healthcare visual language.
-   Strong readability and accessible contrast.
-   Consistent spacing, typography, iconography, and component states.
-   Avoid overly dense dashboards.
-   Use neutral backgrounds with a restrained healthcare accent palette.
-   Do not communicate critical medical status using color alone.

## Navigation proposal

Patient bottom tabs: 1. Home 2. Doctors 3. AI Assistant 4. Records 5.
Profile

Doctor bottom tabs: 1. Dashboard 2. Appointments 3. Patients 4. Schedule
5. Profile

## Required screens

### Shared

-   Splash
-   Onboarding
-   Login
-   Register
-   OTP verification
-   Forgot password
-   Language selection
-   Notifications
-   Settings
-   Help and privacy

### Patient

-   Home dashboard
-   Profile setup
-   Doctor search
-   Doctor details
-   Appointment calendar
-   Booking confirmation
-   Appointment details
-   Video consultation
-   AI chat
-   AI conversation history
-   Upload medical record
-   Record list and detail
-   Report explanation
-   Prescription list and detail
-   Medication reminders
-   Health metrics
-   Health trends
-   Consent management

### Doctor

-   Doctor onboarding
-   Credential submission
-   Verification status
-   Doctor dashboard
-   Appointment list
-   Patient details
-   Patient medical timeline
-   Consultation workspace
-   Create prescription
-   Availability management
-   Earnings/payment history if applicable

## Component package strategy

-   Use React Native Paper as the main component library.
-   Build a small project-owned design system on top of it.
-   Use Expo Vector Icons for consistent iconography.
-   Use Reanimated only for purposeful transitions.
-   Use bottom-sheet and chart packages only when a screen needs them.
-   Use skeletons, empty states, error states, and offline states
    consistently.
-   Test components on small Android screens, large Android screens, and
    iOS.

# 13. Admin Dashboard

Build a separate web dashboard using React + TypeScript (for example,
Vite + React). It is not necessary to put the admin interface inside the
patient mobile app.

Admin modules: - Overview and operational metrics. - User management. -
Doctor application and credential verification. - Clinic and specialty
management. - Appointment monitoring. - Support ticket management. - AI
knowledge-source management. - AI safety incident review. - Notification
templates. - Audit logs. - Roles and permissions. - Feature flags and
system settings.

Suggested web UI packages: - MUI or Ant Design (choose one). - TanStack
Query. - React Hook Form + Zod. - React Router. - Axios. - Recharts or
another maintained chart library. - MUI Data Grid or a suitable table
package.

# 14. Testing Strategy

## Mobile

-   Unit tests for utilities and business logic.
-   Component tests with React Native Testing Library.
-   Navigation and form validation tests.
-   API integration tests.
-   Offline/reconnection tests.
-   Push notification tests.
-   Accessibility checks.
-   Android and iOS device testing.

## Backend

-   Unit tests for services.
-   Integration tests for API routes.
-   MySQL test database.
-   Authorization and consent tests.
-   Appointment concurrency and double-booking tests.
-   Upload validation tests.
-   Rate-limit and abuse tests.
-   Queue retry and failure tests.
-   Audit log verification.

## AI

-   Clinical expert review of prompts and knowledge sources.
-   Golden test set for Bangla and English.
-   Hallucination and citation verification.
-   Emergency red-flag scenario testing.
-   Unsafe medication/prescription request tests.
-   Prompt injection and data exfiltration tests.
-   Bias and accessibility evaluation.
-   Regression tests for every model/prompt change.
-   Human review workflow testing.

## Release quality gates

-   No critical/high security issues.
-   No unauthorized record access.
-   No unresolved critical clinical safety issues.
-   Tested backup restoration.
-   Crash and performance monitoring enabled.
-   Privacy policy, consent, and support process ready.
-   Store listing and permission declarations reviewed.

# 15. Development Phases & Timeline

Indicative schedule for a small experienced team; adjust after discovery
and clinical/legal review.

  Phase   Work                                                   Estimate
  ------- -------------------------------------------------- ------------
  1       Requirements, user journeys, architecture, Figma     1--2 weeks
  2       Repo setup, design system, auth, roles               1--2 weeks
  3       Patient profile and doctor discovery                    2 weeks
  4       Appointment scheduling and doctor workflow              2 weeks
  5       Medical records, Cloudinary, prescriptions           2--3 weeks
  6       AI assistant and reviewed RAG knowledge base         2--4 weeks
  7       Health tracking and notifications                    1--2 weeks
  8       Admin dashboard and reporting                           2 weeks
  9       Security, QA, clinical review, beta                  2--4 weeks
  10      Store release and production rollout                     1 week

A realistic first production release may take approximately 16--22 weeks
or longer depending on team size, video/payment integrations, clinical
review, and regulatory requirements. Do not shorten clinical validation
or security work to meet a calendar target.

# 16. MVP vs Later Releases

## MVP --- first usable release

-   Patient and doctor authentication.
-   Doctor verification workflow.
-   Patient profile.
-   Doctor search and profile.
-   Appointment booking.
-   Medical record upload and private access.
-   Doctor consultation notes and prescriptions.
-   Basic notifications.
-   AI health information assistant with approved RAG sources,
    citations, and safety boundaries.
-   Admin dashboard.
-   Audit logging and consent management.

## Release 2

-   Video consultation.
-   OCR for reports and prescriptions.
-   AI patient summary with doctor approval.
-   Medication reminders.
-   Health metric charts.
-   Payments and refunds.
-   Clinic organization accounts.

## Release 3

-   Voice assistant.
-   Apple Health / Health Connect.
-   Advanced care plans.
-   More integrations with labs and clinics.
-   Multi-country localization and compliance.
-   Validated clinical decision-support features, if separately
    approved.

# 17. DevOps & Deployment

-   Separate local, staging, and production environments.
-   Dockerize Express backend.
-   Use managed MySQL where possible.
-   No Redis: background jobs run in-process against MySQL.
-   Keep Cloudinary and AI credentials in a secrets manager.
-   CI pipeline: lint, type-check, test, build, dependency audit.
-   Database migration review and backup before production changes.
-   Structured logs with sensitive data redacted.
-   Sentry for crash/error monitoring.
-   Health checks and uptime monitoring.
-   Automated backups and periodic restore drills.
-   Expo EAS Build / Submit or an equivalent signed native build
    pipeline.
-   TestFlight and Google Play internal testing before public release.
-   Rollback plan for backend and mobile releases.

# 18. Environment Variables (example names only)

Backend `.env`:

``` env
NODE_ENV=development
PORT=5000
DATABASE_URL=
JWT_ACCESS_SECRET=
JWT_REFRESH_SECRET=

CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=

AI_PROVIDER_API_KEY=
AI_MODEL=
VECTOR_DATABASE_URL=

FCM_PROJECT_ID=
FCM_SERVICE_ACCOUNT_JSON=

SENTRY_DSN=
```

Mobile public configuration:

``` env
EXPO_PUBLIC_API_URL=
```

Never place database credentials, Cloudinary API secret, AI provider
secret, JWT signing secret, or service-account private keys in the
mobile app or `EXPO_PUBLIC_*` variables. Use placeholders in
documentation, not real secrets.

# 19. Repository & Team Workflow

-   Monorepo with `apps/mobile`, `apps/backend`, `apps/admin`, and
    shared packages.
-   Branches: `main`, `develop`, and short-lived feature branches.
-   Conventional commits.
-   Pull request review required.
-   TypeScript strict mode.
-   ESLint + Prettier.
-   Shared API contracts where practical.
-   OpenAPI documentation.
-   Database migration review.
-   No secrets or real patient data in Git.
-   Use synthetic test data only.
-   Maintain `README.md`, `ARCHITECTURE.md`, `API.md`, `DATABASE.md`,
    `SECURITY.md`, and `DEPLOYMENT.md`.

# 20. Implementation Order --- First 10 Working Steps

1.  Confirm target country, user roles, product boundaries, and MVP
    scope.
2.  Create Figma user flows and design system.
3.  Create the monorepo and initialize React Native Expo + Express
    TypeScript.
4.  Configure MySQL, Prisma, migrations, and seed data.
5.  Implement auth, sessions, role checks, and audit logging.
6.  Build reusable mobile UI components and navigation.
7.  Implement patient and doctor profiles.
8.  Implement doctor discovery and appointment booking with concurrency
    protection.
9.  Implement private Cloudinary document workflow and consent-based
    access.
10. Add the first AI feature only after approved knowledge sources,
    privacy review, and safety tests are ready.

------------------------------------------------------------------------

# Final Technical Recommendation

Use **React Native + Expo + TypeScript** for the mobile app,
**Express.js + TypeScript** for the API, **MySQL + Prisma** for
relational data, and **Cloudinary** for media only when private
medical-file handling meets the required privacy and contractual
standards.

Use **React Native Paper as the primary UI component library**, with a
project-owned design system. Use TanStack Query for server state,
Zustand for local state, React Hook Form + Zod for forms, and Axios for
API communication.

Build a modular monolith first. Prioritize authentication, consent,
role/resource authorization, audit logs, secure medical records, and
reliable appointment workflows before advanced AI. This gives the
project a practical path from a strong portfolio build to a
production-oriented healthcare platform.
