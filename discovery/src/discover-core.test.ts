import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DiscoveredUrl, RecipeSource } from '@healthy-cooking/shared';
import { runDiscover } from './discover-core.js';

/** A fake source yielding the given URLs, so the core's pipeline runs without
 * crawling sitemaps or hitting the network. */
function fakeSource(urls: string[]): RecipeSource {
  return {
    name: 'fake',
    async *discover(): AsyncIterable<DiscoveredUrl> {
      for (const url of urls) {
        yield { url, sourceName: 'fake', sourceHost: new URL(url).hostname };
      }
    },
  };
}

function jsonLdPage(title: string, ingredients: string[]): string {
  const ld = { '@type': 'Recipe', name: title, recipeIngredient: ingredients };
  return `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify(
    ld,
  )}</script></head><body></body></html>`;
}

test('runDiscover fetches, extracts via JSON-LD, and ranks by coverage', async () => {
  const page = jsonLdPage('Lentil Lemon Soup', ['1 cup lentils', '1 lemon', 'salt']);
  const result = await runDiscover(
    { ingredients: ['lentils', 'lemon'] },
    () => {},
    {
      source: fakeSource(['https://example.com/lentil-soup']),
      fetchUrl: async (url) => ({ url, status: 200, body: page, fromCache: false }),
    },
  );
  assert.equal(result.urlsVisited, 1);
  assert.equal(result.extracted, 1);
  assert.equal(result.kept.length, 1);
  assert.equal(result.kept[0]!.candidate.title, 'Lentil Lemon Soup');
  assert.equal(result.kept[0]!.coverage, 1); // both query ingredients present
  assert.equal(result.usedWeb, false);
});

test('runDiscover skips non-200 responses and reports them via onProgress', async () => {
  const lines: string[] = [];
  const result = await runDiscover(
    { ingredients: [] },
    (l) => lines.push(l),
    {
      source: fakeSource(['https://example.com/gone']),
      fetchUrl: async (url) => ({ url, status: 404, body: '', fromCache: false }),
    },
  );
  assert.equal(result.urlsVisited, 1);
  assert.equal(result.extracted, 0);
  assert.equal(result.kept.length, 0);
  assert.match(lines.join('\n'), /HTTP 404/);
});

test('runDiscover surfaces fetch errors as progress, not throws', async () => {
  const lines: string[] = [];
  const result = await runDiscover(
    { ingredients: [] },
    (l) => lines.push(l),
    {
      source: fakeSource(['https://example.com/boom']),
      fetchUrl: async () => {
        throw new Error('connection reset');
      },
    },
  );
  assert.equal(result.kept.length, 0);
  assert.match(lines.join('\n'), /error: connection reset/);
});
