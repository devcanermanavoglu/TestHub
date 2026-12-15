/* Idempotent development seed: roles/permissions always; demo data only into an empty database. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import * as argon2 from 'argon2';
import { Prisma, PrismaClient } from '@prisma/client';
import { blobKey, createStorage, SecretCipher, sha256 } from '@testhub/shared-config';
import { DEFAULT_ROLE_PERMISSIONS, ensureItemIds, flattenCollection, PERMISSIONS, ROLE_KEYS, type PmCollection } from '@testhub/shared-types';

const prisma = new PrismaClient();
const storage = createStorage({ STORAGE_DRIVER: process.env.STORAGE_DRIVER ?? 'local', STORAGE_DIR: process.env.STORAGE_DIR ?? './.data/storage' });
const cipher = new SecretCipher(process.env.ENCRYPTION_KEY ?? '');
const SAMPLES = resolve(process.env.SAMPLES_DIR ?? join(__dirname, '../../../samples'));
const PASSWORD = process.env.SEED_PASSWORD ?? 'Passw0rd!';
const ROLE_NAMES = { ADMIN: 'Admin', PROJECT_MANAGER: 'Project Manager', TESTER: 'Tester', VIEWER: 'Viewer' } as const;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

async function blob(content: Buffer) {
  const hash = sha256(content);
  await storage.put(blobKey(hash), content);
  return { hash, size: content.length, key: blobKey(hash) };
}

async function seedRepository(projectId: string, name: string, files: Map<string, Buffer>, ownerId: string) {
  const repo = await prisma.testRepository.create({
    data: { projectId, name, revision: 1, discoveryStatus: 'PENDING', hasConfig: files.has('playwright.config.ts') },
  });
  for (const [path, content] of files) {
    const b = await blob(content);
    await prisma.testFile.create({
      data: {
        repositoryId: repo.id,
        path,
        ownerId,
        currentVersion: 1,
        isTest: /\.(spec|test)\.[jt]s$/.test(path),
        versions: { create: { version: 1, repoRevision: 1, path, sha256: b.hash, size: b.size, storageKey: b.key, message: 'Seed', createdById: ownerId } },
      },
    });
  }
  return repo;
}

async function main() {
  for (const [key, p] of Object.entries(PERMISSIONS)) {
    await prisma.permission.upsert({ where: { key }, create: { key, group: p.group, description: p.description }, update: { group: p.group, description: p.description } });
  }
  const roles: Record<string, string> = {};
  for (const key of ROLE_KEYS) {
    const role = await prisma.role.upsert({
      where: { key },
      create: { key, name: ROLE_NAMES[key], permissions: { connect: DEFAULT_ROLE_PERMISSIONS[key].map((k) => ({ key: k })) } },
      // Admin always holds every permission; other roles keep admin edits.
      update: key === 'ADMIN' ? { permissions: { set: DEFAULT_ROLE_PERMISSIONS.ADMIN.map((k) => ({ key: k })) } } : {},
    });
    roles[key] = role.id;
  }
  if ((await prisma.user.count()) > 0) {
    console.log('seed: roles/permissions synced; users exist — skipping demo data');
    return;
  }

  const hash = await argon2.hash(PASSWORD);
  const mk = (email: string, name: string, role: keyof typeof roles) => prisma.user.create({ data: { email, name, passwordHash: hash, roleId: roles[role]! } });
  const admin = await mk('admin@testhub.local', 'Ayşe Admin', 'ADMIN');
  const pm = await mk('pm@testhub.local', 'Mert Manager', 'PROJECT_MANAGER');
  const t1 = await mk('tester1@testhub.local', 'Deniz Tester', 'TESTER');
  const t2 = await mk('tester2@testhub.local', 'Can Tester', 'TESTER');
  const viewer = await mk('viewer@testhub.local', 'Elif Viewer', 'VIEWER');

  const crm = await prisma.project.create({
    data: { name: 'CRM', slug: 'crm', description: 'Customer relationship management — demo web app and REST API', icon: 'users', color: '#6366F1', baseUrl: 'http://demo:4000', allowedHosts: ['demo'], ownerId: pm.id },
  });
  const hr = await prisma.project.create({
    data: { name: 'HR Management', slug: 'hr-management', description: 'People & payroll portal', icon: 'briefcase', color: '#22C55E', baseUrl: 'http://demo:4000', allowedHosts: ['demo'], ownerId: pm.id },
  });
  await prisma.projectMember.createMany({
    data: [
      ...[admin, pm, t1, t2, viewer].map((u) => ({ projectId: crm.id, userId: u.id })),
      ...[admin, pm, t1, viewer].map((u) => ({ projectId: hr.id, userId: u.id })),
    ],
  });

  const vars = (envName: string) => [
    { key: 'BASE_URL', value: 'http://demo:4000', description: 'Web app under test' },
    { key: 'API_URL', value: 'http://demo:4000/api', description: 'REST API under test' },
    { key: 'USERNAME', value: 'admin@demo.local', description: 'Demo login' },
    { key: 'PASSWORD', value: 'demo123', secret: true, description: 'Demo password (secret)' },
    { key: 'TENANT_ID', value: `demo-${envName.toLowerCase()}`, description: 'Tenant' },
    { key: 'CLIENT_ID', value: 'testhub-demo', description: 'OAuth client id' },
  ];
  const envIds: Record<string, string> = {};
  for (const project of [crm, hr]) {
    for (const [name, isProtected] of [['Development', false], ['Staging', false], ['Production', true]] as const) {
      const env = await prisma.environment.create({ data: { projectId: project.id, name, isProtected, description: isProtected ? 'Protected — runs need explicit confirmation' : null } });
      envIds[`${project.slug}:${name}`] = env.id;
      for (const v of vars(name)) {
        await prisma.environmentVariable.create({
          data: {
            environmentId: env.id,
            key: v.key,
            isSecret: !!v.secret,
            value: v.secret ? null : v.value,
            encryptedValue: v.secret ? cipher.encrypt(v.value) : null,
            description: v.description,
            createdById: pm.id,
            updatedById: pm.id,
          },
        });
      }
    }
  }

  // Playwright: full sample project (POM + fixtures) for CRM, a single spec file for HR.
  const projDir = join(SAMPLES, 'playwright-project');
  const files = new Map(walk(projDir).map((p) => [relative(projDir, p).split('\\').join('/'), readFileSync(p)]));
  const repo = await seedRepository(crm.id, 'e2e', files, t1.id);
  await seedRepository(hr.id, 'default', new Map([['tests/login.spec.ts', readFileSync(join(SAMPLES, 'login.spec.ts'))]]), t1.id);
  await prisma.testRepository.create({ data: { projectId: crm.id, name: 'default' } });

  // Postman collection + data file.
  const col = ensureItemIds(JSON.parse(readFileSync(join(SAMPLES, 'postman/user-api.postman_collection.json'), 'utf8')) as PmCollection);
  const colBlob = await blob(Buffer.from(JSON.stringify(col)));
  const collection = await prisma.postmanCollection.create({ data: { projectId: crm.id, name: col.info.name, description: col.info.description, createdById: t2.id } });
  const version = await prisma.postmanCollectionVersion.create({
    data: { collectionId: collection.id, version: 1, storageKey: colBlob.key, sha256: colBlob.hash, size: colBlob.size, createdById: t2.id },
  });
  const flat = flattenCollection(col);
  await prisma.postmanRequest.createMany({ data: flat.map((f) => ({ ...f, collectionId: collection.id, versionId: version.id })) });
  await prisma.postmanCollection.update({ where: { id: collection.id }, data: { currentVersionId: version.id } });
  const csv = await blob(readFileSync(join(SAMPLES, 'postman/users.csv')));
  await prisma.postmanDataFile.create({ data: { collectionId: collection.id, name: 'users.csv', format: 'csv', storageKey: csv.key, size: csv.size } });

  const item = (name: string) => flat.find((f) => f.name === name)!.itemId;
  const file = async (path: string) => (await prisma.testFile.findFirstOrThrow({ where: { repositoryId: repo.id, path } })).id;
  const pw = async (path: string) => ({ type: 'playwright', repositoryId: repo.id, fileIds: [await file(path)] });
  const pmT = (...names: string[]) => ({ type: 'postman', collectionId: collection.id, itemIds: names.map(item) });

  // Each API step is self-contained (newman runs are isolated, so it logs in first).
  const suites = [
    {
      name: 'Smoke Test',
      description: 'Fast sanity check of login (API + UI) and the user list',
      mode: 'SEQUENTIAL' as const,
      stopOnFailure: true,
      tags: ['smoke'],
      items: [
        { label: 'API - Login', target: pmT('POST Login') },
        { label: 'UI - Login flows', target: await pw('tests/auth/login.spec.ts'), dependsOn: 0 },
        { label: 'API - List users', target: pmT('POST Login', 'GET List Users') },
      ],
    },
    {
      name: 'Regression Test',
      description: 'UI + API regression across authentication and user management',
      mode: 'SEQUENTIAL' as const,
      stopOnFailure: false,
      tags: ['regression'],
      items: [
        { label: 'API - Login', target: pmT('POST Login') },
        { label: 'API - Create User', target: pmT('POST Login', 'POST Create User', 'GET User Detail'), dependsOn: 0 },
        { label: 'UI - User Login', target: await pw('tests/auth/login.spec.ts') },
        { label: 'UI - Update Profile', target: await pw('tests/users/users.spec.ts') },
        { label: 'API - Delete User', target: pmT('POST Login', 'POST Create User', 'DELETE Delete User'), dependsOn: 1 },
      ],
    },
  ];
  for (const s of suites) {
    const tags = await Promise.all(s.tags.map((name) => prisma.tag.upsert({ where: { projectId_name: { projectId: crm.id, name } }, create: { projectId: crm.id, name }, update: {} })));
    const suite = await prisma.testSuite.create({
      data: { projectId: crm.id, name: s.name, description: s.description, mode: s.mode, stopOnFailure: s.stopOnFailure, environmentId: envIds['crm:Staging'], createdById: pm.id, tags: { connect: tags.map((t) => ({ id: t.id })) } },
    });
    const ids: string[] = [];
    for (const [order, it] of s.items.entries()) {
      const row = await prisma.testSuiteItem.create({
        data: {
          suiteId: suite.id,
          order,
          kind: it.target.type === 'postman' ? 'POSTMAN' : 'PLAYWRIGHT',
          label: it.label,
          target: it.target as Prisma.InputJsonValue,
          dependsOnId: 'dependsOn' in it && it.dependsOn !== undefined ? ids[it.dependsOn] : null,
        },
      });
      ids.push(row.id);
    }
    await prisma.testSuiteVersion.create({ data: { suiteId: suite.id, version: 1, snapshot: s as unknown as Prisma.InputJsonValue, createdById: pm.id } });
  }

  await prisma.schedule.create({
    data: {
      projectId: crm.id,
      name: 'Daily Health Check',
      kind: 'POSTMAN',
      target: pmT('GET Health') as Prisma.InputJsonValue,
      environmentId: envIds['crm:Staging'],
      cron: '0 9 * * *',
      timezone: 'Europe/Istanbul',
      overlapPolicy: 'SKIP',
      createdById: pm.id,
    },
  });
  await prisma.systemSetting.createMany({
    data: [
      { key: 'worker.concurrency', value: 2 },
      { key: 'queue.globalConcurrency', value: 4 },
    ],
    skipDuplicates: true,
  });
  console.log(`seed: done. Sign in as admin@testhub.local / ${PASSWORD} (also pm@, tester1@, tester2@, viewer@testhub.local)`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
