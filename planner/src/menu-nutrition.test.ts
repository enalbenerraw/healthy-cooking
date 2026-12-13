import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse as parseYaml } from 'yaml';
import type { MealRow } from '@healthy-cooking/shared';
import type { LogInput, PreparedLog } from 'tracker/log-core';
import { mealTranscript, planMenuNutrition, sumRows } from './menu-nutrition.js';

const MENU = `---
title: "Test week"
# a comment that must survive
days:
  - label: Monday
    meals:
      - meal_type: breakfast
        title: "Smoothie"
        recipe: original/breakfastsmoothie
      - meal_type: dinner
        title: "Salmon with rice"
      - meal_type: snack
        title: "Apple"
        kcal: 95
        protein_g: 0.5
        carbs_g: 25
        fat_g: 0.3
        fiber_g: 4.4
---

Body text stays.
`;

function row(item: string, kcal: number | null): MealRow {
  return {
    timestamp: '', meal_type: 'dinner', item, qty: 1, unit: 'piece', grams: 100,
    kcal, protein_g: kcal === null ? null : 10, carbs_g: kcal === null ? null : 5,
    fat_g: kcal === null ? null : 2, fiber_g: kcal === null ? null : 1,
    fdc_id: kcal === null ? null : 1, fdc_description: kcal === null ? null : `${item} (FDC)`,
    raw_transcript: '',
  };
}

function stubPrepare(calls: LogInput[]) {
  return async (input: LogInput): Promise<PreparedLog> => {
    calls.push(input);
    const rows = input.kind === 'recipe' ? [row('smoothie', 500)] : [row('salmon', 200), row('mystery', null)];
    return {
      parsed: { meal_type: 'dinner', items: [] },
      transcript: '', timestamp: '', rows, resolutions: [],
      misses: input.kind === 'recipe' ? [] : ['mystery'],
    } as PreparedLog;
  };
}

test('sumRows counts null nutrients as 0 and rounds', () => {
  assert.deepEqual(sumRows([row('a', 100.4), row('b', null), row('c', 50.3)]), {
    kcal: 151, protein_g: 20, carbs_g: 10, fat_g: 4, fiber_g: 2,
  });
});

test('mealTranscript frames one adult serving of the cook\'s plate', () => {
  assert.match(mealTranscript('dinner', 'Salmon'), /one adult serving of: Salmon\. Count only my own plate/);
});

test('fills blank meals, skips filled ones, keeps comments and body', async () => {
  const calls: LogInput[] = [];
  const plan = await planMenuNutrition(MENU, { prepare: stubPrepare(calls) });

  assert.equal(plan.results.length, 2);
  assert.deepEqual(calls[0], { kind: 'recipe', recipeSlug: 'breakfastsmoothie' });
  assert.equal(calls[1].kind, 'text');

  assert.match(plan.content, /# a comment that must survive/);
  assert.match(plan.content, /\nBody text stays\.\n$/);

  const fm = parseYaml(plan.content.split('---\n')[1]);
  const [smoothie, dinner, apple] = fm.days[0].meals;
  assert.equal(smoothie.kcal, 500);
  assert.equal(smoothie.nutrition_misses, undefined);
  assert.equal(dinner.kcal, 200);
  assert.deepEqual(dinner.nutrition_misses, ['mystery']);
  assert.equal(apple.kcal, 95); // untouched
});

test('force recomputes meals that already have nutrition', async () => {
  const plan = await planMenuNutrition(MENU, { force: true, prepare: stubPrepare([]) });
  assert.equal(plan.results.length, 3);
});
