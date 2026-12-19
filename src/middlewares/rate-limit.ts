import { rateLimit } from 'express-rate-limit';
import { env, isTest } from '../config/env.js';

const errorBody = {
  success: false,
  error: { code: 'TOO_MANY_REQUESTS', message: 'Too many requests, please try again later' },
};

// In-memory store for now. Switch to a Redis store before running more than
// one instance, otherwise each instance counts separately.
export const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.API_RATE_LIMIT_MAX,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: errorBody,
  skip: () => isTest,
});

/** Stricter limit for login, OTP and password-reset endpoints. */
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.AUTH_RATE_LIMIT_MAX,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: errorBody,
  skip: () => isTest,
});
