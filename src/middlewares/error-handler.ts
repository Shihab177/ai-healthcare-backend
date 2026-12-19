import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../common/errors/app-error.js';
import { logger } from '../common/logger/logger.js';
import { isProduction } from '../config/env.js';
import { Prisma } from '../generated/prisma/client.js';

export function notFoundHandler(req: Request, _res: Response, next: NextFunction) {
  next(new AppError(404, 'ROUTE_NOT_FOUND', `Route ${req.method} ${req.path} not found`));
}

// Express recognises error handlers by their four parameters.
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  const error = normalize(err);

  if (error.statusCode >= 500) {
    (req.log ?? logger).error({ err }, 'Unhandled error');
  }

  res.status(error.statusCode).json({
    success: false,
    error: {
      code: error.code,
      message: error.message,
      ...(error.details !== undefined ? { details: error.details } : {}),
    },
  });
}

function normalize(err: unknown): AppError {
  if (err instanceof AppError) return err;

  if (err instanceof ZodError) {
    return new AppError(
      400,
      'VALIDATION_ERROR',
      'Request validation failed',
      err.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    );
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') return AppError.conflict('A record with these details already exists', 'DUPLICATE');
    if (err.code === 'P2025') return AppError.notFound();
    // Deadlock / write conflict between concurrent transactions.
    if (err.code === 'P2034') return AppError.conflict('Another request changed this data. Please try again', 'WRITE_CONFLICT');
  }

  // Malformed JSON body from express.json()
  if (err instanceof SyntaxError && 'body' in err) {
    return AppError.badRequest('Malformed JSON body');
  }

  if (typeof err === 'object' && err !== null && 'type' in err && err.type === 'entity.too.large') {
    return new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
  }

  return new AppError(
    500,
    'INTERNAL_ERROR',
    isProduction ? 'Something went wrong' : err instanceof Error ? err.message : 'Unknown error',
  );
}
