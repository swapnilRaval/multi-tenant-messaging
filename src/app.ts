import express, { Express, Request, Response, NextFunction } from 'express';
import cors from 'cors';
import { apiV1Router } from './routes/index.js';
import { healthRouter } from './routes/health.routes.js';
import { requestLogger } from './middleware/logging.middleware.js';
import { errorHandler } from './middleware/error.middleware.js';
import { NotFoundError } from './types/errors.js';

export function createApp(): Express {
  const app = express();

  // Basic security and parsing middleware
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  // Structured request logger with sensitive field redaction
  app.use(requestLogger);

  // Top-level health check endpoint (no secrets exposed)
  app.use('/health', healthRouter);

  // API v1 routes
  app.use('/api/v1', apiV1Router);

  // Fallback 404 handler for unknown routes
  app.use((req: Request, _res: Response, next: NextFunction) => {
    next(new NotFoundError(`Route ${req.method} ${req.originalUrl} not found`));
  });

  // Centralized error handler
  app.use(errorHandler);

  return app;
}

export const app = createApp();
