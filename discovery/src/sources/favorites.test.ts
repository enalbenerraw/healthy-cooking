import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractCandidateLinks, passesUrlFilter } from './favorites.js';

test('passesUrlFilter returns true when no pattern is configured', () => {
  assert.equal(passesUrlFilter('https://example.com/anything', undefined), true);
  assert.equal(passesUrlFilter('https://example.com/', undefined), true);
});

test('passesUrlFilter matches against the URL pathname, not the full URL', () => {
  const pattern = /^\/recipes\//;
  assert.equal(
    passesUrlFilter('https://example.com/recipes/lemon-soup', pattern),
    true,
  );
  // host contains 'recipes' but path doesn't — must not match the host
  assert.equal(
    passesUrlFilter('https://recipes.example.com/articles/x', pattern),
    false,
  );
});

test("passesUrlFilter handles Serious Eats' -recipe-<digits> shape correctly", () => {
  const pattern = /-recipe-\d+$/;
  // Real recipe URLs from the smoke test
  assert.equal(
    passesUrlFilter(
      'https://www.seriouseats.com/garlicky-gochujang-tomato-bucatini-recipe-11983201',
      pattern,
    ),
    true,
  );
  // Articles/tips/listicles end in just -<digits>
  assert.equal(
    passesUrlFilter('https://www.seriouseats.com/taste-test-english-muffins-11983207', pattern),
    false,
  );
  assert.equal(
    passesUrlFilter('https://www.seriouseats.com/how-to-care-for-nonstick-pans-11982763', pattern),
    false,
  );
  assert.equal(
    passesUrlFilter('https://www.seriouseats.com/13-cherry-tomato-recipes-11982077', pattern),
    false,
  );
  // Old-style recipes without -recipe- get filtered (acknowledged trade-off)
  assert.equal(
    passesUrlFilter('https://www.seriouseats.com/lowcountry-stew-chicken-5216238', pattern),
    false,
  );
});

test('passesUrlFilter returns false for malformed URLs instead of throwing', () => {
  assert.equal(passesUrlFilter('not-a-url', /./), false);
  assert.equal(passesUrlFilter('', /./), false);
});

test('extractCandidateLinks pulls same-host hrefs from a category-index page', () => {
  const html = `<!doctype html><html><body>
    <a href="https://www.example.com/recipes/lemon-soup/">Lemon Soup</a>
    <a href="/recipes/kale-salad/">Kale Salad</a>
    <a href="https://www.example.com/about/">About</a>
    <a href="https://twitter.com/example">Twitter</a>
    <a href="mailto:hi@example.com">Mail</a>
    <a>No href</a>
  </body></html>`;
  const links = extractCandidateLinks(html, 'https://www.example.com/recipes/', 'example.com');
  assert.deepEqual(links.sort(), [
    'https://www.example.com/about/',
    'https://www.example.com/recipes/kale-salad/',
    'https://www.example.com/recipes/lemon-soup/',
  ]);
});

test('extractCandidateLinks strips query/fragment for dedup', () => {
  const html = `<!doctype html><html><body>
    <a href="https://www.example.com/recipes/soup">Plain</a>
    <a href="https://www.example.com/recipes/soup?utm_source=newsletter">Tracked</a>
    <a href="https://www.example.com/recipes/soup#instructions">Anchored</a>
  </body></html>`;
  const links = extractCandidateLinks(html, 'https://www.example.com/', 'example.com');
  assert.deepEqual(links, ['https://www.example.com/recipes/soup']);
});

test('extractCandidateLinks normalizes leading www. in same-host comparison', () => {
  // Site host is stored without 'www.'; page links use the canonical
  // 'www.' form. Should still match.
  const html = `<a href="https://www.example.com/recipes/x">X</a>`;
  const links = extractCandidateLinks(html, 'https://www.example.com/', 'example.com');
  assert.deepEqual(links, ['https://www.example.com/recipes/x']);
});

test('extractCandidateLinks resolves relative hrefs against the index URL', () => {
  const html = `
    <a href="kale-salad/">Relative</a>
    <a href="/recipes/abs">Absolute path</a>
  `;
  const links = extractCandidateLinks(
    html,
    'https://www.example.com/recipes/category/',
    'example.com',
  );
  assert.deepEqual(links.sort(), [
    'https://www.example.com/recipes/abs',
    'https://www.example.com/recipes/category/kale-salad/',
  ]);
});

test('extractCandidateLinks skips malformed hrefs without throwing', () => {
  const html = `
    <a href="https://[bad-url">Invalid</a>
    <a href="https://www.example.com/recipes/ok">Valid</a>
  `;
  const links = extractCandidateLinks(html, 'https://www.example.com/', 'example.com');
  assert.deepEqual(links, ['https://www.example.com/recipes/ok']);
});
