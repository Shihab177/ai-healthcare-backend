import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../common/errors/app-error.js';
import { env } from '../config/env.js';
import type { RoleName } from '../generated/prisma/enums.js';
import type { AuthContext } from '../types/express.js';

/**
 * Whether the session may act with this role. A role listed in
 * MFA_REQUIRED_ROLES counts only when the session passed a second factor.
 * Services that branch on roles (instead of using `authorize`) must use this,
 * never `auth.roles.includes(...)`, or they skip the MFA requirement.
 */
export function actsAs(auth: AuthContext, role: RoleName): boolean {
  return auth.roles.includes(role) && (auth.mfa || !env.MFA_REQUIRED_ROLES.includes(role));
}

/**
 * Role-based gate. This only checks the role; services must still check
 * resource ownership, consent and assignment for every record they return.
 *
 * Roles listed in MFA_REQUIRED_ROLES only count when the session passed a
 * second factor. A user who also holds another allowed role that does not
 * need MFA gets in through that role.
 */
export function authorize(...allowed: RoleName[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth) throw AppError.unauthorized();
    const auth = req.auth;
    const matching = auth.roles.filter((role) => allowed.includes(role));
    if (matching.length === 0) throw AppError.forbidden();
    if (!matching.some((role) => actsAs(auth, role))) {
      throw AppError.forbidden(
        'Two-factor sign-in is required for this area. Set it up at /api/v1/auth/mfa/setup, or sign in again with your code',
        'MFA_REQUIRED',
      );
    }
    next();
  };
}
