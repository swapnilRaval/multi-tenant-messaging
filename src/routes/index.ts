import { Router } from 'express';
import { messagesRouter } from './messages.routes.js';
import { conversationsRouter } from './conversations.routes.js';
import { webhooksRouter } from './webhooks.routes.js';

const apiV1Router = Router();

apiV1Router.use('/messages', messagesRouter);
apiV1Router.use('/conversations', conversationsRouter);
apiV1Router.use('/webhooks', webhooksRouter);

export { apiV1Router };
