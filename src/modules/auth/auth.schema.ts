import { z } from 'zod';
import { emailSchema, passwordSchema, phoneSchema } from '../../common/validation/common.schema.js';

export const registerSchema = z
  .object({
    fullName: z.string().trim().min(2).max(150),
    email: emailSchema.optional(),
    phone: phoneSchema.optional(),
    password: passwordSchema,
    role: z.enum(['PATIENT', 'DOCTOR']).default('PATIENT'),
    acceptedTermsVersion: z.string().trim().min(1).max(20),
  })
  .refine((data) => data.email || data.phone, {
    message: 'Either email or phone is required',
    path: ['email'],
  });

/** An email address or an international phone number. */
export const identifierSchema = z
  .string()
  .trim()
  .min(3)
  .max(255)
  .transform((value) => (value.includes('@') ? value.toLowerCase() : value));

export const otpCodeSchema = z.string().regex(/^\d{6}$/, 'Code must be 6 digits');

export const verifyOtpSchema = z.object({
  identifier: identifierSchema,
  code: otpCodeSchema,
  deviceInfo: z.string().max(255).optional(),
});

export const resendOtpSchema = z.object({ identifier: identifierSchema });

export const loginSchema = z.object({
  identifier: identifierSchema,
  password: z.string().min(1).max(128),
  deviceInfo: z.string().max(255).optional(),
});

export const refreshSchema = z.object({
  refreshToken: z.string().min(10).max(512).optional(),
});

export const forgotPasswordSchema = z.object({ identifier: identifierSchema });

export const resetPasswordSchema = z.object({
  identifier: identifierSchema,
  code: otpCodeSchema,
  newPassword: passwordSchema,
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordSchema,
});

// Six-digit authenticator code, or a recovery code like ABCD-EF23.
const mfaCodeSchema = z.string().trim().min(6).max(16);
const totpCodeSchema = z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code from your authenticator app');

export const mfaVerifySchema = z.object({
  mfaToken: z.string().min(20).max(1024),
  code: mfaCodeSchema,
  deviceInfo: z.string().max(255).optional(),
});
export const mfaEnableSchema = z.object({ code: totpCodeSchema });
export const mfaRegenerateSchema = z.object({ code: totpCodeSchema });
export const mfaDisableSchema = z.object({ password: z.string().min(1).max(128), code: mfaCodeSchema });

export type RegisterInput = z.infer<typeof registerSchema>;
