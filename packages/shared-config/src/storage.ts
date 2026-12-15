import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';

/**
 * Blob storage abstraction. Local filesystem (Docker volume) today;
 * an S3-compatible driver only needs to implement this interface.
 */
export interface StorageDriver {
  put(key: string, data: Buffer | string): Promise<void>;
  putStream(key: string, stream: Readable): Promise<void>;
  get(key: string): Promise<Buffer>;
  stream(key: string): Promise<Readable>;
  size(key: string): Promise<number>;
  exists(key: string): Promise<boolean>;
  delete(key: string): Promise<void>;
}

export class LocalStorage implements StorageDriver {
  private readonly root: string;
  constructor(root: string) {
    this.root = resolve(root);
  }

  private path(key: string): string {
    const p = resolve(this.root, key);
    if (!p.startsWith(this.root + sep)) throw new Error(`Invalid storage key: ${key}`);
    return p;
  }

  async put(key: string, data: Buffer | string) {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, data);
  }

  async putStream(key: string, stream: Readable) {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    await pipeline(stream, createWriteStream(p));
  }

  get(key: string) {
    return readFile(this.path(key));
  }

  async stream(key: string) {
    const p = this.path(key);
    await stat(p);
    return createReadStream(p);
  }

  async size(key: string) {
    return (await stat(this.path(key))).size;
  }

  async exists(key: string) {
    return stat(this.path(key)).then(
      () => true,
      () => false,
    );
  }

  async delete(key: string) {
    await rm(this.path(key), { force: true });
  }
}

export function createStorage(env: { STORAGE_DRIVER: string; STORAGE_DIR: string }): StorageDriver {
  switch (env.STORAGE_DRIVER) {
    case 'local':
      return new LocalStorage(env.STORAGE_DIR);
    default:
      throw new Error(`Unknown storage driver ${env.STORAGE_DRIVER}`);
  }
}

/** Content-addressed key for test sources (dedupes identical content). */
export const blobKey = (hash: string) => `blobs/${hash.slice(0, 2)}/${hash}`;
