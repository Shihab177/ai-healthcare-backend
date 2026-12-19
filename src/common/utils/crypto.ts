import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env.js';

/** Keyed hash for values we must look up but never store in plain text. */
export function hmac(value: string): string {
  return createHmac('sha256', env.HMAC_SECRET).update(value).digest('hex');
}

export function safeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return left.length === right.length && timingSafeEqual(left, right);
}

export function randomToken(bytes = 48): string {
  return randomBytes(bytes).toString('base64url');
}

export function generateOtpCode(length = 6): string {
  return randomInt(0, 10 ** length)
    .toString()
    .padStart(length, '0');
}

export function hashIp(ip: string | undefined): string | null {
  return ip ? hmac(`ip:${ip}`) : null;
}
