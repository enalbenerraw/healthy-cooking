import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ContentBlock } from '@anthropic-ai/sdk/resources/messages';
import type { DiscoveryQuery } from '@healthy-cooking/shared';
import { buildSearchPrompt, harvestUrls } from './websearch.js';

/** Minimal web_search_result block. */
function result(url: string) {
  return { type: 'web_search_result', url, title: 't', page_age: null, encrypted_content: 'x' };
}
/** Wrap results in a successful tool-result block. */
function toolResult(results: ReturnType<typeof result>[]): unknown {
  return { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: results };
}

function blocks(arr: unknown[]): ContentBlock[] {
  return arr as ContentBlock[];
}

test('harvestUrls collects result URLs with source name and host', () => {
  const content = blocks([
    { type: 'text', text: 'Here are some recipes', citations: null },
    toolResult([result('https://cooking.example.com/lemon-chicken'), result('https://b.test/tofu')]),
  ]);
  const urls = harvestUrls(content, 'web-search');
  assert.deepEqual(urls, [
    { url: 'https://cooking.example.com/lemon-chicken', sourceName: 'web-search', sourceHost: 'cooking.example.com' },
    { url: 'https://b.test/tofu', sourceName: 'web-search', sourceHost: 'b.test' },
  ]);
});

test('harvestUrls dedupes repeated URLs across blocks (first wins)', () => {
  const content = blocks([
    toolResult([result('https://a.test/x'), result('https://a.test/x')]),
    toolResult([result('https://a.test/x'), result('https://a.test/y')]),
  ]);
  assert.deepEqual(
    harvestUrls(content, 'web-search').map((u) => u.url),
    ['https://a.test/x', 'https://a.test/y'],
  );
});

test('harvestUrls skips error result blocks and malformed URLs', () => {
  const content = blocks([
    // An error block: content is an object, not an array.
    { type: 'web_search_tool_result', tool_use_id: 's1', content: { type: 'web_search_tool_result_error', error_code: 'max_uses_exceeded' } },
    toolResult([result('not-a-url'), result('https://ok.test/recipe')]),
  ]);
  assert.deepEqual(
    harvestUrls(content, 'web-search').map((u) => u.url),
    ['https://ok.test/recipe'],
  );
});

test('harvestUrls returns nothing when there are no search results', () => {
  const content = blocks([{ type: 'text', text: 'no tools used', citations: null }]);
  assert.deepEqual(harvestUrls(content, 'web-search'), []);
});

test('buildSearchPrompt includes ingredients and excludes beef/pork', () => {
  const query: DiscoveryQuery = { ingredients: ['chicken thigh', 'lemon'], dishType: 'main' };
  const prompt = buildSearchPrompt(query);
  assert.match(prompt, /chicken thigh, lemon/);
  assert.match(prompt, /main-dish/);
  assert.match(prompt, /do NOT return beef or pork/);
});

test('buildSearchPrompt surfaces an explicit protein allowlist', () => {
  const query: DiscoveryQuery = { ingredients: ['rice'], proteins: ['tofu', 'shrimp'] };
  assert.match(buildSearchPrompt(query), /Prioritize recipes built around: tofu, shrimp/);
});
