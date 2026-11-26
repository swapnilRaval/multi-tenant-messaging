export interface CursorPayload {
  createdAt: string; // ISO-8601 string
  id: string;        // UUID
}

/**
 * Encodes a message's createdAt timestamp and id into an opaque URL-safe base64 string.
 */
export function encodeCursor(createdAt: Date, id: string): string {
  const payload: CursorPayload = {
    createdAt: createdAt.toISOString(),
    id,
  };
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

/**
 * Decodes an opaque base64url cursor string into a CursorPayload.
 * Throws an Error if the cursor is invalid or malformed.
 */
export function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  try {
    const raw = Buffer.from(cursor, 'base64url').toString('utf8');
    const parsed = JSON.parse(raw);

    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof parsed.createdAt !== 'string' ||
      typeof parsed.id !== 'string' ||
      !parsed.id.trim()
    ) {
      throw new Error('Malformed cursor structure');
    }

    const date = new Date(parsed.createdAt);
    if (isNaN(date.getTime())) {
      throw new Error('Invalid cursor timestamp');
    }

    return {
      createdAt: date,
      id: parsed.id,
    };
  } catch (err: any) {
    throw new Error(`Invalid pagination cursor: ${err.message || 'unknown error'}`);
  }
}
