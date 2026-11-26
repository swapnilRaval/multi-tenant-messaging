import { prisma } from '../src/db/prisma.js';

export async function clearDatabase(): Promise<void> {
  // Clear in child-to-parent order to respect foreign key constraints
  await prisma.webhookEvent.deleteMany({});
  await prisma.message.deleteMany({});
  await prisma.conversation.deleteMany({});
}
