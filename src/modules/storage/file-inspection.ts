import { createHash } from 'node:crypto';
import { env } from '../../config/env.js';

export const ALLOWED_TYPES = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
} as const;

export type AllowedMime = keyof typeof ALLOWED_TYPES;

/**
 * Detects the real type from the file's first bytes. The client's file name
 * and declared MIME type are never trusted.
 */
export function detectType(buf: Buffer): AllowedMime | null {
  if (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  return null;
}

// PDF features that can run code or carry hidden payloads. Medical reports do
// not need them. This is a heuristic (it cannot see inside compressed object
// streams); a real antivirus scanner is still required before launch.
const PDF_ACTIVE_CONTENT = [
  { pattern: /\/JavaScript\b/, label: 'JavaScript' },
  { pattern: /\/JS\b/, label: 'JavaScript' },
  { pattern: /\/Launch\b/, label: 'launch action' },
  { pattern: /\/EmbeddedFiles?\b/, label: 'embedded file' },
  { pattern: /\/RichMedia\b/, label: 'rich media' },
];

export function findPdfActiveContent(buf: Buffer): string | null {
  const text = buf.toString('latin1');
  return PDF_ACTIVE_CONTENT.find((c) => c.pattern.test(text))?.label ?? null;
}

export const sha256 = (buf: Buffer) => createHash('sha256').update(buf).digest('hex');

export type InspectionResult =
  | { ok: true; mimeType: AllowedMime; ext: string; checksum: string; sizeBytes: number; scanned: boolean }
  | { ok: false; reason: string };

/** Content checks plus the configured malware scanner. */
export async function inspectFile(buf: Buffer, maxBytes: number): Promise<InspectionResult> {
  if (buf.length === 0) return { ok: false, reason: 'The file is empty' };
  if (buf.length > maxBytes) return { ok: false, reason: `The file is larger than ${Math.round(maxBytes / 1048576)} MB` };

  const mimeType = detectType(buf);
  if (!mimeType) return { ok: false, reason: 'Only PDF, JPG and PNG files are accepted' };

  if (mimeType === 'application/pdf') {
    const active = findPdfActiveContent(buf);
    if (active) return { ok: false, reason: `PDFs containing ${active} are not accepted` };
  }

  const scanned = await scanForMalware(buf);
  if (!scanned.clean) return { ok: false, reason: 'The file failed the security scan' };

  return { ok: true, mimeType, ext: ALLOWED_TYPES[mimeType], checksum: sha256(buf), sizeBytes: buf.length, scanned: scanned.scanned };
}

/**
 * Antivirus hook. Wire ClamAV (or a provider add-on) here before launch;
 * production refuses to start with MALWARE_SCANNER=none unless
 * ALLOW_UNSCANNED_UPLOADS=true is set explicitly.
 */
async function scanForMalware(_buf: Buffer): Promise<{ clean: boolean; scanned: boolean }> {
  switch (env.MALWARE_SCANNER) {
    case 'none':
      return { clean: true, scanned: false };
  }
}
