import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FdcFood } from '@healthy-cooking/shared';
import { buildRecipeRow, computeRecipeNutrition, type RecipeNutrition } from './nutrition.js';
import type { LoadedRecipe } from './recipe.js';

/** A fake FDC backend: maps ingredient name → per-100g food (or null miss). */
function fakeLookup(table: Record<string, FdcFood | null>) {
  return async (query: string): Promise<FdcFood | null> => table[query] ?? null;
}

function food(description: string, n: FdcFood['nutrients']): FdcFood {
  return { fdc_id: 1, description, data_type: 'SR Legacy', nutrients: n };
}

const recipe = (ingredients: LoadedRecipe['ingredients']): LoadedRecipe => ({
  slug: 'test',
  title: 'Test',
  meal_type: 'dinner',
  ingredients,
});

test('sums per-100g nutrients scaled to each ingredient grams', async () => {
  const r = recipe([
    { name: 'chicken', qty: 1, unit: 'breast', grams: 200 }, // 2× the per-100g
    { name: 'rice', qty: 1, unit: 'cup', grams: 50 }, // 0.5× the per-100g
  ]);
  const n = await computeRecipeNutrition(
    r,
    fakeLookup({
      chicken: food('Chicken', { kcal: 165, protein_g: 31, carbs_g: 0, fat_g: 3.6, fiber_g: 0 }),
      rice: food('Rice', { kcal: 130, protein_g: 2.7, carbs_g: 28, fat_g: 0.3, fiber_g: 0.4 }),
    }),
  );
  // chicken×2 + rice×0.5: kcal 330 + 65 = 395; protein 62 + 1.35 = 63.4 (round1)
  assert.equal(n.kcal, 395);
  assert.equal(n.protein_g, 63.4);
  assert.equal(n.carbs_g, 14); // 0 + 14
  assert.equal(n.fat_g, 7.4); // 7.2 + 0.15 = 7.35 → 7.4
  assert.equal(n.fiber_g, 0.2); // 0 + 0.2
  assert.deepEqual(n.misses, []);
});

test('an ingredient with no FDC match is flagged and contributes 0', async () => {
  const r = recipe([
    { name: 'tofu', qty: 1, unit: 'block', grams: 100 },
    { name: 'furikake', qty: 1, unit: 'tbsp', grams: 6 }, // no match
  ]);
  const n = await computeRecipeNutrition(
    r,
    fakeLookup({
      tofu: food('Tofu', { kcal: 144, protein_g: 17, carbs_g: 3, fat_g: 9, fiber_g: 2 }),
      furikake: null,
    }),
  );
  assert.equal(n.kcal, 144); // furikake adds 0
  assert.equal(n.protein_g, 17);
  assert.deepEqual(n.misses, ['furikake']);
});

test('a matched food missing a nutrient contributes 0 for it (never fabricated)', async () => {
  const r = recipe([{ name: 'oil', qty: 1, unit: 'tbsp', grams: 14 }]);
  // Oil reports kcal + fat but no fiber/protein/carbs.
  const n = await computeRecipeNutrition(
    r,
    fakeLookup({ oil: food('Olive oil', { kcal: 884, fat_g: 100 }) }),
  );
  assert.equal(n.kcal, 124); // 884 × 0.14 = 123.76 → 124
  assert.equal(n.fat_g, 14);
  assert.equal(n.protein_g, 0);
  assert.equal(n.fiber_g, 0);
  assert.deepEqual(n.misses, []); // food matched; only specific nutrients absent
});

const nut = (over: Partial<RecipeNutrition> = {}): RecipeNutrition => ({
  kcal: 600,
  protein_g: 30,
  carbs_g: 65,
  fat_g: 20,
  fiber_g: 12,
  misses: [],
  ...over,
});

test('buildRecipeRow makes a composite serving row (null fdc, grams summed)', () => {
  const r = recipe([
    { name: 'lentils', qty: 1, unit: 'cup', grams: 200 },
    { name: 'onion', qty: 1, unit: 'cup', grams: 110 },
  ]);
  r.title = 'Spiced Lentil Bowl';
  const row = buildRecipeRow(r, nut(), 1, 'dinner', '2026-06-10T17:00:00.000Z', 'my lentil bowl');
  assert.equal(row.item, 'Spiced Lentil Bowl');
  assert.equal(row.qty, 1);
  assert.equal(row.unit, 'serving');
  assert.equal(row.grams, 310); // 200 + 110, one serving
  assert.equal(row.kcal, 600);
  assert.equal(row.protein_g, 30);
  assert.equal(row.fdc_id, null); // a composite is not a single FDC food
  assert.equal(row.fdc_description, null);
  assert.equal(row.meal_type, 'dinner');
});

test('buildRecipeRow scales nutrition and grams by servings', () => {
  const r = recipe([{ name: 'lentils', qty: 1, unit: 'cup', grams: 200 }]);
  const row = buildRecipeRow(r, nut(), 2, 'dinner', '2026-06-10T17:00:00.000Z', 'two bowls');
  assert.equal(row.qty, 2);
  assert.equal(row.grams, 400); // 200 × 2
  assert.equal(row.kcal, 1200); // 600 × 2
  assert.equal(row.protein_g, 60);
  assert.equal(row.fiber_g, 24);
});
