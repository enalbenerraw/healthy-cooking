import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadCache, setCacheEntry } from './cache.js';
import { CACHE_DIR } from './config.js';

test('setCacheEntry keeps every key when many writes run at once', async () => {
  const name = `test-concurrency-${process.pid}`;
  try {
    await Promise.all(Array.from({ length: 25 }, (_, i) => setCacheEntry(name, `k${i}`, i)));
    const data = await loadCache<number>(name);
    assert.equal(Object.keys(data).length, 25);
    assert.equal(data.k24, 24);
  } finally {
    await rm(join(CACHE_DIR, `${name}-cache.json`), { force: true });
  }
});
