import { Router, Request, Response } from 'express';
import { prisma } from '../db/prisma.js';
import { logger } from '../config/logger.js';

const router = Router();

router.get('/', async (_req: Request, res: Response) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.status(200).json({
      status: 'healthy',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      database: 'connected',
    });
  } catch (err: any) {
    logger.error({ err }, 'Health check failed to communicate with PostgreSQL');
    res.status(503).json({
      status: 'unhealthy',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      database: 'disconnected',
    });
  }
});

export const healthRouter = router;
