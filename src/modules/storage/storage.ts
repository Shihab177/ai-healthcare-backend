import { env } from '../../config/env.js';
import { CloudinaryStorage } from './cloudinary.storage.js';
import { LocalStorage } from './local.storage.js';
import type { StorageProvider } from './storage.types.js';

let instance: StorageProvider | undefined;

export function storage(): StorageProvider {
  instance ??= env.STORAGE_DRIVER === 'cloudinary' ? new CloudinaryStorage() : new LocalStorage();
  return instance;
}

export const maxUploadBytes = () => Math.floor(env.MAX_UPLOAD_MB * 1024 * 1024);
