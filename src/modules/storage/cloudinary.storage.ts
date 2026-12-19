import { v2 as cloudinary } from 'cloudinary';
import { AppError } from '../../common/errors/app-error.js';
import { logger } from '../../common/logger/logger.js';
import { env } from '../../config/env.js';
import type { StorageProvider, UploadInstructions } from './storage.types.js';

/**
 * Cloudinary in "private" delivery mode: originals are reachable only through
 * time-limited signed download URLs created by this backend.
 *
 * Before production: confirm with Cloudinary that the account, contract and
 * data region meet your healthcare privacy obligations (plan section 5).
 */
// PDFs are stored as Cloudinary "image" resources, like JPG and PNG.
const RESOURCE_TYPE = 'image';
const DELIVERY_TYPE = 'private';
const ALLOWED_FORMATS = 'pdf,jpg,png';

export class CloudinaryStorage implements StorageProvider {
  readonly name = 'cloudinary' as const;

  constructor() {
    cloudinary.config({
      cloud_name: env.CLOUDINARY_CLOUD_NAME,
      api_key: env.CLOUDINARY_API_KEY,
      api_secret: env.CLOUDINARY_API_SECRET,
      secure: true,
    });
  }

  createUpload(key: string, maxBytes: number): UploadInstructions {
    const timestamp = Math.floor(Date.now() / 1000);
    // Every parameter here is covered by the signature, so the client cannot
    // change the target, make it public, overwrite files or upload other formats.
    const params = {
      public_id: key,
      timestamp,
      type: DELIVERY_TYPE,
      overwrite: 'false',
      allowed_formats: ALLOWED_FORMATS,
    };
    const signature = cloudinary.utils.api_sign_request(params, env.CLOUDINARY_API_SECRET!);
    return {
      method: 'POST',
      url: `https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/${RESOURCE_TYPE}/upload`,
      fields: { ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])), api_key: env.CLOUDINARY_API_KEY!, signature },
      fileField: 'file',
      maxBytes,
      // Cloudinary rejects signed requests older than one hour.
      expiresAt: new Date((timestamp + 3600) * 1000).toISOString(),
    };
  }

  async stat(key: string) {
    try {
      const res = (await cloudinary.api.resource(key, { type: DELIVERY_TYPE, resource_type: RESOURCE_TYPE })) as {
        bytes: number;
      };
      return { sizeBytes: res.bytes };
    } catch (err) {
      const status = (err as { error?: { http_code?: number } }).error?.http_code;
      if (status === 404) return null;
      logger.error({ err }, 'Cloudinary resource lookup failed');
      throw AppError.serviceUnavailable('File storage is unavailable. Please try again');
    }
  }

  async read(key: string) {
    const res = (await cloudinary.api.resource(key, { type: DELIVERY_TYPE, resource_type: RESOURCE_TYPE })) as {
      format: string;
    };
    const url = this.signedUrl(key, res.format, 60);
    const response = await fetch(url);
    if (!response.ok) throw AppError.serviceUnavailable('Could not read the uploaded file');
    return Buffer.from(await response.arrayBuffer());
  }

  downloadUrl(key: string, ext: string, ttlSeconds: number) {
    return this.signedUrl(key, ext, ttlSeconds);
  }

  async remove(key: string) {
    await cloudinary.uploader.destroy(key, { type: DELIVERY_TYPE, resource_type: RESOURCE_TYPE, invalidate: true });
  }

  private signedUrl(key: string, format: string, ttlSeconds: number) {
    return cloudinary.utils.private_download_url(key, format, {
      type: DELIVERY_TYPE,
      resource_type: RESOURCE_TYPE,
      expires_at: Math.floor(Date.now() / 1000) + ttlSeconds,
    });
  }
}
