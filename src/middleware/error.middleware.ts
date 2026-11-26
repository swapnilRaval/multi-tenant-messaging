import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../types/errors.js';
import { logger } from '../config/logger.js';

export function errorHandler(
  err: any,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  // Handle Zod validation errors
  if (err instanceof ZodError) {
    logger.warn(
      {
        path: req.path,
        method: req.method,
        errors: err.errors,
      },
      'Validation failure'
    );
    res.status(400).json({
      error: 'Validation failed',
      details: err.errors.map((e) => ({
        field: e.path.join('.'),
        message: e.message,
      })),
    });
    return;
  }

  // Handle SyntaxError (e.g. malformed JSON in request body)
  if (err instanceof SyntaxError && 'status' in err && (err as any).status === 400) {
    logger.warn({ path: req.path, method: req.method }, 'Malformed JSON body');
    res.status(400).json({
      error: 'Malformed JSON payload',
    });
    return;
  }

  // Handle known application errors (4xx / 5xx)
  if (err instanceof AppError) {
    if (err.statusCode < 500) {
      logger.warn(
        {
          path: req.path,
          method: req.method,
          statusCode: err.statusCode,
          error: err.message,
          tenantId: req.tenantId || req.body?.tenantId,
        },
        'Client error handled'
      );
    } else {
      logger.error(
        {
          path: req.path,
          method: req.method,
          statusCode: err.statusCode,
          err,
        },
        'Server error handled'
      );
    }

    res.status(err.statusCode).json({
      error: err.message,
      ...(err.details ? { details: err.details } : {}),
    });
    return;
  }

  // Unexpected internal server errors
  logger.error(
    {
      path: req.path,
      method: req.method,
      errorName: err.name,
      errorMessage: err.message,
      stack: err.stack,
    },
    'Unhandled internal server error'
  );

  res.status(500).json({
    error: 'Internal server error',
  });
}
