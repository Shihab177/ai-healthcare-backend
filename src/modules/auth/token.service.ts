import jwt from 'jsonwebtoken';
import { AppError } from '../../common/errors/app-error.js';
import { hmac, randomToken } from '../../common/utils/crypto.js';
import { env } from '../../config/env.js';
import { RoleName } from '../../generated/prisma/enums.js';

const ISSUER = 'ai-healthcare-api';
const AUDIENCE = 'ai-healthcare-clients';

export interface AccessTokenClaims {
  sub: string;
  sid: string;
  roles: RoleName[];
}

export function signAccessToken(claims: AccessTokenClaims): string {
  return jwt.sign({ sid: claims.sid, roles: claims.roles }, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    subject: claims.sub,
    issuer: ISSUER,
    audience: AUDIENCE,
    expiresIn: env.JWT_ACCESS_TTL_SECONDS,
  });
}

export function verifyAccessToken(token: string): AccessTokenClaims {
  let payload: jwt.JwtPayload | string;
  try {
    payload = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      algorithms: ['HS256'],
      issuer: ISSUER,
      audience: AUDIENCE,
    });
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      throw AppError.unauthorized('Access token expired', 'TOKEN_EXPIRED');
    }
    throw AppError.unauthorized('Invalid access token', 'TOKEN_INVALID');
  }

  const validRoles = new Set<string>(Object.values(RoleName));
  if (
    typeof payload === 'string' ||
    typeof payload.sub !== 'string' ||
    typeof payload.sid !== 'string' ||
    !Array.isArray(payload.roles) ||
    !payload.roles.every((role: unknown) => typeof role === 'string' && validRoles.has(role))
  ) {
    throw AppError.unauthorized('Invalid access token', 'TOKEN_INVALID');
  }

  return { sub: payload.sub, sid: payload.sid, roles: payload.roles as RoleName[] };
}

/**
 * Opaque random refresh token. Only an HMAC of it is stored, so a database
 * leak does not reveal usable tokens.
 */
export function createRefreshToken() {
  const token = randomToken();
  return { token, tokenHash: hashRefreshToken(token) };
}

export function hashRefreshToken(token: string): string {
  return hmac(`refresh:${token}`);
}
