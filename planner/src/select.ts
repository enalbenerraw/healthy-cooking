import type { MealType } from '@healthy-cooking/shared';
import { detectWords } from 'discovery/rank';
import type { LibraryRecipe } from './library.js';
import type { MealNutrition } from './nutrition.js';
import type { FocusSession, MenuDay, MenuMeal } from './types.js';

/** The five eating windows planned per day, in the order they're served:
 * 3 meals + 2 snacks (see docs/menus.md). */
export const DAY_SLOTS: readonly MealType[] = ['breakfast', 'snack', 'lunch', 'snack', 'dinner'];

const NO_MACROS = {
  kcal: null,
  protein_g: null,
  carbs_g: null,
  fat_g: null,
  fiber_g: null,
} as const;

interface ScoredRecipe {
  recipe: LibraryRecipe;
  coverage: number;
}

/** Library recipes for a slot, best focus-ingredient coverage first.
 * Reuses discovery's whole-word matcher so "lentil" matches "lentils". */
function rankLibraryForSlot(
  library: LibraryRecipe[],
  slot: MealType,
  focus: FocusSession,
): ScoredRecipe[] {
  const denom = Math.max(1, focus.focus_ingredients.length);
  return library
    .filter((r) => r.meal_type === slot)
    .map((r) => {
      const matched = detectWords(
        r.ingredients.map((i) => i.name),
        focus.focus_ingredients,
      );
      return { recipe: r, coverage: matched.length / denom };
    })
    .sort((a, b) => b.coverage - a.coverage || a.recipe.slug.localeCompare(b.recipe.slug));
}

/** A library recipe → a menu meal. Emits null macros only when *every*
 * ingredient missed FDC (a partial miss still yields a floor total, which the
 * day validator surfaces); never a fabricated value. */
function libraryMeal(recipe: LibraryRecipe, nut: MealNutrition): MenuMeal {
  const totalMiss = nut.misses.length >= recipe.ingredients.length;
  return {
    meal_type: recipe.meal_type,
    title: recipe.title,
    recipe: recipe.refId,
    kcal: totalMiss ? null : nut.kcal,
    protein_g: totalMiss ? null : nut.protein_g,
    carbs_g: totalMiss ? null : nut.carbs_g,
    fat_g: totalMiss ? null : nut.fat_g,
    fiber_g: totalMiss ? null : nut.fiber_g,
  };
}

/** A placeholder for a slot neither the library nor discovery could fill.
 * Clearly marked TODO so the draft (published: false) flags the hole. */
function stubMeal(slot: MealType, focus: FocusSession): MenuMeal {
  const hint = focus.focus_ingredients.slice(0, 2).join(' / ');
  return {
    meal_type: slot,
    title: `TODO: ${slot} idea${hint ? ` (${hint})` : ''}`,
    ...NO_MACROS,
  };
}

/** Dependencies injected so the engine is unit-testable without FDC or network:
 * `mealNutrition` computes a library recipe's nutrition; `discoverMeal` fills a
 * slot the library can't, returning null when discovery comes up empty. */
export interface SelectDeps {
  mealNutrition: (recipe: LibraryRecipe) => Promise<MealNutrition>;
  discoverMeal: (slot: MealType, focus: FocusSession, seed: number) => Promise<MenuMeal | null>;
}

/**
 * Plan a week of days × slots, library-first. For each slot, the best-covering
 * library recipe of that meal_type is chosen, rotating across days so the week
 * varies; slots with no library match delegate to discovery; a slot discovery
 * can't fill becomes a clearly-marked stub. `dayLabels` drives the day count
 * and labels (e.g. Monday…Sunday).
 */
export async function selectWeek(
  library: LibraryRecipe[],
  focus: FocusSession,
  dayLabels: string[],
  deps: SelectDeps,
): Promise<MenuDay[]> {
  const slotCounter = new Map<MealType, number>();
  let discoverSeed = 0;
  const days: MenuDay[] = [];

  for (const label of dayLabels) {
    const meals: MenuMeal[] = [];
    for (const slot of DAY_SLOTS) {
      const ranked = rankLibraryForSlot(library, slot, focus);
      if (ranked.length > 0) {
        const i = slotCounter.get(slot) ?? 0;
        slotCounter.set(slot, i + 1);
        const pick = ranked[i % ranked.length]!.recipe;
        meals.push(libraryMeal(pick, await deps.mealNutrition(pick)));
      } else {
        const discovered = await deps.discoverMeal(slot, focus, discoverSeed++);
        meals.push(discovered ?? stubMeal(slot, focus));
      }
    }
    days.push({ label, meals });
  }

  return days;
}
