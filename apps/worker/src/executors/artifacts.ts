import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { prisma, storage } from '../context';
import { safeWorkspaceFile } from '../workspace';

const MAX_ARTIFACT_BYTES = 200 * 1024 * 1024;

export function artifactType(name: string, contentType: string) {
  if (name === 'trace' || contentType === 'application/zip') return 'trace';
  if (contentType.startsWith('image/')) return 'screenshot';
  if (contentType.startsWith('video/')) return 'video';
  return 'attachment';
}

/** Copies a sandbox-produced file into artifact storage after verifying it does not escape the workspace. */
export async function saveArtifact(opts: {
  runId: string;
  executionId: string;
  itemId: string | null;
  attempt: number | null;
  relPath: string;
  name: string;
  contentType: string;
}) {
  const file = await safeWorkspaceFile(opts.runId, opts.relPath);
  if (!file) return null;
  const { size } = await stat(file);
  if (size > MAX_ARTIFACT_BYTES) return null;
  const key = `artifacts/${opts.executionId}/${opts.itemId ?? 'run'}/${opts.attempt ?? 0}-${basename(file)}`;
  await storage.putStream(key, createReadStream(file));
  return prisma.artifact.create({
    data: {
      executionId: opts.executionId,
      itemId: opts.itemId,
      attempt: opts.attempt,
      type: artifactType(opts.name, opts.contentType),
      name: opts.name + (extname(opts.name) ? '' : extname(file)),
      contentType: opts.contentType,
      size,
      storageKey: key,
    },
  });
}
