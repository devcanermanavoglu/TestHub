import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dockerRunArgs } from './sandbox';

const base = {
  runId: 'abcd1234-ef',
  image: 'img',
  command: ['node', 'x'],
  envFile: '/tmp/e',
  limits: { memoryMb: 1024, cpus: 1, pids: 256 },
  network: 'sbx',
  workspace: { mode: 'volume' as const, volume: 'ws' },
  shmMb: 512,
};

test('hardening flags are always present', () => {
  const a = dockerRunArgs(base);
  for (const f of ['--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=256', '--network=sbx']) {
    assert.ok(a.includes(f), f);
  }
  assert.ok(a.includes('type=volume,src=ws,dst=/work,volume-subpath=abcd1234-ef'));
  assert.ok(!a.join(' ').includes('docker.sock'));
});

test('rejects path-like run ids', () => {
  assert.throws(() => dockerRunArgs({ ...base, runId: '../../etc' }));
});
