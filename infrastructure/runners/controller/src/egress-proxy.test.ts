import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostAllowed } from './egress-proxy';

test('allowlist matching', () => {
  const allow = ['demo', '*.example.com', '10.0.0.5'];
  assert.ok(hostAllowed('demo', allow));
  assert.ok(hostAllowed('api.example.com', allow));
  assert.ok(hostAllowed('example.com', allow));
  assert.ok(!hostAllowed('evil.com', allow));
  assert.ok(!hostAllowed('example.com.evil.com', allow));
  assert.ok(!hostAllowed('169.254.169.254', allow));
  assert.ok(hostAllowed('10.0.0.5', allow));
});
