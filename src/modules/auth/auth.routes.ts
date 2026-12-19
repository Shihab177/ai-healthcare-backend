import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { authLimiter } from '../../middlewares/rate-limit.js';
import * as controller from './auth.controller.js';

export const authRouter = Router();

authRouter.post('/register', authLimiter, controller.register);
authRouter.post('/verify-otp', authLimiter, controller.verifyOtp);
authRouter.post('/resend-otp', authLimiter, controller.resendOtp);
authRouter.post('/login', authLimiter, controller.login);
authRouter.post('/refresh', authLimiter, controller.refresh);
authRouter.post('/mfa/verify', authLimiter, controller.mfaVerify);
authRouter.post('/forgot-password', authLimiter, controller.forgotPassword);
authRouter.post('/reset-password', authLimiter, controller.resetPassword);

authRouter.get('/me', authenticate, controller.me);
authRouter.post('/logout', authenticate, controller.logout);
authRouter.post('/logout-all', authenticate, controller.logoutAll);
authRouter.post('/change-password', authenticate, controller.changePassword);
authRouter.get('/sessions', authenticate, controller.listSessions);
authRouter.delete('/sessions/:id', authenticate, controller.revokeSession);

authRouter.get('/mfa/status', authenticate, controller.mfaStatus);
authRouter.post('/mfa/setup', authenticate, controller.mfaSetup);
authRouter.post('/mfa/enable', authLimiter, authenticate, controller.mfaEnable);
authRouter.post('/mfa/disable', authLimiter, authenticate, controller.mfaDisable);
authRouter.post('/mfa/recovery-codes', authLimiter, authenticate, controller.mfaRegenerate);
