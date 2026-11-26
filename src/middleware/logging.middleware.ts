import { Request, Response, NextFunction } from 'express';
import { logger } from '../config/logger.js';
import crypto from 'crypto';

export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const startTime = Date.now();
  const correlationId =
    (req.headers['x-correlation-id'] as string) ||
    (req.headers['x-request-id'] as string) ||
    crypto.randomUUID();

  res.setHeader('x-correlation-id', correlationId);

  const safeBody = req.body ? { ...req.body } : undefined;
  if (safeBody && typeof safeBody === 'object') {
    if ('text' in safeBody) {
      safeBody.textLength = typeof safeBody.text === 'string' ? safeBody.text.length : undefined;
      delete safeBody.text;
    }
  }

  const tenantId = (req.headers['x-tenant-id'] as string) || req.body?.tenantId;

  logger.info(
    {
      correlationId,
      method: req.method,
      url: req.originalUrl,
      tenantId,
      body: safeBody,
    },
    'Incoming request'
  );

  res.on('finish', () => {
    const duration = Date.now() - startTime;
    logger.info(
      {
        correlationId,
        method: req.method,
        url: req.originalUrl,
        statusCode: res.statusCode,
        durationMs: duration,
        tenantId,
      },
      'Request completed'
    );
  });

  next();
}
