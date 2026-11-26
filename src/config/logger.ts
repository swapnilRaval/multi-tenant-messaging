import pino from 'pino';
import { env } from './env.js';

export const logger = pino({
  level: env.LOG_LEVEL,
  // Ensure message body text, database connection strings, and potential secrets are NEVER logged
  redact: {
    paths: [
      'text',
      'body.text',
      'req.body.text',
      'message.text',
      'DATABASE_URL',
      'password',
      'authorization',
      '*.text',
    ],
    censor: '[REDACTED]',
  },
  formatters: {
    level(label) {
      return { level: label };
    },
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});
