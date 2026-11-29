import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CACHE_DIR } from './config.js';

/**
 * Tiny JSON disk cache. One file per logical namespace (e.g. "fdc").
 * `saveCache` replaces the whole file and is not concurrent-safe; use
 * `setCacheEntry` from code that can run several lookups at once.
 */
export async function loadCache<T>(name: string): Promise<Record<string, T>> {
  try {
    const raw = await readFile(join(CACHE_DIR, `${name}-cache.json`), 'utf8');
    return JSON.parse(raw) as Record<string, T>;
  } catch (err: unknown) {
    if (err instanceof Error && 'code' in err && (err as NodeJS.ErrnoException).code === 'ENOENT') {
      return {};
    }
    throw err;
  }
}

export async function saveCache<T>(name: string, data: Record<string, T>): Promise<void> {
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(join(CACHE_DIR, `${name}-cache.json`), JSON.stringify(data, null, 2));
}

/** One write at a time per namespace within this process. */
const writeQueues = new Map<string, Promise<void>>();

/**
 * Set one key, safe for concurrent callers in this process: writes are queued
 * per namespace, each re-reads the file so it merges with entries other
 * callers added, and the file is replaced by rename so a reader never sees a
 * half-written file.
 */
export function setCacheEntry<T>(name: string, key: string, value: T): Promise<void> {
  const previous = writeQueues.get(name) ?? Promise.resolve();
  const next = previous
    .catch(() => undefined)
    .then(async () => {
      const data = await loadCache<T>(name);
      data[key] = value;
      await mkdir(CACHE_DIR, { recursive: true });
      const file = join(CACHE_DIR, `${name}-cache.json`);
      const tmp = `${file}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(data, null, 2));
      await rename(tmp, file);
    });
  writeQueues.set(name, next);
  return next;
}
