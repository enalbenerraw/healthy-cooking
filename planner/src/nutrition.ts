import type { MealItem } from '@healthy-cooking/shared';
import { lookupFood } from 'tracker/fdc';

/** Per-serving nutrition for one meal, summed across its ingredients.
 * `misses` lists ingredient names FDC had no match for — they contribute 0
 * (never a fabricated value) and are surfaced so the user can see the gap,
 * exactly as the tracker handles an FDC miss. */
export interface MealNutrition {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number;
  misses: string[];
}

/** FDC nutrients are per 100 g. Scale to the ingredient's actual grams.
 * An undefined nutrient (FDC reported none) contributes 0, same as the
 * tracker's row builder (tracker/src/cli.ts). */
function scale(value: number | undefined, grams: number): number {
  if (value === undefined) return 0;
  return (value * grams) / 100;
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

/**
 * Compute a meal's per-serving nutrition by looking each ingredient up in FDC
 * (cached on disk) and scaling by its grams. Deterministic and FDC-sourced —
 * never LLM-estimated. Ingredients with no FDC match are summed as 0 and
 * reported in `misses`.
 */
export async function computeMealNutrition(items: MealItem[]): Promise<MealNutrition> {
  const totals = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0 };
  const misses: string[] = [];

  for (const item of items) {
    const food = await lookupFood(item.name);
    if (!food) {
      misses.push(item.name);
      continue;
    }
    totals.kcal += scale(food.nutrients.kcal, item.grams);
    totals.protein_g += scale(food.nutrients.protein_g, item.grams);
    totals.carbs_g += scale(food.nutrients.carbs_g, item.grams);
    totals.fat_g += scale(food.nutrients.fat_g, item.grams);
    totals.fiber_g += scale(food.nutrients.fiber_g, item.grams);
  }

  return {
    kcal: Math.round(totals.kcal),
    protein_g: round1(totals.protein_g),
    carbs_g: round1(totals.carbs_g),
    fat_g: round1(totals.fat_g),
    fiber_g: round1(totals.fiber_g),
    misses,
  };
}
