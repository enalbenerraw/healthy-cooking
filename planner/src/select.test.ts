import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MealType } from '@healthy-cooking/shared';
import type { LibraryRecipe } from './library.js';
import type { MealNutrition } from './nutrition.js';
import { DAY_SLOTS, selectWeek, type SelectDeps } from './select.js';
import type { FocusSession, MenuMeal } from './types.js';

const FOCUS: FocusSession = {
  focus_ingredients: ['salmon', 'lentils'],
  notes: null,
  proteins: ['salmon', 'lentils'],
  dish_type: null,
};

function recipe(slug: string, meal_type: MealType, names: string[]): LibraryRecipe {
  return {
    slug,
    refId: `original/${slug}`,
    subtype: 'original',
    title: slug,
    meal_type,
    ingredients: names.map((name) => ({ name, qty: 1, unit: 'piece', grams: 100 })),
    published: true,
    tags: [],
  };
}

const NUT: MealNutrition = { kcal: 400, protein_g: 25, carbs_g: 40, fat_g: 12, fiber_g: 6, misses: [] };

function deps(over: Partial<SelectDeps> = {}): SelectDeps {
  return {
    mealNutrition: async () => NUT,
    discoverMeal: async () => null,
    ...over,
  };
}

test('every day gets one meal per slot (3 meals + 2 snacks)', async () => {
  const library = [recipe('smoothie', 'breakfast', ['banana'])];
  const days = await selectWeek(library, FOCUS, ['Monday', 'Tuesday'], deps());
  assert.equal(days.length, 2);
  for (const d of days) assert.equal(d.meals.length, DAY_SLOTS.length);
});

test('library recipes fill matching slots with their refId and nutrition', async () => {
  const library = [recipe('smoothie', 'breakfast', ['banana'])];
  const [monday] = await selectWeek(library, FOCUS, ['Monday'], deps());
  const breakfast = monday!.meals.find((m) => m.meal_type === 'breakfast')!;
  assert.equal(breakfast.recipe, 'original/smoothie');
  assert.equal(breakfast.kcal, 400);
});

test('dinner library recipes rotate across days for variety', async () => {
  const library = [
    recipe('salmon-bake', 'dinner', ['salmon']),
    recipe('lentil-stew', 'dinner', ['lentils']),
  ];
  const days = await selectWeek(library, FOCUS, ['Monday', 'Tuesday', 'Wednesday', 'Thursday'], deps());
  const dinners = days.map((d) => d.meals.find((m) => m.meal_type === 'dinner')!.recipe);
  // equal coverage (one focus hit each) → alphabetical tie-break, then rotate
  assert.deepEqual(dinners, [
    'original/lentil-stew',
    'original/salmon-bake',
    'original/lentil-stew',
    'original/salmon-bake',
  ]);
});

test('slots with no library match delegate to discovery', async () => {
  const discovered: MenuMeal = {
    meal_type: 'snack',
    title: 'Greek yogurt',
    source: 'https://example.com/yogurt',
    kcal: 200,
    protein_g: 18,
    carbs_g: 12,
    fat_g: 8,
    fiber_g: 1,
  };
  const calls: MealType[] = [];
  const library = [recipe('smoothie', 'breakfast', ['banana'])];
  const [monday] = await selectWeek(
    library,
    FOCUS,
    ['Monday'],
    deps({
      discoverMeal: async (slot) => {
        calls.push(slot);
        return { ...discovered, meal_type: slot };
      },
    }),
  );
  // breakfast filled by library; lunch + 2 snacks + dinner go to discovery
  assert.deepEqual(calls, ['snack', 'lunch', 'snack', 'dinner']);
  const lunch = monday!.meals.find((m) => m.meal_type === 'lunch')!;
  assert.equal(lunch.source, 'https://example.com/yogurt');
});

test('a slot neither library nor discovery can fill becomes a TODO stub', async () => {
  const library = [recipe('smoothie', 'breakfast', ['banana'])];
  const [monday] = await selectWeek(library, FOCUS, ['Monday'], deps());
  const snack = monday!.meals.find((m) => m.meal_type === 'snack')!;
  assert.match(snack.title, /^TODO: snack/);
  assert.equal(snack.recipe, undefined);
  assert.equal(snack.source, undefined);
  assert.equal(snack.kcal, null);
});
