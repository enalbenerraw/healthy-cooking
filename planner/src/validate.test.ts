import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DailyTargets } from '@healthy-cooking/shared';
import { sumDay, validateDay, type MealMacros } from './validate.js';

const TARGETS: DailyTargets = { kcal: 2400, protein_g: 100, carbs_g: 320, fat_g: 80, fiber_g: 34 };

const meal = (m: Partial<MealMacros>): MealMacros => ({
  kcal: 0,
  protein_g: 0,
  carbs_g: 0,
  fat_g: 0,
  fiber_g: 0,
  ...m,
});

test('sumDay totals macros and treats null as 0, tallying misses', () => {
  const day = sumDay([
    meal({ kcal: 500, protein_g: 30, carbs_g: 60, fat_g: 15, fiber_g: 8 }),
    meal({ kcal: null, protein_g: null, carbs_g: null, fat_g: null, fiber_g: null }),
    meal({ kcal: 400, protein_g: 20, carbs_g: 50, fat_g: 10, fiber_g: 6 }),
  ]);
  assert.equal(day.kcal, 900);
  assert.equal(day.protein_g, 50);
  assert.equal(day.missing, 1);
});

test('a balanced day inside all bands is on target', () => {
  // 2400 kcal: 110P (440) + 320C (1280) + 80F (720) = 2440 ~ fine; fat 30%, carbs 52%.
  const day = sumDay([meal({ kcal: 2400, protein_g: 110, carbs_g: 320, fat_g: 80, fiber_g: 36 })]);
  const v = validateDay(day, TARGETS);
  assert.equal(v.onTarget, true);
  assert.deepEqual(v.flags, []);
});

test('over-protein is fine (floor, not ceiling)', () => {
  const day = sumDay([meal({ kcal: 2400, protein_g: 150, carbs_g: 300, fat_g: 80, fiber_g: 40 })]);
  assert.equal(validateDay(day, TARGETS).onTarget, true);
});

test('kcal outside ±10% is flagged', () => {
  const low = validateDay(sumDay([meal({ kcal: 2000, protein_g: 110, carbs_g: 250, fat_g: 70, fiber_g: 36 })]), TARGETS);
  assert.ok(low.flags.some((f) => f.includes('kcal') && f.includes('below')));

  const high = validateDay(sumDay([meal({ kcal: 2800, protein_g: 110, carbs_g: 360, fat_g: 90, fiber_g: 40 })]), TARGETS);
  assert.ok(high.flags.some((f) => f.includes('kcal') && f.includes('above')));
});

test('protein and fiber below floor are flagged', () => {
  const day = sumDay([meal({ kcal: 2400, protein_g: 90, carbs_g: 330, fat_g: 80, fiber_g: 28 })]);
  const v = validateDay(day, TARGETS);
  assert.ok(v.flags.some((f) => f.includes('protein') && f.includes('floor')));
  assert.ok(v.flags.some((f) => f.includes('fiber') && f.includes('floor')));
});

test('fat outside the 20–35% AMDR is flagged', () => {
  // 110g fat → 990 kcal → 41% of 2400.
  const day = sumDay([meal({ kcal: 2400, protein_g: 110, carbs_g: 270, fat_g: 110, fiber_g: 36 })]);
  assert.ok(validateDay(day, TARGETS).flags.some((f) => f.startsWith('fat') && f.includes('above')));
});

test('a day with missing nutrition is never on target', () => {
  const day = sumDay([
    meal({ kcal: 2400, protein_g: 110, carbs_g: 320, fat_g: 80, fiber_g: 36 }),
    meal({ kcal: null }),
  ]);
  const v = validateDay(day, TARGETS);
  assert.equal(v.onTarget, false);
  assert.ok(v.flags.some((f) => f.includes('missing nutrition')));
});
