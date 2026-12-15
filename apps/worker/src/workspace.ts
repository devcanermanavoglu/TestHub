import { lstat, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { env, prisma, storage } from './context';

export const workspaceRoot = () => resolve(env.WORKSPACE_DIR);
export const workspacePath = (runId: string) => join(workspaceRoot(), runId);

/** Resolve a path produced by untrusted code and refuse anything that escapes the workspace (e.g. symlinks). */
export async function safeWorkspaceFile(runId: string, rel: string): Promise<string | null> {
  const root = workspacePath(runId);
  const p = resolve(root, rel);
  if (!p.startsWith(root + sep)) return null;
  try {
    const st = await lstat(p);
    if (!st.isFile()) return null;
    const real = await realpath(p);
    const realRoot = await realpath(root);
    if (!real.startsWith(realRoot + sep)) return null;
    return real;
  } catch {
    return null;
  }
}

export async function readWorkspaceJson<T>(runId: string, rel: string): Promise<T | null> {
  const p = await safeWorkspaceFile(runId, rel);
  if (!p) return null;
  try {
    return JSON.parse(await readFile(p, 'utf8')) as T;
  } catch {
    return null;
  }
}

export async function createWorkspace(runId: string) {
  const dir = workspacePath(runId);
  await rm(dir, { recursive: true, force: true });
  await mkdir(join(dir, '.testhub'), { recursive: true });
  return dir;
}

export async function cleanupWorkspace(runId: string) {
  await rm(workspacePath(runId), { recursive: true, force: true }).catch(() => undefined);
}

/** Writes the repository exactly as it was at `revision` (immutable file versions). */
export async function materializeRepository(repositoryId: string, revision: number, dir: string) {
  const files = await prisma.testFile.findMany({
    where: {
      repositoryId,
      isDirectory: false,
      OR: [{ deletedAtRevision: null }, { deletedAtRevision: { gt: revision } }],
    },
    select: {
      id: true,
      versions: { where: { repoRevision: { lte: revision } }, orderBy: { version: 'desc' }, take: 1 },
    },
  });
  const written: { fileId: string; versionId: string; path: string }[] = [];
  for (const f of files) {
    const v = f.versions[0];
    if (!v) continue;
    const target = resolve(dir, v.path);
    if (!target.startsWith(dir + sep) || v.path.startsWith('.testhub') || v.path === 'testhub.config.ts' || v.path.split('/')[0] === 'node_modules') continue;
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, await storage.get(v.storageKey));
    written.push({ fileId: f.id, versionId: v.id, path: v.path });
  }
  // Pre-installed allowlisted dependencies live in the runner image; uploaded package.json is never installed.
  await symlink('/opt/runner/node_modules', join(dir, 'node_modules')).catch(() => undefined);
  return written;
}
