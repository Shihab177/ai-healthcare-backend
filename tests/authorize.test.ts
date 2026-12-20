import { describe, expect, it } from 'vitest';
import { actsAs, authorize } from '../src/middlewares/authorize.js';
import type { AuthContext } from '../src/types/express.js';

// Test env uses the default MFA_REQUIRED_ROLES=ADMIN.
const auth = (roles: AuthContext['roles'], mfa: boolean): AuthContext => ({ userId: 'u1', sessionId: 's1', roles, mfa });

function runAuthorize(a: AuthContext, ...allowed: AuthContext['roles']) {
  let error: unknown;
  let passed = false;
  try {
    authorize(...allowed)({ auth: a } as never, {} as never, () => (passed = true));
  } catch (e) {
    error = e;
  }
  return { passed, code: (error as { code?: string } | undefined)?.code };
}

describe('actsAs', () => {
  it('needs MFA for an MFA-required role', () => {
    expect(actsAs(auth(['ADMIN'], false), 'ADMIN')).toBe(false);
    expect(actsAs(auth(['ADMIN'], true), 'ADMIN')).toBe(true);
  });

  it('does not need MFA for other roles', () => {
    expect(actsAs(auth(['DOCTOR'], false), 'DOCTOR')).toBe(true);
  });

  it('is false for a role the user does not hold', () => {
    expect(actsAs(auth(['PATIENT'], true), 'ADMIN')).toBe(false);
  });
});

describe('authorize', () => {
  it('blocks an admin session without MFA', () => {
    expect(runAuthorize(auth(['ADMIN'], false), 'ADMIN')).toEqual({ passed: false, code: 'MFA_REQUIRED' });
  });

  it('lets an admin with MFA in', () => {
    expect(runAuthorize(auth(['ADMIN'], true), 'ADMIN').passed).toBe(true);
  });

  it('lets a user in through another allowed role that needs no MFA', () => {
    expect(runAuthorize(auth(['ADMIN', 'SUPPORT'], false), 'ADMIN', 'SUPPORT').passed).toBe(true);
  });

  it('forbids a role that is not allowed', () => {
    expect(runAuthorize(auth(['PATIENT'], true), 'ADMIN')).toEqual({ passed: false, code: 'FORBIDDEN' });
  });
});
