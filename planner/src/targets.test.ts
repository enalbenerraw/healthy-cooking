import assert from 'node:assert/strict';
import { test } from 'node:test';
import { profile } from './targets.config.js';
import { type Profile, computeTargets } from './targets.js';

test('computeTargets matches the documented derivation for the profile', () => {
  const b = computeTargets(profile);
  // 275 lb / 75 in / 57 yo male → BMR 2158, ×1.375 = TDEE 2967.
  assert.equal(b.bmr, 2158);
  assert.equal(b.tdee, 2967);
  // Explicit 2,400 target → implied deficit 567/day ≈ 1.1 lb/week.
  assert.equal(b.explicitTarget, true);
  assert.equal(b.deficitKcal, 567);
  assert.equal(b.weeklyLossLb, 1.1);
  assert.deepEqual(b.targets, {
    kcal: 2400,
    protein_g: 100,
    carbs_g: 320,
    fat_g: 80,
    fiber_g: 34,
  });
});

test('deriving from deficit (no override) rounds kcal to 50', () => {
  const derived: Profile = { ...profile, targetKcalOverride: undefined, dailyDeficitKcal: 750 };
  const b = computeTargets(derived);
  assert.equal(b.explicitTarget, false);
  assert.equal(b.targets.kcal, 2200); // round50(2967 − 750)
});

test('macros reconstruct the kcal target within rounding noise', () => {
  const { targets: t } = computeTargets(profile);
  const kcalFromMacros = t.protein_g * 4 + t.carbs_g * 4 + t.fat_g * 9;
  assert.ok(
    Math.abs(kcalFromMacros - t.kcal) <= 10,
    `macros sum to ${kcalFromMacros} kcal, target is ${t.kcal}`,
  );
});

test('fiber follows the 14 g per 1,000 kcal DRI rule', () => {
  const { targets: t } = computeTargets(profile);
  assert.equal(t.fiber_g, Math.round((14 * t.kcal) / 1000));
});

test('zero deficit and no override yields a maintenance target (no weight loss)', () => {
  const maintain: Profile = {
    ...profile,
    targetKcalOverride: undefined,
    dailyDeficitKcal: 0,
    goal: 'maintain',
  };
  const b = computeTargets(maintain);
  assert.equal(b.weeklyLossLb, 0);
  assert.equal(b.targets.kcal, Math.round(b.tdee / 50) * 50);
});
