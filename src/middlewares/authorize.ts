import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../common/errors/app-error.js';
import { env } from '../config/env.js';
import type { RoleName } from '../generated/prisma/enums.js';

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
    const matching = req.auth.roles.filter((role) => allowed.includes(role));
    if (matching.length === 0) throw AppError.forbidden();
    if (!req.auth.mfa && matching.every((role) => env.MFA_REQUIRED_ROLES.includes(role))) {
      throw AppError.forbidden(
        'Two-factor sign-in is required for this area. Set it up at /api/v1/auth/mfa/setup, or sign in again with your code',
        'MFA_REQUIRED',
      );
    }
    next();
  };
}
