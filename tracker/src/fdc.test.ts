import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractNutrients, pickBestMatch } from './fdc.js';

// Mirrors the FDC search-record shape pickBestMatch reads.
const food = (
  description: string,
  energy: number | null,
): { description: string; foodNutrients: Array<{ nutrientNumber: string; value: number }> } => ({
  description,
  foodNutrients: energy === null ? [] : [{ nutrientNumber: '208', value: energy }],
});

test('uses Energy KCAL (208) when present', () => {
  const n = extractNutrients([
    { nutrientNumber: '208', value: 165 },
    { nutrientNumber: '203', value: 31 },
    { nutrientNumber: '205', value: 0 },
  ]);
  assert.equal(n.kcal, 165);
  assert.equal(n.protein_g, 31);
  assert.equal(n.carbs_g, 0);
});

test('falls back to Atwater specific (958) when 208 is absent (Foundation foods)', () => {
  // Foundation foods like chicken/lentils omit 208 and report Atwater energy.
  const n = extractNutrients([
    { nutrientNumber: '958', value: 143 },
    { nutrientNumber: '957', value: 150 },
    { nutrientNumber: '203', value: 18.6 },
  ]);
  assert.equal(n.kcal, 143); // specific (958) preferred over general (957)
});

test('falls back to Atwater general (957) when only it is present', () => {
  assert.equal(extractNutrients([{ nutrientNumber: '957', value: 150 }]).kcal, 150);
});

test('prefers the 208 KCAL row over Atwater rows', () => {
  const n = extractNutrients([
    { nutrientNumber: '957', value: 150 },
    { nutrientNumber: '208', value: 165 },
    { nutrientNumber: '958', value: 143 },
  ]);
  assert.equal(n.kcal, 165);
});

test('kcal stays undefined when no energy row exists (never fabricated)', () => {
  assert.equal(extractNutrients([{ nutrientNumber: '203', value: 20 }]).kcal, undefined);
});

test('pickBestMatch returns the top name match when it has calories', () => {
  const foods = [food('Bananas, raw', 89), food('Banana chips', 519)];
  assert.equal(pickBestMatch('banana', foods).description, 'Bananas, raw');
});

test('pickBestMatch skips a top match with no calories for a sibling that has them', () => {
  // Real case: Foundation "Oil, olive, extra virgin/light" score highest but
  // carry no energy (would log 0 kcal); the SR Legacy oil has 208.
  const foods = [
    food('Oil, olive, extra light', null),
    food('Oil, olive, extra virgin', null),
    food('Oil, olive, salad or cooking', 884),
  ];
  assert.equal(pickBestMatch('olive oil', foods).description, 'Oil, olive, salad or cooking');
});

test('pickBestMatch breaks score ties by how central the matched terms are', () => {
  // "olive" sits right after the head noun in the pure oil, but last in the
  // blend; both score equally, so the more central match should win.
  const foods = [
    food('Oil, corn, peanut, and olive', 884),
    food('Oil, olive, salad or cooking', 884),
  ];
  assert.equal(pickBestMatch('olive oil', foods).description, 'Oil, olive, salad or cooking');
});

test('pickBestMatch falls back to the top score when nothing has calories', () => {
  // A genuine miss must still surface (null kcal downstream), not be hidden.
  const foods = [food('Oil, olive, extra virgin', null), food('Oil, flaxseed', null)];
  assert.equal(pickBestMatch('olive oil', foods).description, 'Oil, olive, extra virgin');
});
