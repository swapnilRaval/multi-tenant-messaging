import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { webhookService } from '../services/webhook.service.js';
import { MESSAGE_STATUSES } from '../types/state-machine.js';

const router = Router();

const webhookPayloadSchema = z.object({
  eventId: z
    .string({ required_error: 'eventId is required' })
    .min(1, 'eventId cannot be empty'),
  messageId: z
    .string({ required_error: 'messageId is required' })
    .min(1, 'messageId cannot be empty'),
  status: z.enum(
    MESSAGE_STATUSES.filter((s) => s !== 'QUEUED') as [
      'SENT',
      'DELIVERED',
      'READ',
      'FAILED',
    ],
    {
      required_error: 'status is required',
      invalid_type_error: "status must be one of 'SENT', 'DELIVERED', 'READ', 'FAILED'",
    }
  ),
  occurredAt: z
    .string({ required_error: 'occurredAt is required' })
    .refine((val) => !isNaN(Date.parse(val)), 'occurredAt must be a valid ISO-8601 date string')
    .transform((val) => new Date(val)),
});

router.post('/provider', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const validated = webhookPayloadSchema.parse(req.body);
    const result = await webhookService.processProviderWebhook(validated);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
});

export const webhooksRouter = router;
