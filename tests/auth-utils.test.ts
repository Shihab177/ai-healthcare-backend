import jwt from 'jsonwebtoken';
import { describe, expect, it } from 'vitest';
import { generateOtpCode, hmac, safeEqualHex } from '../src/common/utils/crypto.js';
import { registerSchema } from '../src/modules/auth/auth.schema.js';
import {
  createRefreshToken,
  hashRefreshToken,
  signAccessToken,
  verifyAccessToken,
} from '../src/modules/auth/token.service.js';

describe('access tokens', () => {
  it('round-trips claims', () => {
    const token = signAccessToken({ sub: 'user-1', sid: 'session-1', roles: ['DOCTOR'] });
    expect(verifyAccessToken(token)).toEqual({ sub: 'user-1', sid: 'session-1', roles: ['DOCTOR'] });
  });

  it('rejects a token signed with another secret', () => {
    const forged = jwt.sign({ sid: 's', roles: ['ADMIN'] }, 'some-other-secret-some-other-secret', {
      subject: 'u',
      issuer: 'ai-healthcare-api',
      audience: 'ai-healthcare-clients',
    });
    expect(() => verifyAccessToken(forged)).toThrow(/Invalid access token/);
  });

  it('rejects unknown roles in the payload', () => {
    const token = jwt.sign({ sid: 's', roles: ['SUPERUSER'] }, process.env.JWT_ACCESS_SECRET!, {
      subject: 'u',
      issuer: 'ai-healthcare-api',
      audience: 'ai-healthcare-clients',
    });
    expect(() => verifyAccessToken(token)).toThrow(/Invalid access token/);
  });

  it('rejects alg=none tokens', () => {
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(JSON.stringify({ sub: 'u', sid: 's', roles: ['ADMIN'] })).toString('base64url');
    expect(() => verifyAccessToken(`${header}.${body}.`)).toThrow();
  });
});

describe('refresh tokens', () => {
  it('stores only a hash and the hash is deterministic', () => {
    const { token, tokenHash } = createRefreshToken();
    expect(tokenHash).not.toContain(token);
    expect(tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(hashRefreshToken(token)).toBe(tokenHash);
  });
});

describe('crypto helpers', () => {
  it('generates 6-digit OTP codes', () => {
    for (let i = 0; i < 50; i++) expect(generateOtpCode()).toMatch(/^\d{6}$/);
  });

  it('compares hashes safely', () => {
    expect(safeEqualHex(hmac('a'), hmac('a'))).toBe(true);
    expect(safeEqualHex(hmac('a'), hmac('b'))).toBe(false);
    expect(safeEqualHex(hmac('a'), 'abcd')).toBe(false);
  });
});

describe('register schema', () => {
  const base = { fullName: 'Rahim Uddin', password: 'Str0ngPass', acceptedTermsVersion: '1.0' };

  it('requires email or phone', () => {
    expect(registerSchema.safeParse(base).success).toBe(false);
    expect(registerSchema.safeParse({ ...base, phone: '+8801712345678' }).success).toBe(true);
  });

  it('normalises email and blocks self-registration as admin', () => {
    const ok = registerSchema.parse({ ...base, email: '  Rahim@Example.COM ' });
    expect(ok.email).toBe('rahim@example.com');
    expect(ok.role).toBe('PATIENT');
    expect(registerSchema.safeParse({ ...base, email: 'a@b.com', role: 'ADMIN' }).success).toBe(false);
  });
});
