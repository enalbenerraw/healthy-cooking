import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MealRow } from '@healthy-cooking/shared';
import { HEADER_ROW } from './sheets.js';
import { isoWeekStamp, rowsToCsv } from './backup.js';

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

test('isoWeekStamp formats as YYYY-Www, zero-padded', () => {
  assert.equal(isoWeekStamp(new Date(2026, 4, 30)), '2026-W22'); // Sat May 30 2026
  assert.equal(isoWeekStamp(new Date(2026, 0, 5)), '2026-W02'); // Mon Jan 5 2026
});

test('isoWeekStamp handles the year-boundary week-year', () => {
  // 2025-12-29 (Mon) belongs to ISO week 1 of 2026.
  assert.equal(isoWeekStamp(new Date(2025, 11, 29)), '2026-W01');
  // 2021-01-01 (Fri) belongs to ISO week 53 of 2020.
  assert.equal(isoWeekStamp(new Date(2021, 0, 1)), '2020-W53');
});

test('rowsToCsv writes the canonical header first', () => {
  const csv = rowsToCsv([]);
  assert.equal(csv, `${HEADER_ROW.join(',')}\n`);
});

test('rowsToCsv emits null nutrients as empty cells, not "null"', () => {
  const csv = rowsToCsv([
    row({ item: 'mystery', kcal: null, protein_g: null, fdc_id: null, fdc_description: null }),
  ]);
  const dataLine = csv.trim().split('\n')[1]!;
  // item=mystery, then qty/unit/grams, then empty kcal/protein, ...
  assert.match(dataLine, /,mystery,1,serving,100,,/);
  assert.ok(!dataLine.includes('null'), 'must not serialize the literal "null"');
});

test('rowsToCsv quotes fields containing commas, quotes, or newlines', () => {
  const csv = rowsToCsv([
    row({ item: 'rice, beans', fdc_description: 'he said "hi"', raw_transcript: 'line1\nline2' }),
  ]);
  const dataLine = csv.split('\n').slice(1).join('\n');
  assert.ok(dataLine.includes('"rice, beans"'), 'comma field quoted');
  assert.ok(dataLine.includes('"he said ""hi"""'), 'embedded quotes doubled');
  assert.ok(dataLine.includes('"line1\nline2"'), 'newline field quoted');
});
