import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dependencyWarnings, ensureItemIds, flattenCollection, pruneCollection, PmCollection } from './postman';

const col = (): PmCollection =>
  ensureItemIds({
    info: { name: 'API', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
    event: [{ listen: 'prerequest', script: { exec: ['// collection script'] } }],
    variable: [{ key: 'baseUrl', value: 'http://x' }],
    item: [
      {
        name: 'Auth',
        event: [{ listen: 'test', script: { exec: ['// folder script'] } }],
        item: [
          {
            name: 'Login',
            request: { method: 'post', url: '{{baseUrl}}/login' },
            event: [{ listen: 'test', script: { exec: ["pm.environment.set('token', pm.response.json().token)"] } }],
          },
        ],
      },
      {
        name: 'Users',
        item: [
          { name: 'List', request: { method: 'GET', url: '{{baseUrl}}/users', header: [{ key: 'Authorization', value: 'Bearer {{token}}' }] } },
          { name: 'Health', request: { method: 'GET', url: '{{baseUrl}}/health' } },
        ],
      },
    ],
  });

test('flatten detects methods, folders and dependencies', () => {
  const flat = flattenCollection(col());
  const login = flat.find((f) => f.name === 'Login')!;
  const list = flat.find((f) => f.name === 'List')!;
  assert.equal(login.method, 'POST');
  assert.deepEqual(login.setsVariables, ['token']);
  assert.deepEqual(list.dependsOn, [login.itemId]);
  assert.equal(flat.find((f) => f.name === 'Health')!.dependsOn.length, 0);
  assert.deepEqual(list.folderPath, ['Users']);
});

test('prune keeps ancestor folder scripts and collection events', () => {
  const c = col();
  const flat = flattenCollection(c);
  const login = flat.find((f) => f.name === 'Login')!;
  const pruned = pruneCollection(c, [login.itemId]);
  assert.equal(pruned.item.length, 1);
  assert.equal(pruned.item[0]!.name, 'Auth');
  assert.ok(pruned.item[0]!.event);
  assert.ok(pruned.event);
  assert.equal(pruned.variable![0]!.key, 'baseUrl');
});

test('dependency warnings for single request', () => {
  const c = col();
  const flat = flattenCollection(c);
  const list = flat.find((f) => f.name === 'List')!;
  const w = dependencyWarnings(flat, [list.itemId]);
  assert.equal(w.length, 1);
  assert.match(w[0]!, /token/);
  const usersFolder = flat.find((f) => f.name === 'Users')!;
  const login = flat.find((f) => f.name === 'Login')!;
  assert.equal(dependencyWarnings(flat, [usersFolder.itemId, login.itemId]).length, 0);
});
