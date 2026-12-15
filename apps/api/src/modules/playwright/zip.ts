import yauzl from 'yauzl';

export interface ZipLimits {
  maxEntries: number;
  maxFileBytes: number;
  maxTotalBytes: number;
  /** Reject entries whose uncompressed/compressed ratio exceeds this (zip bomb heuristic). */
  maxRatio: number;
}

export const DEFAULT_ZIP_LIMITS: ZipLimits = { maxEntries: 5000, maxFileBytes: 10 * 1024 * 1024, maxTotalBytes: 200 * 1024 * 1024, maxRatio: 200 };

const IGNORED_DIRS = new Set(['node_modules', '.git', 'test-results', 'playwright-report', 'blob-report', '.testhub', '__MACOSX', '.cache']);

export class ZipRejected extends Error {}

/**
 * Safely extracts a ZIP into memory.
 * - ZIP Slip: yauzl rejects absolute paths / ".." (validateFileName), we re-check after normalising.
 * - ZIP bomb: entry count, per-file and total uncompressed size, compression ratio, and actual streamed bytes are all capped.
 * - Symlinks and special files are skipped.
 */
export function extractZip(buf: Buffer, limits: ZipLimits = DEFAULT_ZIP_LIMITS): Promise<{ files: Map<string, Buffer>; skipped: string[] }> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buf, { lazyEntries: true, validateEntrySizes: true, strictFileNames: false }, (err, zip) => {
      if (err || !zip) return reject(new ZipRejected(`Invalid ZIP: ${err?.message}`));
      const files = new Map<string, Buffer>();
      const skipped: string[] = [];
      let entries = 0;
      let total = 0;
      const fail = (msg: string) => {
        zip.close();
        reject(new ZipRejected(msg));
      };
      zip.on('error', (e) => fail(`Invalid ZIP: ${e.message}`));
      zip.on('end', () => resolve({ files, skipped }));
      zip.on('entry', (entry: yauzl.Entry) => {
        if (++entries > limits.maxEntries) return fail(`ZIP has more than ${limits.maxEntries} entries`);
        const name = entry.fileName.replace(/\\/g, '/');
        const parts = name.split('/').filter(Boolean);
        if (name.startsWith('/') || parts.includes('..') || /^[a-zA-Z]:/.test(name)) return fail(`Unsafe path in ZIP: ${name}`);
        if (name.endsWith('/')) return zip.readEntry();
        const mode = (entry.externalFileAttributes >>> 16) & 0o170000;
        if (mode === 0o120000 || (mode !== 0 && mode !== 0o100000)) {
          skipped.push(`${name} (symlink/special file)`);
          return zip.readEntry();
        }
        if (parts.some((p) => IGNORED_DIRS.has(p)) || parts[parts.length - 1] === '.DS_Store') return zip.readEntry();
        if (entry.uncompressedSize > limits.maxFileBytes) return fail(`${name} exceeds ${limits.maxFileBytes / 1024 / 1024} MB`);
        if (entry.compressedSize > 0 && entry.uncompressedSize / entry.compressedSize > limits.maxRatio && entry.uncompressedSize > 1024 * 1024) {
          return fail(`${name} has a suspicious compression ratio (possible ZIP bomb)`);
        }
        total += entry.uncompressedSize;
        if (total > limits.maxTotalBytes) return fail(`ZIP expands beyond ${limits.maxTotalBytes / 1024 / 1024} MB`);
        zip.openReadStream(entry, (e, stream) => {
          if (e || !stream) return fail(`Cannot read ${name}`);
          const chunks: Buffer[] = [];
          let size = 0;
          stream.on('data', (c: Buffer) => {
            size += c.length;
            if (size > limits.maxFileBytes) {
              stream.destroy();
              fail(`${name} exceeds size limit while extracting`);
            } else chunks.push(c);
          });
          stream.on('error', (se) => fail(`Cannot read ${name}: ${se.message}`));
          stream.on('end', () => {
            files.set(parts.join('/'), Buffer.concat(chunks));
            zip.readEntry();
          });
        });
      });
      zip.readEntry();
    });
  });
}

/** "playwright-project/tests/a.spec.ts" → "tests/a.spec.ts" when everything shares one top folder. */
export function stripCommonRoot(files: Map<string, Buffer>): Map<string, Buffer> {
  const paths = [...files.keys()];
  if (!paths.length) return files;
  const first = paths[0]!.split('/')[0]!;
  if (!paths.every((p) => p.includes('/') && p.split('/')[0] === first)) return files;
  return new Map([...files].map(([p, b]) => [p.slice(first.length + 1), b]));
}
