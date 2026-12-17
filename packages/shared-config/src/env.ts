import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .default('false')
  .transform((v) => v === 'true' || v === '1');

export const serverEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url().default('redis://localhost:6379'),
  /** 32-byte key, base64 or hex. Encrypts secret environment variables. */
  ENCRYPTION_KEY: z.string().min(32),
  STORAGE_DRIVER: z.enum(['local']).default('local'),
  STORAGE_DIR: z.string().default('./.data/storage'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
});

export const apiEnvSchema = serverEnvSchema.extend({
  PORT: z.coerce.number().default(3000),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_ACCESS_TTL: z.coerce.number().default(900),
  REFRESH_TTL_DAYS: z.coerce.number().default(14),
  COOKIE_SECURE: bool,
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  MAX_UPLOAD_MB: z.coerce.number().default(50),
  LOG_RETENTION_DAYS: z.coerce.number().default(30),
  WORKER_OFFLINE_AFTER_SEC: z.coerce.number().default(45),
  /** HTTP proxy for server-side fetches of user-supplied URLs (OpenAPI import); the egress allowlist proxy in Docker. */
  OUTBOUND_PROXY: z.string().url().optional(),
  /** AI test generation: OpenAI-compatible chat API (X-API-Key auth). Unset = the AI features are hidden. */
  AI_BASE_URL: z.string().url().optional(),
  AI_API_KEY: z.string().min(10).optional(),
  AI_MODEL: z.string().default('glm-5.3'),
  /** Used when AI_MODEL is out of capacity. Keys are per model on some providers, hence its own key. */
  AI_FALLBACK_MODEL: z.string().optional(),
  AI_FALLBACK_API_KEY: z.string().min(10).optional(),
  /** Browser-sessions service (recorder). */
  RECORDER_SERVICE_URL: z.string().url().default('http://localhost:3100'),
  RECORDER_SERVICE_TOKEN: z.string().min(16),
  /** Signs the short-lived tokens a browser uses to attach to its recording session. */
  RECORDER_TOKEN_SECRET: z.string().min(32),
});

export const workerEnvSchema = serverEnvSchema.extend({
  WORKER_ID: z.string().optional(),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(2),
  RUNNER_CONTROLLER_URL: z.string().url().default('http://localhost:4100'),
  RUNNER_CONTROLLER_TOKEN: z.string().min(16),
  WORKSPACE_DIR: z.string().default('./.data/workspaces'),
  /** Max infrastructure retries for an execution (assertion failures are never retried). */
  INFRA_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(5).default(3),
});

export type ApiEnv = z.infer<typeof apiEnvSchema>;
export type WorkerEnv = z.infer<typeof workerEnvSchema>;

export function loadEnv<T extends z.ZodTypeAny>(schema: T, source: NodeJS.ProcessEnv = process.env): z.infer<T> {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}
