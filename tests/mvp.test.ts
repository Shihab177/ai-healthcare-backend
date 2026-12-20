import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { AI_CONSENT_PURPOSE, AI_CONSENT_VERSION } from '../src/modules/ai/ai.policy.js';
import { createClinicSchema, linkDoctorSchema, updateClinicSchema } from '../src/modules/clinics/clinic.schema.js';
import { bookAppointmentSchema } from '../src/modules/appointments/appointment.schema.js';
import { listDoctorsQuery } from '../src/modules/doctors/doctor.schema.js';
import { TERMS_PURPOSE, TERMS_VERSION, consentState } from '../src/modules/patients/consent.policy.js';
import { grantConsentSchema } from '../src/modules/patients/patient.schema.js';

const app = createApp();

const row = (over: Partial<Parameters<typeof consentState>[0][number]>) => ({
  id: 'c1',
  purpose: TERMS_PURPOSE,
  status: 'GRANTED' as const,
  version: TERMS_VERSION,
  grantedAt: new Date('2026-12-01T00:00:00Z'),
  revokedAt: null,
  ...over,
});

describe('consent state', () => {
  it('lists every purpose, ungranted when there are no rows', () => {
    const state = consentState([]);
    expect(state.map((s) => s.purpose)).toEqual([TERMS_PURPOSE, AI_CONSENT_PURPOSE]);
    expect(state.every((s) => !s.granted && !s.upToDate && s.consentId === null)).toBe(true);
  });

  it('uses the newest grant and flags an outdated version', () => {
    const state = consentState([
      row({ id: 'old', version: '2020-v0', grantedAt: new Date('2025-01-01T00:00:00Z') }),
      row({ id: 'new', version: '2025-v1', grantedAt: new Date('2026-01-01T00:00:00Z') }),
    ]);
    const terms = state.find((s) => s.purpose === TERMS_PURPOSE)!;
    expect(terms).toMatchObject({ granted: true, consentId: 'new', grantedVersion: '2025-v1', upToDate: false, required: true, revocable: false });
  });

  it('ignores revoked rows', () => {
    const state = consentState([row({ purpose: AI_CONSENT_PURPOSE, version: AI_CONSENT_VERSION, status: 'REVOKED', revokedAt: new Date() })]);
    expect(state.find((s) => s.purpose === AI_CONSENT_PURPOSE)!.granted).toBe(false);
  });

  it('marks a current grant as up to date', () => {
    const state = consentState([row({ purpose: AI_CONSENT_PURPOSE, version: AI_CONSENT_VERSION })]);
    expect(state.find((s) => s.purpose === AI_CONSENT_PURPOSE)).toMatchObject({ granted: true, upToDate: true, revocable: true });
  });
});

describe('MVP request validation', () => {
  it('accepts only known consent purposes', () => {
    expect(grantConsentSchema.safeParse({ purpose: AI_CONSENT_PURPOSE, version: AI_CONSENT_VERSION }).success).toBe(true);
    expect(grantConsentSchema.safeParse({ purpose: 'MARKETING', version: 'v1' }).success).toBe(false);
  });

  it('validates clinic input', () => {
    expect(createClinicSchema.safeParse({ name: 'Dhaka Care', city: 'Dhaka', phone: '+8801712345678' }).success).toBe(true);
    expect(createClinicSchema.safeParse({ name: 'X' }).success).toBe(false);
    expect(createClinicSchema.safeParse({ name: 'Dhaka Care', phone: '01712345678' }).success).toBe(false);
    expect(updateClinicSchema.safeParse({}).success).toBe(false);
    expect(updateClinicSchema.safeParse({ status: 'INACTIVE' }).success).toBe(true);
  });

  it('defaults and checks the clinic role', () => {
    expect(linkDoctorSchema.parse({}).role).toBe('CONSULTANT');
    expect(linkDoctorSchema.safeParse({ role: 'head doctor' }).success).toBe(false);
  });

  it('accepts clinic filters in doctor search', () => {
    const q = listDoctorsQuery.parse({ clinicId: '7d1f0b8e-5c1a-4f7e-9a51-2a7c3d9e6b10', city: 'Dhaka' });
    expect(q).toMatchObject({ city: 'Dhaka', page: 1 });
    expect(listDoctorsQuery.safeParse({ clinicId: 'not-a-uuid' }).success).toBe(false);
  });
});

describe('new routes require sign-in', () => {
  it.each([
    ['get', '/api/v1/patients/me/medical-summary'],
    ['get', '/api/v1/patients/me/consents'],
    ['post', '/api/v1/patients/me/consents'],
    ['get', '/api/v1/clinics'],
    ['post', '/api/v1/admin/clinics'],
    ['patch', '/api/v1/specialties/7d1f0b8e-5c1a-4f7e-9a51-2a7c3d9e6b10'],
    ['delete', '/api/v1/specialties/7d1f0b8e-5c1a-4f7e-9a51-2a7c3d9e6b10'],
  ] as const)('%s %s → 401', async (method, path) => {
    const res = await request(app)[method](path);
    expect(res.status).toBe(401);
  });
});

describe('booking a clinic', () => {
  const base = { doctorId: '11111111-1111-4111-8111-111111111111', startsAt: '2027-01-10T10:00:00+06:00' };
  const clinicId = '22222222-2222-4222-8222-222222222222';

  it('accepts a clinic for an in-person visit, and none at all', () => {
    expect(bookAppointmentSchema.safeParse({ ...base, type: 'IN_PERSON', clinicId }).success).toBe(true);
    expect(bookAppointmentSchema.safeParse({ ...base, type: 'IN_PERSON' }).success).toBe(true);
    expect(bookAppointmentSchema.safeParse({ ...base, type: 'ONLINE' }).success).toBe(true);
  });

  it('refuses a clinic for an online visit, and a malformed id', () => {
    const online = bookAppointmentSchema.safeParse({ ...base, type: 'ONLINE', clinicId });
    expect(online.success).toBe(false);
    expect(online.error?.issues[0]?.path).toEqual(['clinicId']);
    expect(bookAppointmentSchema.safeParse({ ...base, type: 'IN_PERSON', clinicId: 'clinic-1' }).success).toBe(false);
  });
});
