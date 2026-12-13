import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseFood, extractNutrients, isBreadQuery, pickBestMatch } from './fdc.js';
import type { FoodCandidate } from './fdc-select.js';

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

// chooseFood: the selector decides; these pin the rules around it.
const withId = (fdcId: number, description: string, energy: number | null) => ({
  fdcId,
  ...food(description, energy),
});

test('chooseFood returns the candidate the selector picks', async () => {
  const foods = [withId(169056, 'Salad dressing, coleslaw', 404), withId(169269, 'Potato salad, home-prepared', 143)];
  const choice = await chooseFood('potato salad', foods, async () => ({ fdcId: 169269, usdaName: null }));
  assert.equal(choice.food?.description, 'Potato salad, home-prepared');
  assert.equal(choice.decidedBy, 'selector');
});

test('chooseFood returns null when the selector says none is that food', async () => {
  const foods = [withId(1999634, 'Tomato, roma', 18)];
  assert.deepEqual(await chooseFood('tomato aspic', foods, async () => ({ fdcId: null, usdaName: null })), { food: null, decidedBy: 'selector' });
});

test('chooseFood offers only candidates with calories when any have them', async () => {
  let offered: FoodCandidate[] = [];
  const foods = [withId(1, 'Mayonnaise, Regular', null), withId(2, 'Mayonnaise dressing, no cholesterol', 688)];
  await chooseFood('mayonnaise', foods, async (_q, c) => ((offered = c), { fdcId: 2, usdaName: null }));
  assert.deepEqual(offered.map((c) => c.fdcId), [2]);
});

test('chooseFood falls back to the word-overlap scorer when the selector fails', async () => {
  const foods = [withId(1, 'Bananas, raw', 89), withId(2, 'Banana powder', 346)];
  const choice = await chooseFood('banana', foods, async () => {
    throw new Error('overloaded');
  });
  assert.equal(choice.food?.description, 'Bananas, raw');
  assert.equal(choice.decidedBy, 'fallback'); // lookupFood won't cache this
});

test('chooseFood falls back when the selector returns an id that is not a candidate', async () => {
  const foods = [withId(1, 'Bananas, raw', 89)];
  const choice = await chooseFood('banana', foods, async () => ({ fdcId: 999, usdaName: null }));
  assert.equal(choice.food?.description, 'Bananas, raw');
  assert.equal(choice.decidedBy, 'fallback');
});

test('chooseFood returns no food for an empty candidate list without calling the selector', async () => {
  let called = false;
  const choice = await chooseFood('anything', [], async () => ((called = true), { fdcId: 1, usdaName: null }));
  assert.equal(choice.food, null);
  assert.equal(called, false);
});

test('chooseFood passes on the USDA name to retry when the selector says none', async () => {
  const foods = [withId(170845, 'Cheese, mozzarella, whole milk', 300)];
  const choice = await chooseFood('whole milk', foods, async () => ({ fdcId: null, usdaName: 'Milk, whole' }));
  assert.deepEqual(choice, { food: null, decidedBy: 'selector', usdaName: 'Milk, whole' });
});

test('isBreadQuery recognizes breads and rejects bread-adjacent foods', () => {
  for (const bread of ['whole-grain sourdough', 'sprouted bread', 'dinner roll', 'whole-grain roll', 'pita', 'toast', 'brioche bun']) {
    assert.equal(isBreadQuery(bread), true, bread);
  }
  for (const other of ['bread crumbs', 'bread pudding', 'french toast', 'bread flour', 'breadfruit', 'spring roll', 'cinnamon roll', 'hollandaise']) {
    assert.equal(isBreadQuery(other), false, other);
  }
});
