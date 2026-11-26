# Multi-Tenant Messaging Service

A REST API for a multi-tenant messaging platform built with Node.js, Express, TypeScript, and PostgreSQL (Prisma ORM).

## Setup & Running

### Prerequisites
- Node.js 18+
- PostgreSQL 14+ (or Docker)

### Local Setup
1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy environment file:
   ```bash
   cp .env.example .env
   ```
3. Run migrations:
   ```bash
   npx prisma migrate dev
   ```
4. Start development server:
   ```bash
   npm run dev
   ```
   Or build and run:
   ```bash
   npm run build
   npm start
   ```

### Running with Docker Compose
To run both PostgreSQL and the API container:
```bash
docker compose up --build
```
The API will be available at `http://localhost:3000`.

### Running Tests
Automated tests are written with Vitest and execute against PostgreSQL:
```bash
npm test
```
This tests:
- Message creation and retrieval surviving process restart
- Idempotent provider webhooks (duplicate `eventId` produces no duplicate effect)
- State machine transition rules (rejecting out-of-order/backwards events like READ -> SENT)
- Input validation returning 400 Bad Request
- Tenant isolation (Tenant B cannot read or post to Tenant A's conversation)
- Opaque cursor pagination in chronological order
- Health check without leaking credentials
- Field-level AES-256-GCM encryption in the database

Postman collection is also available in `postman_collection.json`.

---

## API Endpoints

### 1. Health Check
```bash
curl -X GET http://localhost:3000/health
```
Response:
```json
{
  "status": "healthy",
  "uptime": 14.2,
  "timestamp": "2026-11-26T09:30:00.000Z",
  "database": "connected"
}
```

### 2. Create Message
```bash
curl -X POST http://localhost:3000/api/v1/messages \
  -H "Content-Type: application/json" \
  -d '{
    "tenantId": "tenant-a",
    "conversationId": "conv-100",
    "to": "+919876543210",
    "text": "Your Order has shipped"
  }'
```
Response (`201 Created`):
```json
{
  "id": "e7b0a3c2-1234-4567-89ab-cdef01234567",
  "tenantId": "tenant-a",
  "conversationId": "conv-100",
  "to": "+919876543210",
  "text": "Your Order has shipped",
  "status": "QUEUED",
  "createdAt": "2026-11-26T09:30:00.000Z",
  "updatedAt": "2026-11-26T09:30:00.000Z"
}
```

### 3. Get Message Details
```bash
curl -X GET http://localhost:3000/api/v1/messages/e7b0a3c2-1234-4567-89ab-cdef01234567 \
  -H "x-tenant-id: tenant-a"
```
Response:
```json
{
  "id": "e7b0a3c2-1234-4567-89ab-cdef01234567",
  "tenantId": "tenant-a",
  "conversationId": "conv-100",
  "to": "+919876543210",
  "text": "Your Order has shipped",
  "status": "DELIVERED",
  "createdAt": "2026-11-26T09:30:00.000Z",
  "updatedAt": "2026-11-26T09:30:05.000Z",
  "events": [
    {
      "id": "evt-id-1",
      "eventId": "evt-001",
      "status": "DELIVERED",
      "occurredAt": "2026-10-16T08:30:00.000Z",
      "createdAt": "2026-11-26T09:30:05.000Z"
    }
  ]
}
```

### 4. Get Conversation Messages (Cursor Pagination)
Requires `x-tenant-id` header to enforce tenant isolation.
```bash
curl -X GET "http://localhost:3000/api/v1/conversations/conv-100/messages?limit=2" \
  -H "x-tenant-id: tenant-a"
```
Response:
```json
{
  "messages": [
    {
      "id": "msg-uuid-1",
      "tenantId": "tenant-a",
      "conversationId": "conv-100",
      "to": "+919876543210",
      "text": "First message",
      "status": "DELIVERED",
      "createdAt": "2026-11-26T09:30:00.000Z",
      "updatedAt": "2026-11-26T09:30:00.000Z"
    }
  ],
  "pagination": {
    "limit": 2,
    "nextCursor": "eyJjcmVhdGVkQXQiOiIyMDI2LTExLTI2VDA5OjMwOjAwLjAwMFoiLCJpZCI6Im1zZy11dWlkLTEifQ",
    "hasMore": false
  }
}
```

To fetch the next page, pass `cursor`:
```bash
curl -X GET "http://localhost:3000/api/v1/conversations/conv-100/messages?limit=2&cursor=<nextCursor>" \
  -H "x-tenant-id: tenant-a"
```

### 5. Provider Webhook
```bash
curl -X POST http://localhost:3000/api/v1/webhooks/provider \
  -H "Content-Type: application/json" \
  -d '{
    "eventId": "evt-001",
    "messageId": "e7b0a3c2-1234-4567-89ab-cdef01234567",
    "status": "DELIVERED",
    "occurredAt": "2026-10-16T08:30:00.000Z"
  }'
```
Response:
```json
{
  "status": "PROCESSED",
  "eventId": "evt-001",
  "messageId": "e7b0a3c2-1234-4567-89ab-cdef01234567",
  "currentStatus": "DELIVERED",
  "message": "Message status transitioned from 'QUEUED' to 'DELIVERED'"
}
```

If sent again with the same `eventId`, returns:
```json
{
  "status": "IDEMPOTENT_IGNORED",
  "eventId": "evt-001",
  "messageId": "e7b0a3c2-1234-4567-89ab-cdef01234567",
  "currentStatus": "DELIVERED",
  "message": "Duplicate event received; already acknowledged."
}
```

---

## Design Notes

### Status-Transition State Machine
Status transitions are strictly forward-moving or terminal failure:

| Current Status | Target: `QUEUED` | Target: `SENT` | Target: `DELIVERED` | Target: `READ` | Target: `FAILED` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`QUEUED`** | No-op (200) | Allowed (200) | Allowed (200) | Allowed (200) | Allowed (200) |
| **`SENT`** | Rejected (409) | No-op (200) | Allowed (200) | Allowed (200) | Allowed (200) |
| **`DELIVERED`** | Rejected (409) | Rejected (409) | No-op (200) | Allowed (200) | Allowed (200) |
| **`READ`** | Rejected (409) | Rejected (409) | Rejected (409) | No-op (200) | Allowed (200) |
| **`FAILED`** | Rejected (409) | Rejected (409) | Rejected (409) | Rejected (409) | No-op (200) |

- Backwards transitions (e.g. `SENT` arriving after `READ`) return `409 Conflict`.
- Identical transitions with distinct event IDs are handled as no-ops.
- Any non-terminal status can transition to `FAILED`. `FAILED` is terminal.

### Idempotency Design
- The `webhook_events` table has a unique constraint on `eventId`.
- Each incoming webhook runs inside a database transaction (`$transaction`).
- Before updating message status, the transaction checks if `eventId` exists. If found, it returns `200 OK` (`IDEMPOTENT_IGNORED`) without updating message status or writing duplicate event rows.
- In case of concurrent duplicate requests, the unique constraint violation (`P2002`) is caught and handled idempotently.

### Tenant Isolation
- In this implementation, the `x-tenant-id` header represents the authenticated caller tenant (standing in for a verified JWT claim or API key).
- Conversations belong to the tenant that created them. If Tenant B queries or tries to write to a conversation created by Tenant A, the request is rejected with `403 Forbidden`.
- Database indexing on `[tenantId, conversationId, createdAt, id]` ensures queries are efficiently scoped by tenant.

### Field-Level Encryption (AES-256-GCM)
- Message text is encrypted at the application layer with AES-256-GCM using `ENCRYPTION_MASTER_KEY` before being written to PostgreSQL.
- The `tenantId` is passed as Additional Authenticated Data (AAD) during encryption. This cryptographically prevents cross-tenant ciphertext swapping.
- The raw database row stores `iv:authTag:ciphertext`. Decryption happens transparently in the service layer when serving requests to the authorized tenant.

### Known Limitations
- Webhook processing is currently synchronous and handled in-process. Under high traffic, spikes directly impact the database connection pool.
- Unknown message IDs return `404 Not Found`. In a distributed environment, carrier webhooks might arrive before local message creation finishes due to network races.

### Architecture at Scale
At higher scale (e.g. millions of events per day):
1. **Message Broker (Kafka / SQS)**: Webhook endpoints would perform basic schema validation and publish events directly to a message broker (partitioned by `tenantId` or `messageId`), returning `202 Accepted` immediately. Background worker pools would consume events in batches and execute database transactions.
2. **Dead Letter Queue (DLQ) & Staging**: Unmatched webhook events would be routed to a retry queue or staging table with a TTL (e.g. 15 minutes) rather than returning 404, allowing late-arriving message creation events to reconcile before dead-lettering.
3. **Database Sharding**: The PostgreSQL database would be sharded or horizontally partitioned by `tenantId` using tools like Citus, and cold message history would be archived to object storage (S3 / Parquet).
