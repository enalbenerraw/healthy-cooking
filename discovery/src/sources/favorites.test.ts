import assert from 'node:assert/strict';
import { test } from 'node:test';
import { passesUrlFilter } from './favorites.js';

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
