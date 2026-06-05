import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractNutrients } from './fdc.js';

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
