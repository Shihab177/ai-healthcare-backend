import { AppError } from '../../common/errors/app-error.js';
import { logger } from '../../common/logger/logger.js';
import { generateOtpCode, hmac, safeEqualHex } from '../../common/utils/crypto.js';
import { env, isProduction } from '../../config/env.js';
import { prisma } from '../../database/prisma.js';
import type { OtpPurpose } from '../../generated/prisma/enums.js';

const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_SENDS_PER_HOUR = 5;

function hashCode(destination: string, purpose: OtpPurpose, code: string) {
  return hmac(`otp:${purpose}:${destination}:${code}`);
}

/**
 * Sends the code to the user. Replace this with an SMS / email provider.
 * In development the code is printed to the server log so you can test.
 */
async function deliverOtp(destination: string, purpose: OtpPurpose, code: string) {
  if (isProduction) {
    // TODO: integrate SMS (e.g. a local BD gateway) and email providers.
    throw AppError.serviceUnavailable('OTP delivery provider is not configured');
  }
  logger.warn({ destination, purpose, otp: code }, 'DEV ONLY: OTP code (not sent anywhere)');
}

export async function issueOtp(destination: string, purpose: OtpPurpose) {
  const now = Date.now();
  const recent = await prisma.otpVerification.findMany({
    where: { destination, purpose, createdAt: { gte: new Date(now - 60 * 60 * 1000) } },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });

  const latest = recent[0];
  if (latest && now - latest.createdAt.getTime() < RESEND_COOLDOWN_MS) {
    throw AppError.tooManyRequests('Please wait a minute before requesting another code');
  }
  if (recent.length >= MAX_SENDS_PER_HOUR) {
    throw AppError.tooManyRequests('Too many codes requested. Try again later');
  }

  const code = generateOtpCode();

  // Only the newest code for a destination + purpose is usable.
  await prisma.$transaction([
    prisma.otpVerification.updateMany({
      where: { destination, purpose, consumedAt: null },
      data: { consumedAt: new Date() },
    }),
    prisma.otpVerification.create({
      data: {
        destination,
        purpose,
        codeHash: hashCode(destination, purpose, code),
        expiresAt: new Date(now + env.OTP_TTL_MINUTES * 60 * 1000),
      },
    }),
  ]);

  await deliverOtp(destination, purpose, code);
}

/** Throws unless the code is correct, unexpired and within attempt limits. */
export async function consumeOtp(destination: string, purpose: OtpPurpose, code: string) {
  const otp = await prisma.otpVerification.findFirst({
    where: { destination, purpose, consumedAt: null },
    orderBy: { createdAt: 'desc' },
  });

  const invalid = AppError.badRequest('Invalid or expired code');

  if (!otp || otp.expiresAt <= new Date()) {
    throw invalid;
  }

  // Take an attempt before comparing, in one conditional update. Checking the
  // count first and incrementing after would let parallel guesses all pass the
  // check, so the attempt limit would not hold. The correct guess uses an
  // attempt too: OTP_MAX_ATTEMPTS is the total number of tries.
  const reserved = await prisma.otpVerification.updateMany({
    where: { id: otp.id, consumedAt: null, attempts: { lt: env.OTP_MAX_ATTEMPTS } },
    data: { attempts: { increment: 1 } },
  });
  if (reserved.count === 0) throw invalid;

  if (!safeEqualHex(otp.codeHash, hashCode(destination, purpose, code))) {
    throw invalid;
  }

  // Conditional update guards against the same code being used twice in parallel.
  const { count } = await prisma.otpVerification.updateMany({
    where: { id: otp.id, consumedAt: null },
    data: { consumedAt: new Date() },
  });
  if (count === 0) throw invalid;
}
