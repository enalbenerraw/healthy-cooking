import type { FdcFood } from '@healthy-cooking/shared';
import { lookupFood, scale } from './fdc.js';
import type { LoadedRecipe } from './recipe.js';

/** The FDC lookup the engine depends on. Injectable so the summing logic can
 * be tested without a network/cache round-trip; defaults to the real lookup. */
type LookupFn = (query: string) => Promise<FdcFood | null>;

/** Per-serving nutrition totals for a recipe, summed from FDC lookups across
 * its ingredient list. `misses` names any ingredient FDC had no match for —
 * those contribute 0 (never fabricated), mirroring the tracker's null rule. */
export interface RecipeNutrition {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number;
  misses: string[];
}

/**
 * Compute a recipe's per-serving nutrition by looking up each ingredient in
 * USDA FDC, scaling its per-100g nutrients to the ingredient's grams, and
 * summing. Recipe `ingredients[]` grams are a single serving by convention
 * (see CLAUDE.md), so the result is per serving.
 *
 * An ingredient with no FDC match is recorded in `misses` and adds 0 — the
 * total is never silently fabricated, only understated and flagged. A matched
 * food that omits a given nutrient likewise contributes 0 for that nutrient
 * (`scale` returns null → coerced to 0), consistent with `summary.sumTotals`.
 */
export async function computeRecipeNutrition(
  recipe: LoadedRecipe,
  lookup: LookupFn = lookupFood,
): Promise<RecipeNutrition> {
  const round1 = (n: number): number => Math.round(n * 10) / 10;
  const total: RecipeNutrition = {
    kcal: 0,
    protein_g: 0,
    carbs_g: 0,
    fat_g: 0,
    fiber_g: 0,
    misses: [],
  };

  for (const item of recipe.ingredients) {
    const food = await lookup(item.name);
    if (!food) {
      total.misses.push(item.name);
      continue;
    }
    total.kcal += scale(food.nutrients.kcal, item.grams) ?? 0;
    total.protein_g += scale(food.nutrients.protein_g, item.grams) ?? 0;
    total.carbs_g += scale(food.nutrients.carbs_g, item.grams) ?? 0;
    total.fat_g += scale(food.nutrients.fat_g, item.grams) ?? 0;
    total.fiber_g += scale(food.nutrients.fiber_g, item.grams) ?? 0;
  }

  total.kcal = Math.round(total.kcal);
  total.protein_g = round1(total.protein_g);
  total.carbs_g = round1(total.carbs_g);
  total.fat_g = round1(total.fat_g);
  total.fiber_g = round1(total.fiber_g);
  return total;
}
