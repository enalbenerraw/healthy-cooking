import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Normalization } from './normalize.js';
import type { ParsedPaprikaRecipe } from './paprika.js';
import { buildImportedRecipe, formatImportReport, planImport } from './import-paprika.js';

function recipe(overrides: Partial<ParsedPaprikaRecipe> = {}): ParsedPaprikaRecipe {
  return {
    name: 'Lemon Dill Salmon',
    ingredients: ['1 lb salmon', '2 tbsp dill', 'salt'],
    directions: 'Season the salmon.\n\nBake at 400F for 12 minutes.',
    notes: '',
    source: '',
    sourceUrl: '',
    servings: '4',
    categories: ['Dinner'],
    ...overrides,
  };
}

function fakeNormalize(prop: Partial<Normalization> = {}): Normalization {
  return {
    servings: 1,
    meal_type: 'dinner',
    lines: [
      { kind: 'row', name: 'salmon', qty: 1, unit: 'lb', grams: 450 },
      { kind: 'row', name: 'dill', qty: 2, unit: 'tbsp', grams: 4 },
      { kind: 'skip', reason: 'seasoning' },
    ],
    ...prop,
  };
}

test('planImport classifies by source URL presence', () => {
  const recipes = [
    recipe({ name: 'Found One', sourceUrl: 'https://www.seriouseats.com/found-one' }),
    recipe({ name: 'My Own Thing', sourceUrl: '' }),
  ];
  const { items, skipped } = planImport(recipes, new Set());
  assert.equal(skipped.length, 0);
  assert.equal(items.length, 2);
  assert.equal(items[0]!.subtype, 'found');
  assert.equal(items[1]!.subtype, 'original');
  assert.equal(items[0]!.slug, 'found-one');
  assert.equal(items[1]!.slug, 'my-own-thing');
});

test('planImport skips recipes with no ingredients and reports why', () => {
  const recipes = [recipe({ name: 'Empty', ingredients: [] })];
  const { items, skipped } = planImport(recipes, new Set());
  assert.equal(items.length, 0);
  assert.equal(skipped.length, 1);
  assert.equal(skipped[0]!.name, 'Empty');
  assert.match(skipped[0]!.reason, /no ingredient/);
});

test('planImport dedupes slugs against existing library and within the batch', () => {
  const recipes = [
    recipe({ name: 'Salmon Bowl' }),
    recipe({ name: 'Salmon Bowl' }),
  ];
  const { items } = planImport(recipes, new Set(['salmon-bowl']));
  assert.equal(items[0]!.slug, 'salmon-bowl-2');
  assert.equal(items[1]!.slug, 'salmon-bowl-3');
});

test('buildImportedRecipe writes a found recipe with source block and no reproduced directions', async () => {
  const r = recipe({
    sourceUrl: 'https://www.seriouseats.com/lemon-dill-salmon',
    source: 'Serious Eats',
    directions: 'Secret method text that must not leak into the found body.',
    notes: 'Great with rice.',
  });
  const { items } = planImport([r], new Set());
  const built = await buildImportedRecipe(items[0]!, { normalize: async () => fakeNormalize(), today: '2026-08-03' });

  assert.equal(built.rowCount, 2);
  assert.equal(built.skipCount, 1);
  assert.match(built.content, /subtype: found/);
  assert.match(built.content, /url: "https:\/\/www\.seriouseats\.com\/lemon-dill-salmon"/);
  assert.match(built.content, /author: "Serious Eats"/);
  assert.match(built.content, /Great with rice\./);
  assert.doesNotMatch(built.content, /Secret method text/);
});

test('buildImportedRecipe writes an original recipe with the method carried into the body', async () => {
  const r = recipe({ sourceUrl: '', directions: 'Season the salmon.\n\nBake at 400F for 12 minutes.' });
  const { items } = planImport([r], new Set());
  const built = await buildImportedRecipe(items[0]!, { normalize: async () => fakeNormalize(), today: '2026-08-03' });

  assert.match(built.content, /subtype: original/);
  assert.doesNotMatch(built.content, /^source:/m);
  assert.match(built.content, /## Method/);
  assert.match(built.content, /1\. Season the salmon\./);
  assert.match(built.content, /2\. Bake at 400F for 12 minutes\./);
});

test('buildImportedRecipe retries a transient normalize failure and succeeds', async () => {
  const r = recipe();
  const { items } = planImport([r], new Set());
  let calls = 0;
  const flaky = async () => {
    calls++;
    if (calls < 3) throw new Error('AI returned 2 lines for 3 inputs. Aborting.');
    return fakeNormalize();
  };
  const built = await buildImportedRecipe(items[0]!, { normalize: flaky, today: '2026-08-03' });
  assert.equal(calls, 3);
  assert.equal(built.rowCount, 2);
});

test('buildImportedRecipe gives up after maxAttempts and throws the last error', async () => {
  const r = recipe();
  const { items } = planImport([r], new Set());
  let calls = 0;
  const alwaysFails = async () => {
    calls++;
    throw new Error('persistent failure');
  };
  await assert.rejects(
    buildImportedRecipe(items[0]!, { normalize: alwaysFails, today: '2026-08-03', maxAttempts: 2 }),
    /persistent failure/,
  );
  assert.equal(calls, 2);
});

test('formatImportReport summarizes written, skipped, and failed recipes', () => {
  const r = recipe();
  const item = planImport([r], new Set()).items[0]!;
  const built = [{ item, mealType: 'dinner', rowCount: 2, skipCount: 1, content: '' }];
  const report = formatImportReport(built, [{ name: 'Empty', reason: 'no ingredients' }], [
    { name: 'Broken', error: 'AI returned 0 lines' },
  ]);
  assert.match(report, /1 recipe\(s\) ready to import/);
  assert.match(report, /Empty — no ingredients/);
  assert.match(report, /Broken — AI returned 0 lines/);
  assert.match(report, /1 original, 0 found/);
});
