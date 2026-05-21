import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CACHE_DIR } from './config.js';

/**
 * Tiny JSON disk cache. One file per logical namespace (e.g. "fdc").
 * Good enough for a personal CLI; not concurrent-safe.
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
