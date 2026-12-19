import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CloudinaryStorage } from '../src/modules/storage/cloudinary.storage.js';
import { detectType, findPdfActiveContent, inspectFile } from '../src/modules/storage/file-inspection.js';
import { filePath, signToken, verifyToken } from '../src/modules/storage/local.storage.js';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32), Buffer.from([0xff, 0xd9])]);

describe('file inspection', () => {
  it('detects the real type from content', () => {
    expect(detectType(PDF)).toBe('application/pdf');
    expect(detectType(PNG)).toBe('image/png');
    expect(detectType(JPG)).toBe('image/jpeg');
    expect(detectType(Buffer.from('MZ\x90\x00 this is an exe'))).toBeNull();
    expect(detectType(Buffer.from('<html><script>alert(1)</script>'))).toBeNull();
  });

  it('flags PDFs with active content', () => {
    expect(findPdfActiveContent(PDF)).toBeNull();
    expect(findPdfActiveContent(Buffer.from('%PDF-1.4 << /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >>'))).toBe('JavaScript');
    expect(findPdfActiveContent(Buffer.from('%PDF-1.4 << /S /Launch /F (cmd.exe) >>'))).toBe('launch action');
    expect(findPdfActiveContent(Buffer.from('%PDF-1.4 << /EmbeddedFiles 3 0 R >>'))).toBe('embedded file');
  });

  it('accepts a clean file and computes its checksum', async () => {
    const r = await inspectFile(PNG, 1024);
    expect(r).toMatchObject({ ok: true, mimeType: 'image/png', ext: 'png', sizeBytes: PNG.length });
    if (r.ok) expect(r.checksum).toBe(createHash('sha256').update(PNG).digest('hex'));
  });

  it('rejects empty, oversized and disguised files', async () => {
    expect(await inspectFile(Buffer.alloc(0), 1024)).toMatchObject({ ok: false });
    expect(await inspectFile(PDF, 10)).toMatchObject({ ok: false, reason: expect.stringMatching(/larger/) });
    // An executable renamed to report.pdf is still rejected: the name is never trusted.
    expect(await inspectFile(Buffer.from('MZ fake exe'), 1024)).toMatchObject({ ok: false, reason: expect.stringMatching(/PDF, JPG/) });
  });
});

describe('local dev storage tokens', () => {
  it('round-trips and rejects tampering, wrong op and expiry', () => {
    const token = signToken({ op: 'download', key: 'a/b', exp: Date.now() + 60_000 });
    expect(verifyToken(token, 'download').key).toBe('a/b');
    expect(() => verifyToken(token, 'upload')).toThrow();

    const [body, sig] = token.split('.');
    const forgedBody = Buffer.from(JSON.stringify({ op: 'download', key: 'other/patient', exp: Date.now() + 60_000 })).toString('base64url');
    expect(() => verifyToken(`${forgedBody}.${sig}`, 'download')).toThrow();
    expect(body).toBeTruthy();

    const expired = signToken({ op: 'download', key: 'a/b', exp: Date.now() - 1 });
    expect(() => verifyToken(expired, 'download')).toThrow();
  });

  it('blocks path traversal in storage keys', () => {
    expect(() => filePath('../../etc/passwd')).toThrow();
    expect(() => filePath('a/../../b')).toThrow();
    expect(() => filePath('C:\\Windows')).toThrow();
    expect(filePath('healthcare/records/x/y')).toMatch(/healthcare[\\/]records[\\/]x[\\/]y$/);
  });
});

describe('cloudinary signing', () => {
  const store = new CloudinaryStorage();

  it('signs a private, non-overwriting, format-restricted upload', () => {
    const u = store.createUpload('healthcare/records/p1/r1', 1000);
    expect(u.url).toBe('https://api.cloudinary.com/v1_1/demo-cloud/image/upload');
    expect(u.fields).toMatchObject({ type: 'private', overwrite: 'false', allowed_formats: 'pdf,jpg,png', api_key: '123456789' });

    // Recompute Cloudinary's signature independently: sha1(sorted params + secret).
    const { api_key: _k, signature, ...signed } = u.fields;
    const toSign = Object.keys(signed)
      .sort()
      .map((k) => `${k}=${signed[k]}`)
      .join('&');
    expect(signature).toBe(createHash('sha1').update(toSign + 'test-cloudinary-secret').digest('hex'));
  });

  it('download URLs are signed and expire', () => {
    const url = new URL(store.downloadUrl('healthcare/records/p1/r1', 'pdf', 300));
    expect(url.hostname).toBe('api.cloudinary.com');
    const expiresAt = Number(url.searchParams.get('expires_at'));
    expect(expiresAt).toBeGreaterThan(Date.now() / 1000);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() / 1000 + 301);
    expect(url.searchParams.get('type')).toBe('private');
    expect(url.searchParams.get('signature')).toBeTruthy();
  });
});
