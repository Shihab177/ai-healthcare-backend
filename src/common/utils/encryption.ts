import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { env } from '../../config/env.js';

/**
 * Authenticated encryption (AES-256-GCM) for small secrets stored in the
 * database, such as TOTP keys. Output: "v1:<iv>:<tag>:<ciphertext>" (base64url).
 * The version prefix lets a future key be added without breaking old rows.
 */
const VERSION = 'v1';

function key(): Buffer {
  if (env.DATA_ENCRYPTION_KEY) return Buffer.from(env.DATA_ENCRYPTION_KEY, 'base64');
  // Development fallback only: production requires DATA_ENCRYPTION_KEY (env validation).
  return Buffer.from(hkdfSync('sha256', env.HMAC_SECRET, 'ai-healthcare', 'data-encryption-key-v1', 32));
}

export function encryptField(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return [VERSION, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ciphertext.toString('base64url')].join(':');
}

export function decryptField(stored: string): string {
  const [version, iv, tag, ciphertext] = stored.split(':');
  if (version !== VERSION || !iv || !tag || !ciphertext) throw new Error('Unsupported encrypted value');
  const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64url')), decipher.final()]).toString('utf8');
}
