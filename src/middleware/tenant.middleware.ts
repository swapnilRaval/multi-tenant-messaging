import { Request, Response, NextFunction } from 'express';
import { BadRequestError } from '../types/errors.js';

declare global {
  namespace Express {
    interface Request {
      tenantId?: string;
    }
  }
}

export function requireTenantId(req: Request, res: Response, next: NextFunction): void {
  const tenantId = req.headers['x-tenant-id'];

  if (!tenantId || typeof tenantId !== 'string' || !tenantId.trim()) {
    return next(new BadRequestError("Missing or empty required header: 'x-tenant-id'"));
  }

  req.tenantId = tenantId.trim();
  next();
}

export function optionalTenantId(req: Request, _res: Response, next: NextFunction): void {
  const tenantId = req.headers['x-tenant-id'];
  if (tenantId && typeof tenantId === 'string' && tenantId.trim()) {
    req.tenantId = tenantId.trim();
  }
  next();
}
