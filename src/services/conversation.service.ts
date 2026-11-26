import { prisma } from '../db/prisma.js';
import { decodeCursor, encodeCursor } from '../utils/cursor.js';
import { decryptMessageText } from '../utils/crypto.js';
import { BadRequestError, NotFoundError, ForbiddenError } from '../types/errors.js';
import { Message } from '@prisma/client';

export interface GetConversationMessagesParams {
  conversationId: string;
  tenantId: string;
  limit?: number;
  cursor?: string;
}

export interface PaginatedMessagesResponse {
  messages: Message[];
  pagination: {
    limit: number;
    nextCursor: string | null;
    hasMore: boolean;
  };
}

export class ConversationService {
  /**
   * Retrieves messages for a conversation with cursor-based pagination.
   * Strictly enforces tenant isolation: returns 404/403 if the conversation belongs to another tenant.
   */
  async getConversationMessages(
    params: GetConversationMessagesParams
  ): Promise<PaginatedMessagesResponse> {
    const { conversationId, tenantId, limit = 20, cursor } = params;

    const validatedLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);

    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
    });

    if (!conversation) {
      throw new NotFoundError(`Conversation '${conversationId}' not found`);
    }

    if (conversation.tenantId !== tenantId) {
      throw new ForbiddenError(`Access denied: conversation '${conversationId}' belongs to another tenant`);
    }

    const whereClause: any = {
      conversationId,
      tenantId,
    };

    if (cursor) {
      const decoded = decodeCursor(cursor);
      whereClause.OR = [
        {
          createdAt: {
            gt: decoded.createdAt,
          },
        },
        {
          createdAt: decoded.createdAt,
          id: {
            gt: decoded.id,
          },
        },
      ];
    }

    const messages = await prisma.message.findMany({
      where: whereClause,
      orderBy: [
        { createdAt: 'asc' },
        { id: 'asc' },
      ],
      take: validatedLimit + 1,
    });

    const hasMore = messages.length > validatedLimit;
    const pageItems = hasMore ? messages.slice(0, validatedLimit) : messages;

    const nextCursor =
      hasMore && pageItems.length > 0
        ? encodeCursor(pageItems[pageItems.length - 1].createdAt, pageItems[pageItems.length - 1].id)
        : null;

    const decryptedMessages = pageItems.map((msg) => ({
      ...msg,
      text: decryptMessageText(msg.text, msg.tenantId),
    }));

    return {
      messages: decryptedMessages,
      pagination: {
        limit: validatedLimit,
        nextCursor,
        hasMore,
      },
    };
  }
}

export const conversationService = new ConversationService();
