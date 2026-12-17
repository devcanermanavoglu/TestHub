import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskDeep, maskSecrets, MASK, unmaskDeep } from './mask';

test('maskSecrets replaces known values', () => {
  assert.equal(maskSecrets('token=abc123 ok', ['abc123']), `token=${MASK} ok`);
});

test('maskDeep masks sensitive keys and postman header arrays', () => {
  const out = maskDeep({
    password: 'x',
    nested: { note: 'has s3cr3t inside' },
    headers: [{ key: 'Authorization', value: 'Bearer z' }, { key: 'Accept', value: 'json' }],
  }, ['s3cr3t']);
  assert.equal(out.password, MASK);
  assert.equal(out.nested.note, `has ${MASK} inside`);
  assert.equal(out.headers[0].value, MASK);
  assert.equal(out.headers[1].value, 'json');
});

test('maskDeep masks sensitive keys inside JSON string bodies', () => {
  const out = maskDeep({ body: '{"token":"d1ed","user":{"email":"a@b.c"}}', text: '{not json' });
  assert.deepEqual(JSON.parse(out.body), { token: MASK, user: { email: 'a@b.c' } });
  assert.equal(out.text, '{not json');
});

test('unmaskDeep restores masked values from the original', () => {
  const orig = { headers: [{ key: 'Accept', value: 'json' }, { key: 'Authorization', value: 'Bearer z' }], body: '{"password":"p","a":1}' };
  const edited = { headers: [{ key: 'Authorization', value: MASK }, { key: 'X-New', value: MASK }], body: `{"password":"${MASK}","a":2}` };
  const out = unmaskDeep(edited, orig);
  assert.equal(out.headers[0].value, 'Bearer z');
  assert.equal(out.headers[1].value, MASK);
  assert.deepEqual(JSON.parse(out.body), { password: 'p', a: 2 });
});
