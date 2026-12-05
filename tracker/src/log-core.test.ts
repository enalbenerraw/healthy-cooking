import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FdcFood, MealRow, ParsedMeal } from '@healthy-cooking/shared';
import { parseDateArg } from './date.js';
import { prepareLog, recipeServings, summarizeDay, type LogDeps } from './log-core.js';
import type { LoadedRecipe } from './recipe.js';

function food(description: string, n: FdcFood['nutrients']): FdcFood {
  return { fdc_id: 42, description, data_type: 'SR Legacy', nutrients: n };
}

/** A fake FDC backend: maps ingredient name → per-100g food (or null miss). */
function fakeLookup(table: Record<string, FdcFood | null>) {
  return async (query: string): Promise<FdcFood | null> => table[query] ?? null;
}

/** Deps with a no-op recipe library and a parse that returns a fixed meal. */
function textDeps(parsed: ParsedMeal, table: Record<string, FdcFood | null>): LogDeps {
  return {
    parse: async () => parsed,
    listRecipes: async () => [],
    lookup: fakeLookup(table),
  };
}

const chicken = food('Chicken breast', { kcal: 165, protein_g: 31, carbs_g: 0, fat_g: 3.6, fiber_g: 0 });

test('text path: FDC hit builds a scaled row, miss yields null nutrients', async () => {
  const parsed: ParsedMeal = {
    meal_type: 'lunch',
    items: [
      { name: 'chicken', qty: 1, unit: 'breast', grams: 200 },
      { name: 'mystery sauce', qty: 1, unit: 'tbsp', grams: 15 },
    ],
  };
  const prepared = await prepareLog(
    { kind: 'text', transcript: 'chicken and mystery sauce' },
    textDeps(parsed, { chicken, 'mystery sauce': null }),
  );

  assert.equal(prepared.rows.length, 2);
  // chicken 200g = 2× per-100g: 330 kcal, 62 g protein
  assert.equal(prepared.rows[0].kcal, 330);
  assert.equal(prepared.rows[0].protein_g, 62);
  assert.equal(prepared.rows[0].fdc_id, 42);
  assert.equal(prepared.rows[0].raw_transcript, 'chicken and mystery sauce');
  // miss → null nutrients, never fabricated
  assert.equal(prepared.rows[1].kcal, null);
  assert.equal(prepared.rows[1].fdc_id, null);
  assert.deepEqual(prepared.misses, ['mystery sauce']);
  assert.deepEqual(
    prepared.resolutions.map((r) => r.kind),
    ['fdc', 'fdc-miss'],
  );
});

test('recipe_slug item resolves to one composite row from recipe nutrition', async () => {
  const parsed: ParsedMeal = {
    meal_type: 'dinner',
    items: [{ name: 'my lentil bowl', qty: 2, unit: 'serving', grams: 0, recipe_slug: 'lentil-bowl' }],
  };
  const recipe: LoadedRecipe = {
    slug: 'lentil-bowl',
    title: 'Lentil Bowl',
    meal_type: 'dinner',
    ingredients: [{ name: 'lentils', qty: 1, unit: 'cup', grams: 100 }],
  };
  const prepared = await prepareLog(
    { kind: 'text', transcript: 'two lentil bowls' },
    {
      parse: async () => parsed,
      listRecipes: async () => [],
      loadRecipe: async () => recipe,
      lookup: fakeLookup({ lentils: food('Lentils', { kcal: 116, protein_g: 9, carbs_g: 20, fat_g: 0.4, fiber_g: 8 }) }),
    },
  );

  assert.equal(prepared.rows.length, 1);
  const row: MealRow = prepared.rows[0];
  assert.equal(row.item, 'Lentil Bowl');
  assert.equal(row.qty, 2); // servings
  assert.equal(row.fdc_id, null); // composite, not a single FDC food
  assert.equal(row.kcal, 232); // 116 × 2 servings
  assert.equal(prepared.resolutions[0].kind, 'recipe');
});

test('a recipe named by weight logs that weight, not that many servings', async () => {
  // "four ounces of my egg salad" once logged 4 servings (1,920 g).
  const parsed: ParsedMeal = {
    meal_type: 'lunch',
    items: [{ name: 'egg salad', qty: 4, unit: 'oz', grams: 113, recipe_slug: 'lentil-bowl' }],
  };
  const recipe: LoadedRecipe = {
    slug: 'lentil-bowl',
    title: 'Lentil Bowl',
    meal_type: 'dinner',
    ingredients: [{ name: 'lentils', qty: 1, unit: 'cup', grams: 100 }],
  };
  const prepared = await prepareLog(
    { kind: 'text', transcript: 'four ounces of lentil bowl' },
    {
      parse: async () => parsed,
      listRecipes: async () => [],
      loadRecipe: async () => recipe,
      lookup: fakeLookup({ lentils: food('Lentils', { kcal: 116, protein_g: 9, carbs_g: 20, fat_g: 0.4, fiber_g: 8 }) }),
    },
  );
  const row = prepared.rows[0]!;
  assert.equal(row.qty, 1.13); // 113 g over a 100 g serving
  assert.equal(row.grams, 113);
  assert.equal(row.kcal, 131); // 116 × 1.13
});

test('recipeServings: counts are servings, measures convert through grams', () => {
  assert.equal(recipeServings({ qty: 2, unit: 'serving', grams: 0 }, 400), 2);
  assert.equal(recipeServings({ qty: 1, unit: 'bowl', grams: 350 }, 400), 1);
  assert.equal(recipeServings({ qty: 1, unit: 'cup', grams: 200 }, 400), 0.5);
  assert.equal(recipeServings({ qty: 4, unit: 'oz', grams: 113 }, 480), 0.24);
  assert.equal(recipeServings({ qty: 0, unit: 'serving', grams: 0 }, 400), 1);
});

test('unresolvable recipe_slug falls back to a plain FDC lookup', async () => {
  const parsed: ParsedMeal = {
    meal_type: 'snack',
    items: [{ name: 'ghost bowl', qty: 1, unit: 'serving', grams: 150, recipe_slug: 'does-not-exist' }],
  };
  const prepared = await prepareLog(
    { kind: 'text', transcript: 'a ghost bowl' },
    {
      parse: async () => parsed,
      listRecipes: async () => [],
      loadRecipe: async () => {
        throw new Error('not found');
      },
      lookup: fakeLookup({ 'ghost bowl': null }),
    },
  );

  assert.deepEqual(
    prepared.resolutions.map((r) => r.kind),
    ['recipe-missing', 'fdc-miss'],
  );
  assert.equal(prepared.rows.length, 1);
  assert.equal(prepared.rows[0].fdc_id, null);
  assert.deepEqual(prepared.misses, ['ghost bowl']);
});

test('recipe path uses exact ingredient grams and sets the header', async () => {
  const recipe: LoadedRecipe = {
    slug: 'sunday-scramble',
    title: 'Sunday Scramble',
    meal_type: 'breakfast',
    ingredients: [{ name: 'eggs', qty: 2, unit: 'egg', grams: 100 }],
  };
  const prepared = await prepareLog(
    { kind: 'recipe', recipeSlug: 'sunday-scramble' },
    {
      loadRecipe: async () => recipe,
      lookup: fakeLookup({ eggs: food('Egg', { kcal: 143, protein_g: 13, carbs_g: 0.7, fat_g: 9.5, fiber_g: 0 }) }),
    },
  );

  assert.deepEqual(prepared.recipe, { title: 'Sunday Scramble', slug: 'sunday-scramble' });
  assert.equal(prepared.transcript, '[recipe:sunday-scramble]');
  assert.equal(prepared.rows.length, 1);
  assert.equal(prepared.rows[0].grams, 100); // exact, not estimated
  assert.equal(prepared.rows[0].kcal, 143);
});

test('--date backdates every row to noon local of that day', async () => {
  const parsed: ParsedMeal = {
    meal_type: 'lunch',
    items: [{ name: 'chicken', qty: 1, unit: 'breast', grams: 100 }],
  };
  const prepared = await prepareLog(
    { kind: 'text', transcript: 'chicken', date: '2026-06-03' },
    textDeps(parsed, { chicken }),
  );
  assert.equal(prepared.timestamp, parseDateArg('2026-06-03').toISOString());
  assert.equal(prepared.rows[0].timestamp, prepared.timestamp);
});

test('summarizeDay reads rows and formats a summary, passing the test flag', async () => {
  const rows: MealRow[] = [
    {
      timestamp: new Date('2026-06-17T17:00:00Z').toISOString(),
      meal_type: 'lunch',
      item: 'chicken',
      qty: 1,
      unit: 'breast',
      grams: 200,
      kcal: 330,
      protein_g: 62,
      carbs_g: 0,
      fat_g: 7.2,
      fiber_g: 0,
      fdc_id: 42,
      fdc_description: 'Chicken breast',
      raw_transcript: 'chicken',
    },
  ];
  let sawTest: boolean | undefined;
  const { rows: out, text } = await summarizeDay(
    { test: true, ref: new Date('2026-06-17T18:00:00Z') },
    {
      readRows: async (opts) => {
        sawTest = opts?.test;
        return rows;
      },
    },
  );
  assert.equal(sawTest, true);
  assert.equal(out.length, 1);
  assert.match(text, /330/); // the day's kcal total shows up in the summary
});

test('summarizeDay returns only the local day\'s rows, with totals and the date', async () => {
  const base: MealRow = {
    timestamp: '',
    meal_type: 'lunch',
    item: 'chicken',
    qty: 1,
    unit: 'breast',
    grams: 200,
    kcal: 330,
    protein_g: 62,
    carbs_g: 0,
    fat_g: 7.2,
    fiber_g: 0,
    fdc_id: 42,
    fdc_description: 'Chicken breast',
    raw_transcript: 'chicken',
  };
  const rows: MealRow[] = [
    { ...base, timestamp: new Date(2026, 5, 16, 12, 0, 0).toISOString(), item: 'yesterday' },
    { ...base, timestamp: new Date(2026, 5, 17, 8, 0, 0).toISOString(), item: 'am' },
    { ...base, timestamp: new Date(2026, 5, 17, 21, 30, 0).toISOString(), item: 'late', kcal: null },
  ];
  const day = await summarizeDay({ ref: new Date(2026, 5, 17, 23, 0, 0) }, { readRows: async () => rows });
  assert.equal(day.date, '2026-06-17');
  assert.deepEqual(day.rows.map((r) => r.item), ['am', 'late']);
  assert.equal(day.totals.kcal, 330);
  assert.equal(day.totals.protein_g, 124);
  assert.equal(day.totals.missingNutrition, 1);
});

test('items are looked up concurrently but rows keep the order they were said', async () => {
  const parsed: ParsedMeal = {
    meal_type: 'breakfast',
    items: [
      { name: 'slow', qty: 1, unit: 'piece', grams: 100 },
      { name: 'fast', qty: 1, unit: 'piece', grams: 100 },
      { name: 'miss', qty: 1, unit: 'piece', grams: 100 },
    ],
  };
  let inFlight = 0;
  let maxInFlight = 0;
  const delays: Record<string, number> = { slow: 40, fast: 5, miss: 20 };
  const prepared = await prepareLog(
    { kind: 'text', transcript: 'slow, fast, miss' },
    {
      parse: async () => parsed,
      listRecipes: async () => [],
      lookup: async (q) => {
        maxInFlight = Math.max(maxInFlight, ++inFlight);
        await new Promise((r) => setTimeout(r, delays[q]));
        inFlight--;
        return q === 'miss' ? null : food(q, { kcal: 100 });
      },
    },
  );
  assert.equal(maxInFlight, 3);
  assert.deepEqual(prepared.rows.map((r) => r.item), ['slow', 'fast', 'miss']);
  assert.deepEqual(prepared.misses, ['miss']);
});
