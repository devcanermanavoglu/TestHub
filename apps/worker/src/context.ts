import { hostname } from 'node:os';
import pino from 'pino';
import IORedis from 'ioredis';
import { createPrisma } from '@testhub/database';
import { createStorage, loadEnv, SecretCipher, workerEnvSchema } from '@testhub/shared-config';

export const env = loadEnv(workerEnvSchema);
export const log = pino({ level: env.LOG_LEVEL, base: { svc: 'worker' } });
export const prisma = createPrisma();
export const storage = createStorage(env);
export const cipher = new SecretCipher(env.ENCRYPTION_KEY);
export const workerId = env.WORKER_ID ?? `${hostname()}-${process.pid}`;

export const redisOptions = { maxRetriesPerRequest: null } as const;
export const redis = new IORedis(env.REDIS_URL, redisOptions);
/** Separate connection: a subscribed client cannot issue other commands. */
export const redisSub = new IORedis(env.REDIS_URL, redisOptions);
