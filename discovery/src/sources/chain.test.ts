import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DiscoveredUrl, DiscoveryQuery, RecipeSource } from '@healthy-cooking/shared';
import { mergeSources } from './chain.js';

/** A source that yields a fixed list of URLs (host derived from the URL). */
function fakeSource(name: string, urls: string[]): RecipeSource {
  return {
    name,
    async *discover(): AsyncIterable<DiscoveredUrl> {
      for (const url of urls) {
        yield { url, sourceName: name, sourceHost: new URL(url).hostname };
      }
    },
  };
}

async function collect(source: RecipeSource, query: DiscoveryQuery): Promise<string[]> {
  const out: string[] = [];
  for await (const d of source.discover(query)) out.push(d.url);
  return out;
}

const QUERY: DiscoveryQuery = { ingredients: ['x'] };

test('mergeSources yields sources in order', async () => {
  const merged = mergeSources('m', [
    fakeSource('a', ['https://a.test/1', 'https://a.test/2']),
    fakeSource('b', ['https://b.test/1']),
  ]);
  assert.deepEqual(await collect(merged, QUERY), [
    'https://a.test/1',
    'https://a.test/2',
    'https://b.test/1',
  ]);
});

test('mergeSources dedupes across sources, first occurrence wins', async () => {
  const merged = mergeSources('m', [
    fakeSource('a', ['https://dup.test/x', 'https://a.test/1']),
    fakeSource('b', ['https://dup.test/x', 'https://b.test/1']),
  ]);
  const urls = await collect(merged, QUERY);
  assert.deepEqual(urls, ['https://dup.test/x', 'https://a.test/1', 'https://b.test/1']);
  // The deduped URL appears exactly once.
  assert.equal(urls.filter((u) => u === 'https://dup.test/x').length, 1);
});

test('mergeSources preserves the merged source name', () => {
  assert.equal(mergeSources('web+favorites', []).name, 'web+favorites');
});
