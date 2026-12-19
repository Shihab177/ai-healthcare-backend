import { readFile } from 'node:fs/promises';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { AppError } from '../../common/errors/app-error.js';
import { detectType } from './file-inspection.js';
import { filePath, LocalStorage, verifyToken } from './local.storage.js';
import { maxUploadBytes, storage } from './storage.js';

/**
 * DEVELOPMENT ONLY: stands in for Cloudinary's upload and delivery endpoints.
 * Mounted only when STORAGE_DRIVER=local (never in production).
 */
export const devStorageRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maxUploadBytes(), files: 1, fields: 10 },
});

devStorageRouter.post('/upload/:token', (req: Request, res: Response, next) => {
  const payload = verifyToken(String(req.params.token), 'upload');
  upload.single('file')(req, res, async (err: unknown) => {
    try {
      if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'File is too large');
      }
      if (err) throw err;
      if (!req.file) throw AppError.badRequest('Send the file in a multipart field named "file"');
      if (payload.max && req.file.size > payload.max) throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'File is too large');
      await (storage() as LocalStorage).write(payload.key, req.file.buffer);
      res.status(201).json({ success: true, data: { bytes: req.file.size } });
    } catch (e) {
      next(e);
    }
  });
});

devStorageRouter.get('/files/:token', async (req: Request, res: Response) => {
  const payload = verifyToken(String(req.params.token), 'download');
  const data = await readFile(filePath(payload.key)).catch(() => {
    throw AppError.notFound('File');
  });
  res.setHeader('Content-Type', detectType(data) ?? 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${(payload.name ?? 'document').replace(/[^\w.\-]/g, '_')}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(data);
});
