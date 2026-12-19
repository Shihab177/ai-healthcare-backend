/** What the client needs to upload a file straight to storage. */
export interface UploadInstructions {
  method: 'POST';
  url: string;
  /** Form fields to send with the file (multipart/form-data). */
  fields: Record<string, string>;
  /** Name of the multipart field that carries the file. */
  fileField: 'file';
  maxBytes: number;
  expiresAt: string;
}

/**
 * Private object storage. Keys are internal identifiers, never public URLs.
 * Every read by a user goes through a short-lived signed URL.
 */
export interface StorageProvider {
  readonly name: 'local' | 'cloudinary';
  createUpload(key: string, maxBytes: number): UploadInstructions;
  /** Size of the stored object, or null if nothing was uploaded under the key. */
  stat(key: string): Promise<{ sizeBytes: number } | null>;
  read(key: string): Promise<Buffer>;
  downloadUrl(key: string, ext: string, ttlSeconds: number, fileName: string): string;
  remove(key: string): Promise<void>;
}
