import type { MealType } from '@healthy-cooking/shared';

/** What a focus session distills to — the input the selection engine plans
 * from. Produced by focus.ts (text or voice → Claude Haiku structured parse). */
export interface FocusSession {
  /** The key ingredients named for the week (≥1). */
  focus_ingredients: string[];
  /** Free-form constraints/notes ("mostly weeknight dinners", "no dairy"). */
  notes: string | null;
  /** Focus ingredients that are proteins — narrows the discovery query. */
  proteins: string[];
  /** Optional dish-type bias for discovery ranking. */
  dish_type: 'main' | 'side' | null;
}

/** One planned meal, shaped exactly like the menu schema's `menuMealSchema`
 * (site/src/content.config.ts). A library meal carries `recipe` (a
 * `<subtype>/<slug>` refId); a discovered meal carries `source` (a URL); a
 * stub carries neither. Macros are null when nutrition is unknown — never 0
 * standing in for unknown. */
export interface MenuMeal {
  meal_type: MealType;
  title: string;
  recipe?: string;
  source?: string;
  kcal: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  fiber_g: number | null;
}

export interface MenuDay {
  label: string;
  meals: MenuMeal[];
}
