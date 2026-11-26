import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { conversationService } from '../services/conversation.service.js';
import { requireTenantId } from '../middleware/tenant.middleware.js';

const router = Router();

const querySchema = z.object({
  limit: z
    .string()
    .optional()
    .transform((val) => (val ? parseInt(val, 10) : 20))
    .refine((val) => !isNaN(val) && val >= 1 && val <= 100, {
      message: 'limit must be an integer between 1 and 100',
    }),
  cursor: z.string().optional(),
});

router.get(
  '/:conversationId/messages',
  requireTenantId,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { conversationId } = req.params;
      const query = querySchema.parse(req.query);

      const result = await conversationService.getConversationMessages({
        conversationId,
        tenantId: req.tenantId!,
        limit: query.limit,
        cursor: query.cursor,
      });

      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }
);

export const conversationsRouter = router;
