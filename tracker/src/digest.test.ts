import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DailyTargets, MealRow, MealType } from '@healthy-cooking/shared';
import { isoWeekStamp } from './backup.js';
import { formatDigestMarkdown, mondayOfIsoWeek, weeklyDigest } from './digest.js';

function row(localDay: Date, meal: MealType, kcal: number | null, over: Partial<MealRow> = {}): MealRow {
  // Anchor at noon local on the given day so it buckets onto that calendar date.
  const ts = new Date(localDay);
  ts.setHours(12, 0, 0, 0);
  return {
    timestamp: ts.toISOString(),
    meal_type: meal,
    item: 'thing',
    qty: 1,
    unit: 'piece',
    grams: 100,
    kcal,
    protein_g: kcal === null ? null : 10,
    carbs_g: kcal === null ? null : 20,
    fat_g: kcal === null ? null : 5,
    fiber_g: kcal === null ? null : 3,
    fdc_id: null,
    fdc_description: null,
    raw_transcript: 't',
    ...over,
  };
}

test('mondayOfIsoWeek is the inverse of isoWeekStamp', () => {
  for (const stamp of ['2026-W01', '2026-W24', '2026-W53', '2025-W52']) {
    const monday = mondayOfIsoWeek(stamp);
    assert.equal(monday.getDay(), 1, `${stamp} should map to a Monday`);
    assert.equal(isoWeekStamp(monday), stamp, `${stamp} should round-trip`);
  }
});

test('mondayOfIsoWeek rejects a malformed stamp', () => {
  assert.throws(() => mondayOfIsoWeek('2026-24'), /expected YYYY-Www/);
  assert.throws(() => mondayOfIsoWeek('nonsense'), /expected YYYY-Www/);
});

test('weeklyDigest aggregates per-day totals, averages over logged days', () => {
  const monday = mondayOfIsoWeek('2026-W24');
  const tue = new Date(monday);
  tue.setDate(monday.getDate() + 1);
  // Two logged days; the rest of the week empty.
  const rows = [
    row(monday, 'breakfast', 300),
    row(monday, 'dinner', 700),
    row(tue, 'lunch', 500),
  ];
  const d = weeklyDigest(rows, '2026-W24');
  assert.equal(d.days.length, 7);
  assert.equal(d.daysLogged, 2);
  assert.equal(d.weekTotals.kcal, 1500);
  // Average is over the 2 logged days, not 7: 1500 / 2 = 750.
  assert.equal(d.averages.kcal, 750);
  assert.equal(d.averages.protein_g, 15); // (10+10+10) / 2
  assert.equal(d.kcalByMeal.breakfast, 300);
  assert.equal(d.kcalByMeal.dinner, 700);
  assert.equal(d.kcalByMeal.lunch, 500);
  assert.equal(d.kcalByMeal.snack, 0);
  // Monday logged, Wednesday not.
  assert.equal(d.days[0]!.logged, true);
  assert.equal(d.days[2]!.logged, false);
});

test('weeklyDigest ignores rows outside the target week', () => {
  const thisMon = mondayOfIsoWeek('2026-W24');
  const lastMon = mondayOfIsoWeek('2026-W23');
  const d = weeklyDigest([row(thisMon, 'lunch', 400), row(lastMon, 'lunch', 999)], '2026-W24');
  assert.equal(d.weekTotals.kcal, 400);
  assert.equal(d.daysLogged, 1);
});

test('weeklyDigest counts FDC-miss rows as 0 and tallies them', () => {
  const monday = mondayOfIsoWeek('2026-W24');
  const d = weeklyDigest([row(monday, 'lunch', 400), row(monday, 'snack', null)], '2026-W24');
  assert.equal(d.weekTotals.kcal, 400);
  assert.equal(d.weekTotals.missingNutrition, 1);
});

test('formatDigestMarkdown renders the vs-target comparison when targets given', () => {
  const monday = mondayOfIsoWeek('2026-W24');
  const targets: DailyTargets = { kcal: 2400, protein_g: 100, carbs_g: 320, fat_g: 80, fiber_g: 34 };
  const d = weeklyDigest([row(monday, 'dinner', 1200)], '2026-W24', targets);
  const md = formatDigestMarkdown(d);
  assert.match(md, /# Weekly digest — 2026-W24/);
  assert.match(md, /1 of 7 days logged/);
  assert.match(md, /\*\*kcal:\*\* 1200 \/ 2400 \(50%\)/);
  assert.match(md, /Calories by meal/);
});

test('formatDigestMarkdown surfaces the FDC-miss warning', () => {
  const monday = mondayOfIsoWeek('2026-W24');
  const d = weeklyDigest([row(monday, 'snack', null)], '2026-W24');
  assert.match(formatDigestMarkdown(d), /had no FDC match this week/);
});
