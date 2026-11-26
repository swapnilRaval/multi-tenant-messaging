import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/db/prisma.js';
import { clearDatabase } from './helpers.js';
import { encryptMessageText, decryptMessageText } from '../src/utils/crypto.js';

describe('Message Field Encryption & Privacy Tests (AES-256-GCM)', () => {
  const app = createApp();

  beforeEach(async () => {
    await clearDatabase();
  });

  afterAll(async () => {
    await clearDatabase();
    await prisma.$disconnect();
  });

  it('correctly encrypts and decrypts message text using AES-256-GCM', () => {
    const plainText = 'Confidential financial transaction details';
    const tenantId = 'tenant-bank-1';

    const encrypted = encryptMessageText(plainText, tenantId);

    // Format must be iv:tag:ciphertext
    const parts = encrypted.split(':');
    expect(parts).toHaveLength(3);
    expect(encrypted).not.toContain(plainText);

    // Decrypt with valid tenantId
    const decrypted = decryptMessageText(encrypted, tenantId);
    expect(decrypted).toBe(plainText);
  });

  it('fails decryption when tenantId does not match (cryptographic AAD binding)', () => {
    const plainText = 'Tenant A secret payload';
    const encrypted = encryptMessageText(plainText, 'tenant-a');

    // Attempting to decrypt Tenant A ciphertext with Tenant B context must fail
    expect(() => {
      decryptMessageText(encrypted, 'tenant-b');
    }).toThrow();
  });

  it('fails decryption when ciphertext is tampered with (GCM authentication tag check)', () => {
    const plainText = 'Untampered payload';
    const tenantId = 'tenant-secure';

    const encrypted = encryptMessageText(plainText, tenantId);
    const [iv, tag, ciphertext] = encrypted.split(':');

    // Tamper with one character of the ciphertext
    const tamperedCiphertext =
      ciphertext.charAt(0) === 'A' ? 'B' + ciphertext.slice(1) : 'A' + ciphertext.slice(1);
    const tamperedPayload = `${iv}:${tag}:${tamperedCiphertext}`;

    expect(() => {
      decryptMessageText(tamperedPayload, tenantId);
    }).toThrow();
  });

  it('persists encrypted ciphertext in PostgreSQL while returning plaintext to the tenant over API', async () => {
    const plainText = 'Top secret patient health information #49821';
    const tenantId = 'tenant-healthcare';
    const conversationId = 'conv-medical-01';

    // 1. Post message via API
    const res = await request(app)
      .post('/api/v1/messages')
      .send({
        tenantId,
        conversationId,
        to: '+14155552671',
        text: plainText,
      })
      .expect(201);

    const messageId = res.body.id;

    // The API response returns the plaintext to the authorized caller
    expect(res.body.text).toBe(plainText);

    // 2. Direct database inspection: query PostgreSQL raw table row
    const rawDbRow = await prisma.message.findUnique({
      where: { id: messageId },
    });

    expect(rawDbRow).not.toBeNull();
    // Raw database column MUST NOT contain plaintext!
    expect(rawDbRow!.text).not.toContain(plainText);
    expect(rawDbRow!.text).not.toContain('Top secret');
    // Must be in serialized encrypted format "iv:tag:ciphertext"
    const parts = rawDbRow!.text.split(':');
    expect(parts).toHaveLength(3);

    // 3. GET /api/v1/messages/:messageId returns decrypted plaintext
    const fetchRes = await request(app)
      .get(`/api/v1/messages/${messageId}`)
      .set('x-tenant-id', tenantId)
      .expect(200);

    expect(fetchRes.body.text).toBe(plainText);

    // 4. GET /api/v1/conversations/:id/messages returns decrypted plaintext
    const convRes = await request(app)
      .get(`/api/v1/conversations/${conversationId}/messages`)
      .set('x-tenant-id', tenantId)
      .expect(200);

    expect(convRes.body.messages).toHaveLength(1);
    expect(convRes.body.messages[0].text).toBe(plainText);
  });
});
