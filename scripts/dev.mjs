import { spawnSync } from 'node:child_process';
import { constants, copyFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));

try {
  copyFileSync('.env.example', '.env', constants.COPYFILE_EXCL);
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
}
process.loadEnvFile('.env');

// Connect to the Compose database even when a host PostgreSQL owns port 5432.
const databaseUrl = new URL(process.env.DATABASE_URL ?? 'postgresql://localhost/testhub?schema=public');
databaseUrl.hostname = '127.0.0.1';
databaseUrl.port = process.env.DEV_POSTGRES_PORT || '15432';
databaseUrl.username = encodeURIComponent(process.env.POSTGRES_USER || 'testhub');
databaseUrl.password = encodeURIComponent(process.env.POSTGRES_PASSWORD || 'testhub');
databaseUrl.pathname = `/${encodeURIComponent(process.env.POSTGRES_DB || 'testhub')}`;
process.env.DATABASE_URL = databaseUrl.href;

// pnpm runs each workspace script from its package directory.
process.env.STORAGE_DIR = resolve(process.env.STORAGE_DIR ?? '.data/storage');
process.env.WORKSPACE_DIR = resolve(process.env.WORKSPACE_DIR ?? '.data/workspaces');
process.env.API_URL ??= `http://localhost:${process.env.PORT ?? 3000}`;
process.env.OUTBOUND_PROXY ??= 'http://127.0.0.1:3128';
process.env.SANDBOX_EGRESS_PROXY ??= 'http://egress-proxy:3128';
process.env.SANDBOX_NO_PROXY ??= 'demo,localhost,127.0.0.1';

function run(command, args) {
  const { status, signal, error } = spawnSync(command, args, { stdio: 'inherit' });
  if (error) console.error(`${command}: ${error.message}`);
  if (status !== 0) process.exit(status ?? (signal === 'SIGINT' ? 130 : 1));
}

run('docker', [
  'compose', '-f', 'docker-compose.yml', '-f', 'docker-compose.dev.yml',
  'up', '--build', '--wait', '--wait-timeout', '180',
  'postgres', 'redis', 'runner-controller', 'egress-proxy', 'demo', 'browser-sessions',
]);
run('pnpm', ['run', 'db:migrate']);
run('pnpm', ['--filter', '@testhub/database...', 'run', 'build']);
run('pnpm', ['run', 'db:seed']);
run('pnpm', [
  '--parallel', '--filter', '@testhub/api', '--filter', '@testhub/worker', '--filter', '@testhub/web',
  'run', 'dev',
]);
