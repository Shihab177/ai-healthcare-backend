import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { AppError } from '../../common/errors/app-error.js';
import { hmac, safeEqualHex } from '../../common/utils/crypto.js';
import { env } from '../../config/env.js';
import type { StorageProvider, UploadInstructions } from './storage.types.js';

/**
 * DEVELOPMENT ONLY. Mimics the Cloudinary flow (signed upload, short-lived
 * signed download) using the local disk, so the app works without cloud
 * credentials. Env validation refuses this driver in production.
 */

const root = path.resolve(env.LOCAL_STORAGE_DIR);
const baseUrl = () => env.PUBLIC_API_URL ?? `http://localhost:${env.PORT}`;

interface TokenPayload {
  op: 'upload' | 'download';
  key: string;
  exp: number;
  max?: number;
  name?: string;
}

export function signToken(payload: TokenPayload): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${hmac(`devstorage:${body}`)}`;
}

export function verifyToken(token: string, op: TokenPayload['op']): TokenPayload {
  const [body, sig] = token.split('.');
  if (!body || !sig || !safeEqualHex(sig, hmac(`devstorage:${body}`))) {
    throw AppError.forbidden('Invalid or expired link', 'LINK_INVALID');
  }
  const payload = JSON.parse(Buffer.from(body, 'base64url').toString()) as TokenPayload;
  if (payload.op !== op || payload.exp < Date.now()) {
    throw AppError.forbidden('Invalid or expired link', 'LINK_INVALID');
  }
  return payload;
}

export function filePath(key: string): string {
  if (!/^[a-zA-Z0-9_\-/]+$/.test(key) || key.includes('..')) throw AppError.badRequest('Invalid storage key');
  const resolved = path.resolve(root, key);
  if (!resolved.startsWith(root + path.sep)) throw AppError.badRequest('Invalid storage key');
  return resolved;
}

export class LocalStorage implements StorageProvider {
  readonly name = 'local' as const;

  createUpload(key: string, maxBytes: number): UploadInstructions {
    const exp = Date.now() + 60 * 60 * 1000;
    return {
      method: 'POST',
      url: `${baseUrl()}/api/v1/dev-storage/upload/${signToken({ op: 'upload', key, exp, max: maxBytes })}`,
      fields: {},
      fileField: 'file',
      maxBytes,
      expiresAt: new Date(exp).toISOString(),
    };
  }

  async stat(key: string) {
    try {
      const s = await stat(filePath(key));
      return { sizeBytes: s.size };
    } catch {
      return null;
    }
  }

  read(key: string) {
    return readFile(filePath(key));
  }

  downloadUrl(key: string, ext: string, ttlSeconds: number, fileName: string) {
    const token = signToken({ op: 'download', key, exp: Date.now() + ttlSeconds * 1000, name: `${fileName}.${ext}` });
    return `${baseUrl()}/api/v1/dev-storage/files/${token}`;
  }

  async remove(key: string) {
    await rm(filePath(key), { force: true });
  }

  /** Used by the dev upload route. Refuses to overwrite, like Cloudinary with overwrite=false. */
  async write(key: string, data: Buffer) {
    const target = filePath(key);
    await mkdir(path.dirname(target), { recursive: true });
    try {
      await writeFile(target, data, { flag: 'wx' });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw AppError.conflict('File already uploaded', 'ALREADY_UPLOADED');
      throw err;
    }
  }
}
