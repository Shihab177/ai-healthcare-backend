import type { RoleName } from '../generated/prisma/enums.js';

export interface AuthContext {
  userId: string;
  sessionId: string;
  roles: RoleName[];
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}
