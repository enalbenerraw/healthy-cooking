import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MealRow } from '@healthy-cooking/shared';
import { formatDaySummary, rowsForLocalDay, sumTotals } from './summary.js';

function row(overrides: Partial<MealRow>): MealRow {
  return {
    timestamp: '2026-05-30T12:00:00.000Z',
    meal_type: 'lunch',
    item: 'thing',
    qty: 1,
    unit: 'serving',
    grams: 100,
    kcal: 100,
    protein_g: 10,
    carbs_g: 20,
    fat_g: 5,
    fiber_g: 2,
    fdc_id: 123,
    fdc_description: 'desc',
    raw_transcript: 't',
    ...overrides,
  };
}

test('rowsForLocalDay keeps only rows on the same local calendar day', () => {
  // ref is local noon, so the local day is unambiguous regardless of tz.
  const ref = new Date(2026, 4, 30, 12, 0, 0); // May 30 2026, local
  const rows = [
    row({ timestamp: new Date(2026, 4, 30, 8, 0, 0).toISOString(), item: 'today-am' }),
    row({ timestamp: new Date(2026, 4, 30, 21, 0, 0).toISOString(), item: 'today-pm' }),
    row({ timestamp: new Date(2026, 4, 29, 23, 0, 0).toISOString(), item: 'yesterday' }),
    row({ timestamp: new Date(2026, 4, 31, 1, 0, 0).toISOString(), item: 'tomorrow' }),
  ];
  const kept = rowsForLocalDay(rows, ref).map((r) => r.item);
  assert.deepEqual(kept, ['today-am', 'today-pm']);
});

test('rowsForLocalDay drops rows with an unparseable timestamp', () => {
  const ref = new Date(2026, 4, 30, 12, 0, 0);
  const rows = [row({ timestamp: 'not-a-date', item: 'junk' }), row({ item: 'good' })];
  const kept = rowsForLocalDay(rows, ref).map((r) => r.item);
  assert.deepEqual(kept, ['good']);
});

test('sumTotals adds nutrients and rounds to row precision', () => {
  const totals = sumTotals([
    row({ kcal: 100.4, protein_g: 10.25, carbs_g: 20, fat_g: 5, fiber_g: 2 }),
    row({ kcal: 50.4, protein_g: 5.05, carbs_g: 10, fat_g: 2.5, fiber_g: 1 }),
  ]);
  assert.equal(totals.kcal, 151); // 150.8 → rounded whole kcal
  assert.equal(totals.protein_g, 15.3); // 15.30 → one decimal
  assert.equal(totals.itemCount, 2);
  assert.equal(totals.missingNutrition, 0);
});

test('sumTotals treats null nutrients as 0 and tallies the miss', () => {
  const totals = sumTotals([
    row({ kcal: 100, protein_g: 10 }),
    row({ kcal: null, protein_g: null, carbs_g: null, fat_g: null, fiber_g: null }),
  ]);
  assert.equal(totals.kcal, 100);
  assert.equal(totals.protein_g, 10);
  assert.equal(totals.itemCount, 2);
  assert.equal(totals.missingNutrition, 1);
});

test('formatDaySummary reports an empty day', () => {
  const ref = new Date(2026, 4, 30, 12, 0, 0);
  const out = formatDaySummary([], ref);
  assert.match(out, /No meals logged today/);
});

test('formatDaySummary groups by meal type and surfaces missing nutrition', () => {
  const ref = new Date(2026, 4, 30, 12, 0, 0);
  const day = new Date(2026, 4, 30, 9, 0, 0).toISOString();
  const out = formatDaySummary(
    [
      row({ timestamp: day, meal_type: 'breakfast', item: 'oatmeal', kcal: 300 }),
      row({ timestamp: day, meal_type: 'lunch', item: 'mystery', kcal: null }),
    ],
    ref,
  );
  assert.match(out, /breakfast/);
  assert.match(out, /lunch/);
  assert.match(out, /TOTAL \(2 items\)/);
  assert.match(out, /1 item\(s\) missing nutrition/);
});
