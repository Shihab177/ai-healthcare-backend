import type { RoleName } from '../generated/prisma/enums.js';

export interface AuthContext {
  userId: string;
  sessionId: string;
  roles: RoleName[];
  /** True when this session passed a second factor (TOTP or recovery code). */
  mfa: boolean;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}
