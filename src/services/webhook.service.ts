import { prisma } from '../db/prisma.js';
import { validateStatusTransition, MessageStatus } from '../types/state-machine.js';
import { BadRequestError, NotFoundError, ConflictError } from '../types/errors.js';
import { logger } from '../config/logger.js';
import { Prisma } from '@prisma/client';

export interface ProcessWebhookInput {
  eventId: string;
  messageId: string;
  status: MessageStatus;
  occurredAt: Date;
}

export interface ProcessWebhookResult {
  status: 'PROCESSED' | 'IDEMPOTENT_IGNORED' | 'NO_OP';
  eventId: string;
  messageId: string;
  currentStatus: MessageStatus;
  message: string;
}

export class WebhookService {
  /**
   * Processes webhook events from upstream carrier/provider.
   * Ensures:
   * 1. Idempotency on eventId via unique constraint + transaction.
   * 2. Status-transition state machine enforcement (QUEUED -> SENT -> DELIVERED -> READ, anything -> FAILED).
   * 3. Rejection of backwards transitions (409 Conflict).
   * 4. Persistence of event record before acknowledging.
   * 5. 404 for unknown messageId with documented DLQ alternative.
   */
  async processProviderWebhook(input: ProcessWebhookInput): Promise<ProcessWebhookResult> {
    const { eventId, messageId, status, occurredAt } = input;

    try {
      return await prisma.$transaction(async (tx) => {
        const existingEvent = await tx.webhookEvent.findUnique({
          where: { eventId },
        });

        if (existingEvent) {
          logger.info(
            {
              eventId,
              messageId,
              existingStatus: existingEvent.status,
              idempotent: true,
            },
            'Webhook event previously processed. Returning idempotent acknowledgment.'
          );

          const currentMsg = await tx.message.findUnique({
            where: { id: messageId },
          });

          return {
            status: 'IDEMPOTENT_IGNORED',
            eventId,
            messageId,
            currentStatus: currentMsg ? currentMsg.status : existingEvent.status,
            message: 'Duplicate event received; already acknowledged.',
          };
        }

        const message = await tx.message.findUnique({
          where: { id: messageId },
        });

        if (!message) {
          // Alternative unmatched-event / DLQ strategy:
          // In distributed environments where webhook delivery can race ahead of message persistence,
          // unmatched events would typically be pushed to an "unmatched_events" staging table or
          // a Dead Letter Queue (DLQ) / Kafka topic with a short TTL for worker-driven reconciliation.
          // In this synchronous API, we return 404 for unknown message IDs.
          logger.warn(
            { eventId, messageId, status },
            'Webhook event received for non-existent message ID'
          );
          throw new NotFoundError(`Message with id '${messageId}' not found`);
        }

        const transition = validateStatusTransition(message.status, status);

        if (!transition.valid) {
          logger.warn(
            {
              eventId,
              messageId,
              tenantId: message.tenantId,
              fromStatus: message.status,
              toStatus: status,
              reason: transition.reason,
            },
            'Out-of-order or invalid webhook status transition rejected'
          );
          throw new ConflictError(
            transition.reason ||
              `Invalid status transition from '${message.status}' to '${status}'`
          );
        }

        await tx.webhookEvent.create({
          data: {
            eventId,
            messageId,
            status,
            occurredAt,
          },
        });

        if (!transition.isNoOp) {
          await tx.message.update({
            where: { id: messageId },
            data: { status },
          });

          logger.info(
            {
              eventId,
              messageId,
              tenantId: message.tenantId,
              fromStatus: message.status,
              toStatus: status,
            },
            'Message status successfully transitioned'
          );

          return {
            status: 'PROCESSED',
            eventId,
            messageId,
            currentStatus: status,
            message: `Message status transitioned from '${message.status}' to '${status}'`,
          };
        } else {
          logger.info(
            {
              eventId,
              messageId,
              tenantId: message.tenantId,
              currentStatus: message.status,
            },
            'Webhook event received for already-achieved status (no-op)'
          );

          return {
            status: 'NO_OP',
            eventId,
            messageId,
            currentStatus: message.status,
            message: `Message is already at status '${message.status}'; event recorded as no-op.`,
          };
        }
      });
    } catch (err: any) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        logger.info(
          { eventId, messageId },
          'Concurrent duplicate webhook event caught by unique constraint (idempotent)'
        );
        const currentMsg = await prisma.message.findUnique({
          where: { id: messageId },
        });
        return {
          status: 'IDEMPOTENT_IGNORED',
          eventId,
          messageId,
          currentStatus: currentMsg ? currentMsg.status : status,
          message: 'Concurrent duplicate event handled idempotently.',
        };
      }
      throw err;
    }
  }
}

export const webhookService = new WebhookService();
