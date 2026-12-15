import { apiEnvSchema, loadEnv, type ApiEnv } from '@testhub/shared-config';

/** Validated once at startup; the app refuses to boot with an invalid environment. */
export const config: ApiEnv = loadEnv(apiEnvSchema);
