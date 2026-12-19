import type { CookieOptions, Request, Response } from 'express';
import { AppError } from '../../common/errors/app-error.js';
import { parse } from '../../common/validation/parse.js';
import { uuidParam } from '../../common/validation/common.schema.js';
import { env, isProduction } from '../../config/env.js';
import { requireAuth } from '../../middlewares/authenticate.js';
import * as authService from './auth.service.js';
import * as mfaService from './mfa.service.js';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  mfaDisableSchema,
  mfaEnableSchema,
  mfaRegenerateSchema,
  mfaVerifySchema,
  refreshSchema,
  registerSchema,
  resendOtpSchema,
  resetPasswordSchema,
  verifyOtpSchema,
} from './auth.schema.js';

const REFRESH_COOKIE = 'refresh_token';

// The mobile app keeps the refresh token in SecureStore (from the JSON body).
// The web admin dashboard uses this httpOnly cookie instead.
const refreshCookieOptions: CookieOptions = {
  httpOnly: true,
  secure: isProduction,
  sameSite: 'strict',
  path: '/api/v1/auth',
  maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
};

function ctx(req: Request, deviceInfo?: string) {
  return { ip: req.ip, deviceInfo: deviceInfo ?? req.get('user-agent')?.slice(0, 255) };
}

function sendTokens(res: Response, tokens: { refreshToken: string }, status = 200) {
  res.cookie(REFRESH_COOKIE, tokens.refreshToken, refreshCookieOptions);
  res.status(status).json({ success: true, data: tokens });
}

const GENERIC_OTP_MESSAGE = 'If the account exists, a verification code has been sent';

export async function register(req: Request, res: Response) {
  const body = parse(registerSchema, req.body);
  const result = await authService.register(body, ctx(req));
  res.status(201).json({
    success: true,
    data: { userId: result.userId, verificationSentTo: result.verificationSentTo },
    message: 'Account created. Enter the verification code to activate it',
  });
}

export async function verifyOtp(req: Request, res: Response) {
  const body = parse(verifyOtpSchema, req.body);
  const tokens = await authService.verifyRegistration(body.identifier, body.code, ctx(req, body.deviceInfo));
  sendTokens(res, tokens);
}

export async function resendOtp(req: Request, res: Response) {
  const body = parse(resendOtpSchema, req.body);
  await authService.resendRegistrationOtp(body.identifier);
  res.json({ success: true, message: GENERIC_OTP_MESSAGE });
}

export async function login(req: Request, res: Response) {
  const body = parse(loginSchema, req.body);
  const result = await authService.login(body.identifier, body.password, ctx(req, body.deviceInfo));
  if (result.mfaRequired) {
    res.json({ success: true, data: { mfaRequired: true, mfaToken: result.mfaToken, expiresIn: result.expiresIn } });
    return;
  }
  sendTokens(res, result.tokens);
}

export async function refresh(req: Request, res: Response) {
  const body = parse(refreshSchema, req.body ?? {});
  const token = body.refreshToken ?? (req.cookies?.[REFRESH_COOKIE] as string | undefined);
  if (!token) throw AppError.unauthorized('Refresh token is required', 'REFRESH_INVALID');
  const tokens = await authService.refresh(token, ctx(req));
  sendTokens(res, tokens);
}

export async function logout(req: Request, res: Response) {
  const auth = requireAuth(req);
  await authService.logout(auth.userId, auth.sessionId, ctx(req));
  res.clearCookie(REFRESH_COOKIE, { path: refreshCookieOptions.path });
  res.json({ success: true, message: 'Logged out' });
}

export async function logoutAll(req: Request, res: Response) {
  const auth = requireAuth(req);
  const data = await authService.logoutAll(auth.userId, ctx(req));
  res.clearCookie(REFRESH_COOKIE, { path: refreshCookieOptions.path });
  res.json({ success: true, data });
}

export async function listSessions(req: Request, res: Response) {
  const auth = requireAuth(req);
  res.json({ success: true, data: await authService.listSessions(auth.userId, auth.sessionId) });
}

export async function revokeSession(req: Request, res: Response) {
  const auth = requireAuth(req);
  const { id } = parse(uuidParam, req.params);
  await authService.revokeSession(auth.userId, id, ctx(req));
  res.json({ success: true, message: 'Session revoked' });
}

export async function forgotPassword(req: Request, res: Response) {
  const body = parse(forgotPasswordSchema, req.body);
  await authService.forgotPassword(body.identifier);
  res.json({ success: true, message: GENERIC_OTP_MESSAGE });
}

export async function resetPassword(req: Request, res: Response) {
  const body = parse(resetPasswordSchema, req.body);
  await authService.resetPassword(body.identifier, body.code, body.newPassword, ctx(req));
  res.json({ success: true, message: 'Password updated. Please log in again' });
}

export async function changePassword(req: Request, res: Response) {
  const auth = requireAuth(req);
  const body = parse(changePasswordSchema, req.body);
  await authService.changePassword(auth.userId, auth.sessionId, body.currentPassword, body.newPassword, ctx(req));
  res.json({ success: true, message: 'Password changed. Other devices have been signed out' });
}

export async function me(req: Request, res: Response) {
  const auth = requireAuth(req);
  res.json({ success: true, data: await authService.getMe(auth.userId) });
}

// ---- Two-factor sign-in ----------------------------------------------------

export async function mfaVerify(req: Request, res: Response) {
  const body = parse(mfaVerifySchema, req.body);
  const result = await mfaService.verifyLogin(body.mfaToken, body.code, ctx(req, body.deviceInfo));
  res.cookie(REFRESH_COOKIE, result.tokens.refreshToken, refreshCookieOptions);
  res.json({
    success: true,
    data: { ...result.tokens, ...(result.recoveryCodesRemaining !== undefined ? { recoveryCodesRemaining: result.recoveryCodesRemaining } : {}) },
  });
}

export async function mfaStatus(req: Request, res: Response) {
  const auth = requireAuth(req);
  res.json({ success: true, data: { ...(await mfaService.status(auth.userId)), sessionVerified: auth.mfa } });
}

export async function mfaSetup(req: Request, res: Response) {
  const auth = requireAuth(req);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, data: await mfaService.startSetup(auth.userId) });
}

export async function mfaEnable(req: Request, res: Response) {
  const auth = requireAuth(req);
  const body = parse(mfaEnableSchema, req.body);
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    success: true,
    data: await mfaService.enable(auth.userId, auth.sessionId, body.code, req.ip),
    message: 'Two-factor sign-in is on. Save these recovery codes somewhere safe: they are shown only once',
  });
}

export async function mfaDisable(req: Request, res: Response) {
  const auth = requireAuth(req);
  const body = parse(mfaDisableSchema, req.body);
  res.json({ success: true, data: await mfaService.disable(auth.userId, body.password, body.code, req.ip) });
}

export async function mfaRegenerate(req: Request, res: Response) {
  const auth = requireAuth(req);
  const body = parse(mfaRegenerateSchema, req.body);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, data: await mfaService.regenerateRecoveryCodes(auth.userId, body.code, req.ip) });
}
