import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rowsForLocalDay } from './summary.js';
import type { MealRow } from '@healthy-cooking/shared';
import { parseDateArg } from './date.js';

const NOW = new Date(2026, 5, 5, 9, 0, 0); // Jun 5 2026, local

test('parseDateArg anchors at noon local on the given day', () => {
  const d = parseDateArg('2026-06-03', NOW);
  assert.equal(d.getFullYear(), 2026);
  assert.equal(d.getMonth(), 5); // June (0-based)
  assert.equal(d.getDate(), 3);
  assert.equal(d.getHours(), 12);
});

test('parseDateArg result buckets onto the intended local day', () => {
  // The whole point: the stored UTC ISO string must read back as the same
  // local calendar day the user asked for, in any timezone.
  const d = parseDateArg('2026-06-03', NOW);
  const stored = d.toISOString();
  const ref = new Date(2026, 5, 3, 0, 0, 0);
  const row: MealRow = {
    timestamp: stored,
    meal_type: 'lunch',
    item: 'grilled chicken salad',
    qty: 1,
    unit: 'serving',
    grams: 300,
    kcal: 400,
    protein_g: 40,
    carbs_g: 20,
    fat_g: 15,
    fiber_g: 5,
    fdc_id: 1,
    fdc_description: 'd',
    raw_transcript: 't',
  };
  assert.equal(rowsForLocalDay([row], ref).length, 1);
});

test('parseDateArg accepts today', () => {
  assert.doesNotThrow(() => parseDateArg('2026-06-05', NOW));
});

test('parseDateArg rejects malformed input', () => {
  assert.throws(() => parseDateArg('06/03/2026', NOW), /YYYY-MM-DD/);
  assert.throws(() => parseDateArg('2026-6-3', NOW), /YYYY-MM-DD/);
  assert.throws(() => parseDateArg('yesterday', NOW), /YYYY-MM-DD/);
});

test('parseDateArg rejects calendar-invalid dates', () => {
  assert.throws(() => parseDateArg('2026-02-30', NOW), /not a real calendar date/);
  assert.throws(() => parseDateArg('2026-13-01', NOW), /not a real calendar date/);
});

test('parseDateArg rejects future dates', () => {
  assert.throws(() => parseDateArg('2026-06-06', NOW), /future/);
  assert.throws(() => parseDateArg('2027-01-01', NOW), /future/);
});
