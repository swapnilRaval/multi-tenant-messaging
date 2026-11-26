import { prisma } from '../db/prisma.js';
import { isValidPhoneNumber } from '../utils/phone.js';
import { BadRequestError, NotFoundError, ForbiddenError } from '../types/errors.js';
import { logger } from '../config/logger.js';
import { encryptMessageText, decryptMessageText } from '../utils/crypto.js';
import { Message, Conversation } from '@prisma/client';

export interface CreateMessageInput {
  tenantId: string;
  conversationId: string;
  to: string;
  text: string;
}

export class MessageService {
  /**
   * Creates a new message in QUEUED state.
   * If the conversation does not exist, it is created and linked to the tenant.
   * If the conversation already exists under a different tenant, access is rejected (403).
   */
  async createMessage(input: CreateMessageInput): Promise<Message> {
    const { tenantId, conversationId, to, text } = input;

    if (!tenantId || typeof tenantId !== 'string' || !tenantId.trim()) {
      throw new BadRequestError('tenantId is required');
    }
    if (!conversationId || typeof conversationId !== 'string' || !conversationId.trim()) {
      throw new BadRequestError('conversationId is required');
    }
    if (!to || typeof to !== 'string' || !isValidPhoneNumber(to)) {
      throw new BadRequestError(
        "Invalid 'to' phone number format. Must follow standard E.164 phone numbering (7-15 digits)."
      );
    }
    if (!text || typeof text !== 'string' || text.trim().length === 0) {
      throw new BadRequestError("'text' must not be empty");
    }
    if (text.length > 4096) {
      throw new BadRequestError("'text' exceeds maximum length limit of 4096 characters");
    }

    return await prisma.$transaction(async (tx) => {
      const existingConv = await tx.conversation.findUnique({
        where: { id: conversationId },
      });

      if (existingConv) {
        if (existingConv.tenantId !== tenantId) {
          throw new ForbiddenError(
            `Conversation '${conversationId}' belongs to another tenant. Cross-tenant message insertion is prohibited.`
          );
        }
      } else {
        await tx.conversation.create({
          data: {
            id: conversationId,
            tenantId,
          },
        });
      }

      const encryptedText = encryptMessageText(text, tenantId);

      const message = await tx.message.create({
        data: {
          tenantId,
          conversationId,
          to,
          text: encryptedText,
          status: 'QUEUED',
        },
      });

      logger.info(
        {
          tenantId,
          conversationId,
          messageId: message.id,
          to,
          textLength: text.length,
          status: message.status,
        },
        'Message created with initial status QUEUED'
      );

      return {
        ...message,
        text,
      };
    });
  }

  /**
   * Retrieves a message by ID.
   * Optionally enforces tenant isolation if tenantId is provided.
   */
  async getMessageById(messageId: string, tenantId?: string) {
    if (!messageId || typeof messageId !== 'string') {
      throw new BadRequestError('Invalid messageId');
    }

    const message = await prisma.message.findUnique({
      where: { id: messageId },
      include: {
        events: {
          orderBy: { occurredAt: 'asc' },
          select: {
            id: true,
            eventId: true,
            status: true,
            occurredAt: true,
            createdAt: true,
          },
        },
      },
    });

    if (!message) {
      throw new NotFoundError(`Message with id '${messageId}' not found`);
    }

    if (tenantId && message.tenantId !== tenantId) {
      throw new ForbiddenError("Access denied: message belongs to another tenant");
    }

    // Decrypt message text using bound tenantId AAD
    return {
      ...message,
      text: decryptMessageText(message.text, message.tenantId),
    };
  }
}

export const messageService = new MessageService();
