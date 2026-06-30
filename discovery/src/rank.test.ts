import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DiscoveryQuery, RecipeCandidate } from '@healthy-cooking/shared';
import {
  classifyDishType,
  detectWords,
  ingredientCoverage,
  rankCandidates,
} from './rank.js';

function makeCandidate(overrides: Partial<RecipeCandidate> = {}): RecipeCandidate {
  return {
    url: 'https://example.com/recipe',
    sourceHost: 'example.com',
    title: 'Test Recipe',
    author: null,
    ingredients: [],
    category: null,
    cuisine: null,
    recipeYield: null,
    description: null,
    image: null,
    datePublished: null,
    license: null,
    ...overrides,
  };
}

function makeQuery(overrides: Partial<DiscoveryQuery> = {}): DiscoveryQuery {
  return {
    ingredients: [],
    ...overrides,
  };
}

// --- detectWords ------------------------------------------------------------

test('detectWords matches whole words with simple pluralization', () => {
  const found = detectWords(['1 cup lentils', '2 cloves garlic'], ['lentil', 'rice']);
  assert.deepEqual(found, ['lentil']);
});

test('detectWords does not false-positive inside other words', () => {
  // "ham" must not match "hamster"; "lard" must not match "collard"
  const found = detectWords(['1 cup collard greens', 'pet hamster food'], ['lard', 'ham']);
  assert.deepEqual(found, []);
});

test('detectWords is case-insensitive', () => {
  const found = detectWords(['1 lb CHICKEN thighs'], ['chicken']);
  assert.deepEqual(found, ['chicken']);
});

// --- ingredientCoverage -----------------------------------------------------

test('ingredientCoverage is 0 when query has no ingredients', () => {
  const c = makeCandidate({ ingredients: ['salt', 'pepper'] });
  const { coverage, matched } = ingredientCoverage(c, []);
  assert.equal(coverage, 0);
  assert.deepEqual(matched, []);
});

test('ingredientCoverage counts matched query terms', () => {
  const c = makeCandidate({
    ingredients: ['1 cup lentils', '2 leaves kale', '1 tbsp olive oil'],
  });
  const result = ingredientCoverage(c, ['lentil', 'kale', 'beef']);
  assert.equal(result.matched.length, 2);
  assert.ok(result.matched.includes('lentil'));
  assert.ok(result.matched.includes('kale'));
  assert.equal(result.coverage, 2 / 3);
});

// --- classifyDishType -------------------------------------------------------

test('classifyDishType returns unknown for null/missing category', () => {
  assert.equal(classifyDishType(null, 'main'), 'unknown');
});

test('classifyDishType matches "Dinner" as main', () => {
  assert.equal(classifyDishType('Dinner', 'main'), 'matches');
  assert.equal(classifyDishType('Dinner', 'side'), 'mismatch');
});

test('classifyDishType returns unknown for non-main/non-side categories', () => {
  // Categories like "Vegetarian" or "Italian" don't classify as either —
  // keep the candidate; let coverage signal do the work.
  assert.equal(classifyDishType('Vegetarian', 'main'), 'unknown');
  assert.equal(classifyDishType("Jamie's 5 Ingredients", 'main'), 'unknown');
});

// --- rankCandidates ---------------------------------------------------------

test('rankCandidates drops candidates whose ingredients contain excluded proteins', () => {
  const candidates = [
    makeCandidate({ title: 'Beef Wellington', ingredients: ['1.5 lb beef fillet'] }),
    makeCandidate({ title: 'BBQ Pulled Pork', ingredients: ['4 lb pork shoulder'] }),
    makeCandidate({ title: 'Chicken Pad Thai', ingredients: ['1 lb chicken breast'] }),
  ];
  const { kept, dropped } = rankCandidates(candidates, makeQuery());
  assert.equal(kept.length, 1);
  assert.equal(kept[0]!.candidate.title, 'Chicken Pad Thai');
  assert.equal(dropped.length, 2);
  assert.ok(dropped[0]!.reasons[0]!.includes('excluded protein'));
});

test('rankCandidates drops when --proteins is set and no overlap', () => {
  const candidates = [
    makeCandidate({ title: 'Tofu Stir Fry', ingredients: ['14 oz firm tofu', 'broccoli'] }),
    makeCandidate({ title: 'Chicken Caesar', ingredients: ['1 lb chicken', 'romaine'] }),
  ];
  const { kept, dropped } = rankCandidates(
    candidates,
    makeQuery({ proteins: ['tofu'] }),
  );
  assert.equal(kept.length, 1);
  assert.equal(kept[0]!.candidate.title, 'Tofu Stir Fry');
  assert.equal(dropped.length, 1);
  assert.ok(dropped[0]!.reasons[0]!.includes('no requested protein'));
});

test('rankCandidates orders by score: higher coverage wins', () => {
  const candidates = [
    makeCandidate({
      title: 'Two-Match',
      ingredients: ['lentils', 'kale', 'salt'],
    }),
    makeCandidate({
      title: 'One-Match',
      ingredients: ['lentils', 'salt'],
    }),
  ];
  const { kept } = rankCandidates(
    candidates,
    makeQuery({ ingredients: ['lentil', 'kale'] }),
  );
  assert.equal(kept.length, 2);
  assert.equal(kept[0]!.candidate.title, 'Two-Match');
  assert.equal(kept[0]!.coverage, 1);
  assert.equal(kept[1]!.candidate.title, 'One-Match');
  assert.equal(kept[1]!.coverage, 0.5);
  assert.ok(kept[0]!.score > kept[1]!.score);
});

test('rankCandidates applies dish-type-match +10 and protein +5 boosts', () => {
  const c = makeCandidate({
    title: 'Chicken Dinner',
    category: 'Dinner',
    ingredients: ['1 lb chicken'],
  });
  const { kept } = rankCandidates([c], makeQuery({ dishType: 'main' }));
  assert.equal(kept.length, 1);
  // Coverage 0 (no query ingredients) + 10 (dish-type match) + 5 (protein detected)
  assert.equal(kept[0]!.score, 15);
  assert.equal(kept[0]!.dishTypeMatch, 'matches');
  assert.deepEqual(kept[0]!.proteinsDetected, ['chicken']);
});

test('rankCandidates drops dish-type mismatches when --type is set', () => {
  const candidates = [
    makeCandidate({ title: 'Side Salad', category: 'Salad', ingredients: ['lettuce'] }),
    makeCandidate({ title: 'Main Dish', category: 'Dinner', ingredients: ['rice'] }),
  ];
  const { kept, dropped } = rankCandidates(candidates, makeQuery({ dishType: 'main' }));
  assert.equal(kept.length, 1);
  assert.equal(kept[0]!.candidate.title, 'Main Dish');
  assert.equal(dropped.length, 1);
  assert.ok(dropped[0]!.reasons[0]!.includes('dish-type mismatch'));
});

test('rankCandidates keeps candidates with unknown dish type when --type is set', () => {
  // "Vegetarian" doesn't classify as main or side — should not be dropped
  // just because the user asked for --type=main. Coverage signal handles it.
  const c = makeCandidate({
    title: 'Vegetarian Stew',
    category: 'Vegetarian',
    ingredients: ['lentils', 'carrots'],
  });
  const { kept, dropped } = rankCandidates([c], makeQuery({ dishType: 'main' }));
  assert.equal(kept.length, 1);
  assert.equal(dropped.length, 0);
  assert.equal(kept[0]!.dishTypeMatch, 'unknown');
});

test('rankCandidates returns empty kept/dropped on empty input', () => {
  const { kept, dropped } = rankCandidates([], makeQuery());
  assert.equal(kept.length, 0);
  assert.equal(dropped.length, 0);
});

test('rankCandidates drops below-floor candidates with a reason', () => {
  const candidates = [
    makeCandidate({ title: 'Two-Match', ingredients: ['lentils', 'kale', 'salt'] }),
    makeCandidate({ title: 'One-Match', ingredients: ['lentils', 'salt'] }),
  ];
  // Query of 3 ingredients: Two-Match covers 2/3 (≈67), One-Match 1/3 (≈33).
  // A floor of 50 keeps the first, drops the second.
  const { kept, dropped } = rankCandidates(
    candidates,
    makeQuery({ ingredients: ['lentil', 'kale', 'rice'] }),
    { minScore: 50 },
  );
  assert.equal(kept.length, 1);
  assert.equal(kept[0]!.candidate.title, 'Two-Match');
  assert.equal(dropped.length, 1);
  assert.equal(dropped[0]!.candidate.title, 'One-Match');
  assert.match(dropped[0]!.reasons[0]!, /below floor 50/);
});

test('rankCandidates ignores the floor when the query has no ingredients', () => {
  // Bonus-only scoring (≤15) would be nuked by any real floor; with no
  // ingredients there's no coverage signal, so the floor must not apply.
  const c = makeCandidate({ title: 'Chicken Dinner', category: 'Dinner', ingredients: ['chicken'] });
  const { kept, dropped } = rankCandidates([c], makeQuery({ dishType: 'main' }), {
    minScore: 35,
  });
  assert.equal(kept.length, 1);
  assert.equal(dropped.length, 0);
});

test('rankCandidates with minScore 0 (or unset) applies no floor', () => {
  const c = makeCandidate({ title: 'Weak', ingredients: ['lentils'] });
  const q = makeQuery({ ingredients: ['lentil', 'kale', 'rice', 'tofu'] }); // 1/4 = 25
  assert.equal(rankCandidates([c], q, { minScore: 0 }).kept.length, 1);
  assert.equal(rankCandidates([c], q).kept.length, 1);
});
