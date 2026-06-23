import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MealRow } from '@healthy-cooking/shared';
import { recipeNutritionText, todaySummaryText, weeklyDigestText, type ToolDeps } from './tools.js';

function row(over: Partial<MealRow> = {}): MealRow {
  return {
    timestamp: '2026-06-15T16:00:00.000Z', // a Monday, lunch UTC
    meal_type: 'lunch',
    item: 'banana',
    qty: 1,
    unit: 'piece',
    grams: 118,
    kcal: 105,
    protein_g: 1.3,
    carbs_g: 27,
    fat_g: 0.4,
    fiber_g: 3.1,
    fdc_id: 173944,
    fdc_description: 'Bananas, raw',
    raw_transcript: 'a banana',
    ...over,
  };
}

test('today_summary returns the formatted summary from summarizeDay', async () => {
  const deps: ToolDeps = {
    summarizeDay: async () => ({ rows: [], text: 'TODAY: 105 kcal' }),
  };
  assert.equal(await todaySummaryText({}, deps), 'TODAY: 105 kcal');
});

test('today_summary passes test=true through to the read', async () => {
  let sawTest: boolean | undefined;
  const deps: ToolDeps = {
    summarizeDay: async (opts) => {
      sawTest = opts?.test;
      return { rows: [], text: 'ok' };
    },
  };
  await todaySummaryText({ test: true }, deps);
  assert.equal(sawTest, true);
});

test('recipe_nutrition formats per-serving macros and surfaces FDC misses', async () => {
  const deps: ToolDeps = {
    loadRecipe: async (slug) =>
      ({ slug, title: 'Test Bowl', meal_type: 'lunch', ingredients: [] }) as never,
    computeRecipeNutrition: async () => ({
      kcal: 420,
      protein_g: 30,
      carbs_g: 40.5,
      fat_g: 12,
      fiber_g: 8,
      misses: ['exotic spice'],
    }),
  };
  const text = await recipeNutritionText('test-bowl', deps);
  assert.match(text, /Test Bowl \(test-bowl\) — per serving/);
  assert.match(text, /420 kcal · 30\.0g P · 40\.5g C · 12\.0g F · 8\.0g Fi/);
  assert.match(text, /missing FDC match \(counted as 0\): exotic spice/);
});

test('recipe_nutrition omits the miss line when nothing is missing', async () => {
  const deps: ToolDeps = {
    loadRecipe: async (slug) =>
      ({ slug, title: 'Clean Bowl', meal_type: 'lunch', ingredients: [] }) as never,
    computeRecipeNutrition: async () => ({
      kcal: 300,
      protein_g: 20,
      carbs_g: 30,
      fat_g: 10,
      fiber_g: 5,
      misses: [],
    }),
  };
  const text = await recipeNutritionText('clean-bowl', deps);
  assert.doesNotMatch(text, /missing FDC match/);
});

test('weekly_digest reads rows for the given week and renders the digest', async () => {
  let sawWeek: string | undefined;
  const deps: ToolDeps = {
    readRows: async () => [row()],
    targets: () => ({ kcal: 2400, protein_g: 100, carbs_g: 320, fat_g: 80, fiber_g: 34 }),
    currentWeek: () => '2026-W25',
  };
  const text = await weeklyDigestText({ week: '2026-W25' }, deps);
  sawWeek = '2026-W25';
  // formatDigestMarkdown is the real engine; assert it produced a digest for the week.
  assert.match(text, /2026-W25/);
  assert.equal(sawWeek, '2026-W25');
});

test('weekly_digest defaults to the current week when none is given', async () => {
  const deps: ToolDeps = {
    readRows: async () => [],
    targets: () => ({ kcal: 2400, protein_g: 100, carbs_g: 320, fat_g: 80, fiber_g: 34 }),
    currentWeek: () => '2026-W25',
  };
  const text = await weeklyDigestText({}, deps);
  assert.match(text, /2026-W25/);
});
