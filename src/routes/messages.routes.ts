import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { messageService } from '../services/message.service.js';
import { isValidPhoneNumber } from '../utils/phone.js';
import { optionalTenantId } from '../middleware/tenant.middleware.js';

const router = Router();

const createMessageSchema = z.object({
  tenantId: z
    .string({ required_error: 'tenantId is required' })
    .min(1, 'tenantId cannot be empty')
    .max(255, 'tenantId must be at most 255 characters'),
  conversationId: z
    .string({ required_error: 'conversationId is required' })
    .min(1, 'conversationId cannot be empty')
    .max(255, 'conversationId must be at most 255 characters'),
  to: z
    .string({ required_error: 'to is required' })
    .refine(
      (val) => isValidPhoneNumber(val),
      'to must be a valid phone number (E.164 recommendation, 7-15 digits)'
    ),
  text: z
    .string({ required_error: 'text is required' })
    .min(1, 'text must not be empty')
    .max(4096, 'text must be at most 4096 characters'),
});

router.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const validated = createMessageSchema.parse(req.body);
    const message = await messageService.createMessage(validated);
    res.status(201).json(message);
  } catch (err) {
    next(err);
  }
});

router.get('/:messageId', optionalTenantId, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { messageId } = req.params;
    const message = await messageService.getMessageById(messageId, req.tenantId);
    res.status(200).json(message);
  } catch (err) {
    next(err);
  }
});

export const messagesRouter = router;
