import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../common/errors/app-error.js';
import type { RoleName } from '../generated/prisma/enums.js';

/**
 * Role-based gate. This only checks the role; services must still check
 * resource ownership, consent and assignment for every record they return.
 */
export function authorize(...allowed: RoleName[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth) throw AppError.unauthorized();
    if (!req.auth.roles.some((role) => allowed.includes(role))) {
      throw AppError.forbidden();
    }
    next();
  };
}
