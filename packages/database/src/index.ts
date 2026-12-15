import { PrismaClient } from '@prisma/client';

export * from '@prisma/client';

export function createPrisma(url?: string) {
  return new PrismaClient(url ? { datasources: { db: { url } } } : undefined);
}
