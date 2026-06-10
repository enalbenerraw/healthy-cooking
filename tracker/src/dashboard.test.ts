import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DASHBOARD_TAB, buildDashboardCells, quoteSheetRef } from './dashboard.js';

test('quoteSheetRef leaves simple identifiers bare', () => {
  assert.equal(quoteSheetRef('Log'), 'Log');
  assert.equal(quoteSheetRef('Sheet_1'), 'Sheet_1');
});

test('quoteSheetRef quotes names with spaces or punctuation, doubling quotes', () => {
  assert.equal(quoteSheetRef('Food Log'), "'Food Log'");
  assert.equal(quoteSheetRef('2026'), "'2026'"); // leading digit isn't a bare identifier
  assert.equal(quoteSheetRef("Blane's log"), "'Blane''s log'");
});

test('buildDashboardCells emits the two tables with titles', () => {
  const cells = buildDashboardCells('Log');
  const at = (a1: string) => cells.find((c) => c.a1 === a1)?.value;

  assert.equal(at('A1'), 'Daily totals');
  assert.equal(at('H1'), 'Calories by meal');

  const daily = at('A2') ?? '';
  assert.match(daily, /^=QUERY\(/);
  assert.match(daily, /Log!A2:A/); // day extraction reads the log's timestamp col
  assert.match(daily, /Log!G2:K/); // kcal..fiber nutrient block
  assert.match(daily, /group by Col1/);
  assert.match(daily, /label Col1 'date'/);

  const byMeal = at('H2') ?? '';
  assert.match(byMeal, /pivot Col2/); // one column per meal_type
  assert.match(byMeal, /Log!B2:B/); // meal_type col
});

test('buildDashboardCells quotes a log tab name with spaces inside the formula', () => {
  const daily = buildDashboardCells('Food Log').find((c) => c.a1 === 'A2')?.value ?? '';
  assert.match(daily, /'Food Log'!A2:A/);
  assert.doesNotMatch(daily, /[^']Food Log!/); // never an unquoted bare reference
});

test('DASHBOARD_TAB is the expected tab name', () => {
  assert.equal(DASHBOARD_TAB, 'Dashboard');
});
