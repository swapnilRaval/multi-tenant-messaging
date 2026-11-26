import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/db/prisma.js';
import { clearDatabase } from './helpers.js';
import { PrismaClient } from '@prisma/client';

describe('Messaging Platform REST API Integration Tests', () => {
  const app = createApp();

  beforeEach(async () => {
    await clearDatabase();
  });

  afterAll(async () => {
    await clearDatabase();
    await prisma.$disconnect();
  });

  describe('1. Message Creation and Retrieval Surviving "Restart"', () => {
    it('successfully persists a message and retrieves it after an app/connection restart', async () => {
      const payload = {
        tenantId: 'tenant-alpha',
        conversationId: 'conv-001',
        to: '+14155552671',
        text: 'Hello, this is a persistent multi-tenant message!',
      };

      // 1. Post message through API
      const createRes = await request(app)
        .post('/api/v1/messages')
        .send(payload)
        .expect(201);

      expect(createRes.body).toHaveProperty('id');
      expect(createRes.body.tenantId).toBe(payload.tenantId);
      expect(createRes.body.conversationId).toBe(payload.conversationId);
      expect(createRes.body.to).toBe(payload.to);
      expect(createRes.body.text).toBe(payload.text);
      expect(createRes.body.status).toBe('QUEUED');
      expect(createRes.body).toHaveProperty('createdAt');
      expect(createRes.body).toHaveProperty('updatedAt');

      const messageId = createRes.body.id;

      // 2. Simulate server/database restart:
      // Disconnect existing client and spin up a completely fresh app instance with fresh client
      await prisma.$disconnect();
      const restartedPrisma = new PrismaClient();
      const freshApp = createApp();

      // 3. Retrieve the message using fresh instance from the real database
      const fetchRes = await request(freshApp)
        .get(`/api/v1/messages/${messageId}`)
        .set('x-tenant-id', 'tenant-alpha')
        .expect(200);

      expect(fetchRes.body.id).toBe(messageId);
      expect(fetchRes.body.tenantId).toBe('tenant-alpha');
      expect(fetchRes.body.status).toBe('QUEUED');
      expect(fetchRes.body.text).toBe(payload.text);
      expect(fetchRes.body.to).toBe(payload.to);

      // Verify conversation record exists
      const conv = await restartedPrisma.conversation.findUnique({
        where: { id: payload.conversationId },
      });
      expect(conv).not.toBeNull();
      expect(conv?.tenantId).toBe('tenant-alpha');

      await restartedPrisma.$disconnect();
    });
  });

  describe('2. Idempotency on eventId', () => {
    it('handles duplicate eventId webhook with no duplicate effect and identical outcome', async () => {
      // Create initial message
      const msgRes = await request(app)
        .post('/api/v1/messages')
        .send({
          tenantId: 'tenant-test',
          conversationId: 'conv-idempotency',
          to: '+12025550143',
          text: 'Idempotency test message',
        })
        .expect(201);

      const messageId = msgRes.body.id;
      const eventId = 'evt-unique-9999';

      const webhookPayload = {
        eventId,
        messageId,
        status: 'SENT',
        occurredAt: new Date().toISOString(),
      };

      // First webhook call: should process and transition to SENT
      const firstRes = await request(app)
        .post('/api/v1/webhooks/provider')
        .send(webhookPayload)
        .expect(200);

      expect(firstRes.body.status).toBe('PROCESSED');
      expect(firstRes.body.currentStatus).toBe('SENT');

      // Verify DB state
      const msgAfterFirst = await prisma.message.findUnique({ where: { id: messageId } });
      expect(msgAfterFirst?.status).toBe('SENT');

      const eventsCountAfterFirst = await prisma.webhookEvent.count({ where: { eventId } });
      expect(eventsCountAfterFirst).toBe(1);

      // Second webhook call with identical eventId: MUST be idempotent
      const duplicateRes = await request(app)
        .post('/api/v1/webhooks/provider')
        .send(webhookPayload)
        .expect(200);

      expect(duplicateRes.body.status).toBe('IDEMPOTENT_IGNORED');

      // Verify NO duplicate event record was created in the database
      const eventsCountAfterSecond = await prisma.webhookEvent.count({ where: { eventId } });
      expect(eventsCountAfterSecond).toBe(1);

      const msgAfterSecond = await prisma.message.findUnique({ where: { id: messageId } });
      expect(msgAfterSecond?.status).toBe('SENT');
    });
  });

  describe('3. Status-Transition State Machine & Out-of-Order Events', () => {
    it('enforces forward state machine and rejects backwards transitions (e.g. READ then SENT arriving late)', async () => {
      // Create initial message in QUEUED state
      const msgRes = await request(app)
        .post('/api/v1/messages')
        .send({
          tenantId: 'tenant-order',
          conversationId: 'conv-order',
          to: '+15555550199',
          text: 'Order test',
        })
        .expect(201);

      const messageId = msgRes.body.id;

      // 1. Progress to READ directly (e.g., fast read receipt)
      const readEventRes = await request(app)
        .post('/api/v1/webhooks/provider')
        .send({
          eventId: 'evt-read-1',
          messageId,
          status: 'READ',
          occurredAt: new Date().toISOString(),
        })
        .expect(200);

      expect(readEventRes.body.status).toBe('PROCESSED');
      expect(readEventRes.body.currentStatus).toBe('READ');

      // Verify status is now READ
      const currentMsg = await prisma.message.findUnique({ where: { id: messageId } });
      expect(currentMsg?.status).toBe('READ');

      // 2. Out-of-order event arrives: late SENT event
      const lateSentRes = await request(app)
        .post('/api/v1/webhooks/provider')
        .send({
          eventId: 'evt-late-sent-2',
          messageId,
          status: 'SENT',
          occurredAt: new Date().toISOString(),
        })
        .expect(409); // Conflict: backwards transition rejected!

      expect(lateSentRes.body.error).toContain("Invalid backwards status transition from 'READ' to 'SENT'");

      // Verify status did NOT change backwards
      const messageAfterLateSent = await prisma.message.findUnique({ where: { id: messageId } });
      expect(messageAfterLateSent?.status).toBe('READ');

      // Verify the late event was NOT saved into the database
      const lateEventRecord = await prisma.webhookEvent.findUnique({
        where: { eventId: 'evt-late-sent-2' },
      });
      expect(lateEventRecord).toBeNull();
    });

    it('allows transition to FAILED from any non-terminal state and rejects transitions out of FAILED', async () => {
      // Create message
      const msgRes = await request(app)
        .post('/api/v1/messages')
        .send({
          tenantId: 'tenant-failed',
          conversationId: 'conv-failed',
          to: '+15555550188',
          text: 'Failure test',
        })
        .expect(201);

      const messageId = msgRes.body.id;

      // Move to SENT
      await request(app)
        .post('/api/v1/webhooks/provider')
        .send({
          eventId: 'evt-sent-fail',
          messageId,
          status: 'SENT',
          occurredAt: new Date().toISOString(),
        })
        .expect(200);

      // Transition to FAILED: should succeed (anything -> FAILED)
      const failRes = await request(app)
        .post('/api/v1/webhooks/provider')
        .send({
          eventId: 'evt-fail-1',
          messageId,
          status: 'FAILED',
          occurredAt: new Date().toISOString(),
        })
        .expect(200);

      expect(failRes.body.currentStatus).toBe('FAILED');

      // Attempt to transition out of FAILED to DELIVERED: must be rejected
      const outOfFailRes = await request(app)
        .post('/api/v1/webhooks/provider')
        .send({
          eventId: 'evt-after-fail',
          messageId,
          status: 'DELIVERED',
          occurredAt: new Date().toISOString(),
        })
        .expect(409);

      expect(outOfFailRes.body.error).toContain("Cannot transition from terminal state 'FAILED'");
    });
  });

  describe('4. Input Validation & Error Handling (400 not 500)', () => {
    it('returns clean 400 Bad Request for invalid POST /api/v1/messages payloads', async () => {
      // 1. Missing tenantId
      const missingTenant = await request(app)
        .post('/api/v1/messages')
        .send({
          conversationId: 'conv-1',
          to: '+14155552671',
          text: 'Hello',
        })
        .expect(400);

      expect(missingTenant.body.error).toBe('Validation failed');
      expect(missingTenant.body.details).toBeDefined();

      // 2. Empty text
      const emptyText = await request(app)
        .post('/api/v1/messages')
        .send({
          tenantId: 'tenant-1',
          conversationId: 'conv-1',
          to: '+14155552671',
          text: '',
        })
        .expect(400);

      expect(emptyText.body.error).toBe('Validation failed');

      // 3. Text exceeding 4096 characters
      const longText = 'a'.repeat(4097);
      const exceedingText = await request(app)
        .post('/api/v1/messages')
        .send({
          tenantId: 'tenant-1',
          conversationId: 'conv-1',
          to: '+14155552671',
          text: longText,
        })
        .expect(400);

      expect(exceedingText.body.error).toBe('Validation failed');

      // 4. Invalid phone number pattern
      const invalidPhone = await request(app)
        .post('/api/v1/messages')
        .send({
          tenantId: 'tenant-1',
          conversationId: 'conv-1',
          to: 'invalid-phone-abc',
          text: 'Valid text',
        })
        .expect(400);

      expect(invalidPhone.body.error).toBe('Validation failed');
    });

    it('returns clean 400 Bad Request for invalid webhook payloads', async () => {
      // 1. Missing messageId
      const missingMsgId = await request(app)
        .post('/api/v1/webhooks/provider')
        .send({
          eventId: 'evt-1',
          status: 'SENT',
          occurredAt: new Date().toISOString(),
        })
        .expect(400);

      expect(missingMsgId.body.error).toBe('Validation failed');

      // 2. Invalid status enum value
      const invalidStatus = await request(app)
        .post('/api/v1/webhooks/provider')
        .send({
          eventId: 'evt-1',
          messageId: 'b0e7cf86-745a-4b77-84dc-6644f8f485db',
          status: 'UNKNOWN_STATUS',
          occurredAt: new Date().toISOString(),
        })
        .expect(400);

      expect(invalidStatus.body.error).toBe('Validation failed');

      // 3. Invalid date format
      const invalidDate = await request(app)
        .post('/api/v1/webhooks/provider')
        .send({
          eventId: 'evt-1',
          messageId: 'b0e7cf86-745a-4b77-84dc-6644f8f485db',
          status: 'SENT',
          occurredAt: 'not-a-date',
        })
        .expect(400);

      expect(invalidDate.body.error).toBe('Validation failed');
    });

    it('returns 404 for unknown messageId in webhook payload', async () => {
      // Test both UUID and custom string messageId format like 'msg-123' from the spec PDF
      const nonExistentId = 'msg-123';
      const res = await request(app)
        .post('/api/v1/webhooks/provider')
        .send({
          eventId: 'evt-001',
          messageId: nonExistentId,
          status: 'DELIVERED',
          occurredAt: '2026-10-16T08:30:00.000Z',
        })
        .expect(404);

      expect(res.body.error).toContain(`Message with id '${nonExistentId}' not found`);
    });

    it('successfully processes the exact spec example payload', async () => {
      const createRes = await request(app)
        .post('/api/v1/messages')
        .send({
          tenantId: 'tenant-a',
          conversationId: 'conv-100',
          to: '+919876543210',
          text: 'Your Order has shipped',
        })
        .expect(201);

      expect(createRes.body.tenantId).toBe('tenant-a');
      expect(createRes.body.to).toBe('+919876543210');
      expect(createRes.body.text).toBe('Your Order has shipped');
      expect(createRes.body.status).toBe('QUEUED');
      expect(createRes.headers['x-correlation-id']).toBeDefined();

      const messageId = createRes.body.id;

      const webhookRes = await request(app)
        .post('/api/v1/webhooks/provider')
        .send({
          eventId: 'evt-001',
          messageId,
          status: 'DELIVERED',
          occurredAt: '2026-10-16T08:30:00.000Z',
        })
        .expect(200);

      expect(webhookRes.body.status).toBe('PROCESSED');
      expect(webhookRes.body.currentStatus).toBe('DELIVERED');
    });

    it('returns 400 when x-tenant-id header is missing on conversation query', async () => {
      const res = await request(app)
        .get('/api/v1/conversations/conv-123/messages')
        .expect(400);

      expect(res.body.error).toContain("Missing or empty required header: 'x-tenant-id'");
    });
  });

  describe('5. Tenant Isolation', () => {
    it("strictly isolates conversations so Tenant B cannot read Tenant A's conversation", async () => {
      // 1. Tenant A creates conversation and messages
      await request(app)
        .post('/api/v1/messages')
        .send({
          tenantId: 'tenant-a',
          conversationId: 'confidential-chat',
          to: '+14155552671',
          text: "Tenant A's secret strategy",
        })
        .expect(201);

      await request(app)
        .post('/api/v1/messages')
        .send({
          tenantId: 'tenant-a',
          conversationId: 'confidential-chat',
          to: '+14155552671',
          text: "Tenant A's second message",
        })
        .expect(201);

      // 2. Tenant A reads their own conversation: succeeds with 200
      const tenantARes = await request(app)
        .get('/api/v1/conversations/confidential-chat/messages')
        .set('x-tenant-id', 'tenant-a')
        .expect(200);

      expect(tenantARes.body.messages).toHaveLength(2);
      expect(tenantARes.body.messages[0].tenantId).toBe('tenant-a');

      // 3. Tenant B attempts to read Tenant A's conversation: MUST be rejected (403 Forbidden)
      const tenantBRes = await request(app)
        .get('/api/v1/conversations/confidential-chat/messages')
        .set('x-tenant-id', 'tenant-b')
        .expect(403);

      expect(tenantBRes.body.error).toContain('Access denied: conversation');

      // 4. Tenant B attempts to inject a message into Tenant A's conversation: MUST be rejected (403 Forbidden)
      const hijackRes = await request(app)
        .post('/api/v1/messages')
        .send({
          tenantId: 'tenant-b',
          conversationId: 'confidential-chat',
          to: '+14155552671',
          text: 'Malicious injection attempt',
        })
        .expect(403);

      expect(hijackRes.body.error).toContain('belongs to another tenant');
    });
  });

  describe('6. Opaque Cursor-Based Pagination', () => {
    it('paginates conversation messages in stable chronological order', async () => {
      const tenantId = 'tenant-pagination';
      const conversationId = 'conv-pagination-1';

      // Insert 5 messages sequentially
      const createdIds: string[] = [];
      for (let i = 1; i <= 5; i++) {
        const res = await request(app)
          .post('/api/v1/messages')
          .send({
            tenantId,
            conversationId,
            to: '+14155552671',
            text: `Message ${i}`,
          })
          .expect(201);
        createdIds.push(res.body.id);
        // Micro-sleep to ensure distinct timestamps for test stability
        await new Promise((r) => setTimeout(r, 10));
      }

      // Page 1: limit = 2
      const page1 = await request(app)
        .get(`/api/v1/conversations/${conversationId}/messages?limit=2`)
        .set('x-tenant-id', tenantId)
        .expect(200);

      expect(page1.body.messages).toHaveLength(2);
      expect(page1.body.messages[0].id).toBe(createdIds[0]);
      expect(page1.body.messages[1].id).toBe(createdIds[1]);
      expect(page1.body.pagination.hasMore).toBe(true);
      expect(page1.body.pagination.nextCursor).toBeDefined();

      const cursor1 = page1.body.pagination.nextCursor;

      // Page 2: limit = 2 with cursor1
      const page2 = await request(app)
        .get(`/api/v1/conversations/${conversationId}/messages?limit=2&cursor=${cursor1}`)
        .set('x-tenant-id', tenantId)
        .expect(200);

      expect(page2.body.messages).toHaveLength(2);
      expect(page2.body.messages[0].id).toBe(createdIds[2]);
      expect(page2.body.messages[1].id).toBe(createdIds[3]);
      expect(page2.body.pagination.hasMore).toBe(true);

      const cursor2 = page2.body.pagination.nextCursor;

      // Page 3: limit = 2 with cursor2
      const page3 = await request(app)
        .get(`/api/v1/conversations/${conversationId}/messages?limit=2&cursor=${cursor2}`)
        .set('x-tenant-id', tenantId)
        .expect(200);

      expect(page3.body.messages).toHaveLength(1);
      expect(page3.body.messages[0].id).toBe(createdIds[4]);
      expect(page3.body.pagination.hasMore).toBe(false);
      expect(page3.body.pagination.nextCursor).toBeNull();
    });
  });

  describe('7. Health Check Endpoint', () => {
    it('returns 200 with service and DB connectivity check and no secrets exposed', async () => {
      const res = await request(app).get('/health').expect(200);

      expect(res.body.status).toBe('healthy');
      expect(res.body.database).toBe('connected');
      expect(res.body).toHaveProperty('timestamp');
      expect(res.body).toHaveProperty('uptime');

      // Verify no database credentials or internal secrets leaked
      const bodyString = JSON.stringify(res.body);
      expect(bodyString).not.toContain('postgres');
      expect(bodyString).not.toContain('password');
      expect(bodyString).not.toContain('DATABASE_URL');
      expect(bodyString).not.toContain('5432');
    });
  });
});
