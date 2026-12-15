import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SecretCipher } from './crypto';
import { LocalStorage } from './storage';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('SecretCipher round-trips and rejects tampering', () => {
  const c = new SecretCipher('x'.repeat(40));
  const enc = c.encrypt('hunter2');
  assert.notEqual(enc, 'hunter2');
  assert.equal(c.decrypt(enc), 'hunter2');
  const parts = enc.split(':');
  parts[3] = Buffer.from('evil').toString('base64');
  assert.throws(() => c.decrypt(parts.join(':')));
});

test('LocalStorage rejects path traversal', async () => {
  const s = new LocalStorage(mkdtempSync(join(tmpdir(), 'th-')));
  await s.put('a/b.txt', 'hi');
  assert.equal((await s.get('a/b.txt')).toString(), 'hi');
  await assert.rejects(s.put('../escape.txt', 'x'));
});
