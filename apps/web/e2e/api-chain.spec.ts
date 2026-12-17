import { expect, test } from '@playwright/test';

// Same chain as samples/api-chain/testhub-api-chain.postman_collection.json. Created data is NOT deleted.
test.describe.configure({ mode: 'serial' });

const runId = Date.now().toString(36);
const ids: Record<string, string> = {};

test.describe('TestHub API chain', () => {
  // One request context = one cookie jar, shared across the serial steps.
  let api: import('@playwright/test').APIRequestContext;
  test.beforeAll(async ({ playwright }) => {
    api = await playwright.request.newContext({ baseURL: process.env.API_URL ?? 'http://localhost:3000/api/v1/' });
  });
  test.afterAll(() => api.dispose());

  test('01 login', async () => {
    const res = await api.post('auth/login', { data: { email: 'admin@testhub.local', password: process.env.ADMIN_PASSWORD ?? 'Passw0rd!' } });
    expect(res.status()).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  test('02 me', async () => {
    const res = await api.get('auth/me');
    expect(res.status()).toBe(200);
    const me = await res.json();
    expect(me.role.key).toBe('ADMIN');
  });

  test('03-06 project create/get/update/list', async () => {
    const name = `Playwright Chain ${runId}`;
    let res = await api.post('projects', { data: { name, description: 'Created by Playwright chain test', color: '#a855f7', baseUrl: 'http://localhost:3000', allowedHosts: ['localhost'] } });
    expect(res.status()).toBe(201);
    ids.project = (await res.json()).id;

    res = await api.get(`projects/${ids.project}`);
    expect(res.status()).toBe(200);
    expect((await res.json()).name).toBe(name);

    res = await api.patch(`projects/${ids.project}`, { data: { description: 'Updated by Playwright' } });
    expect(res.status()).toBe(200);
    expect((await res.json()).description).toBe('Updated by Playwright');

    res = await api.get('projects?pageSize=100');
    const body = await res.json();
    const list = Array.isArray(body) ? body : (body.items ?? body.data ?? []);
    expect(list.map((p: { id: string }) => p.id)).toContain(ids.project);
  });

  test('07-08 tag', async () => {
    let res = await api.post(`projects/${ids.project}/tags`, { data: { name: 'smoke', color: '#22c55e' } });
    expect(res.status()).toBe(201);
    res = await api.get(`projects/${ids.project}/tags`);
    expect((await res.json()).map((t: { name: string }) => t.name)).toContain('smoke');
  });

  test('09-12 environment + variables, secret masked', async () => {
    let res = await api.post(`projects/${ids.project}/environments`, { data: { name: 'staging', description: 'Playwright staging env' } });
    expect(res.status()).toBe(201);
    ids.env = (await res.json()).id;

    res = await api.put(`environments/${ids.env}/variables`, { data: { key: 'BASE_URL', value: 'http://localhost:3000' } });
    expect(res.ok()).toBeTruthy();
    const secret = `super-secret-${runId}`;
    res = await api.put(`environments/${ids.env}/variables`, { data: { key: 'API_TOKEN', value: secret, isSecret: true } });
    expect(res.ok()).toBeTruthy();

    res = await api.get(`environments/${ids.env}`);
    expect(res.status()).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text).variables.map((v: { key: string }) => v.key)).toEqual(expect.arrayContaining(['BASE_URL', 'API_TOKEN']));
    expect(text).not.toContain(secret);
  });

  test('13-15 schedule create/update/get', async () => {
    let res = await api.post('schedules', { data: { projectId: ids.project, name: `Nightly ${runId}`, target: { type: 'project' }, environmentId: ids.env, cron: '0 3 * * *', timezone: 'Europe/Istanbul', isActive: false } });
    expect(res.status()).toBe(201);
    ids.schedule = (await res.json()).id;

    res = await api.patch(`schedules/${ids.schedule}`, { data: { cron: '30 2 * * 1-5' } });
    expect((await res.json()).cron).toBe('30 2 * * 1-5');

    res = await api.get(`schedules/${ids.schedule}`);
    const s = await res.json();
    expect(s.environmentId).toBe(ids.env);
    expect(s.isActive).toBe(false);
  });

  test('16 negative: invalid project -> 400', async () => {
    const res = await api.post('projects', { data: { name: 'x', color: 'red' } });
    expect(res.status()).toBe(400);
  });

  test.afterAll(() => console.log('Created (not deleted):', ids));
});
