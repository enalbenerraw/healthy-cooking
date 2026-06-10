// Types shared across the tracker, discovery, and (eventually) site workspaces.
// Keep this module dependency-free so any workspace can import it cheaply.

export * from './discovery.js';

export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';

export interface MealItem {
  name: string;
  qty: number;
  unit: string;
  /** Total weight in grams for this row (qty × per-unit weight). Required so
   * per-100g FDC nutrients can be scaled to the actual portion. */
  grams: number;
  /** Slug of a library recipe this item names, when the user referenced one of
   * their own recipes ("my lentil bowl") instead of an ad-hoc food. The log
   * flow resolves it to the recipe's computed nutrition (qty = servings)
   * instead of an FDC lookup. Null/absent for ordinary foods. Always validated
   * against the real library before use — a slug with no file falls back to a
   * normal FDC lookup. */
  recipe_slug?: string | null;
}

export interface ParsedMeal {
  meal_type: MealType;
  items: MealItem[];
}

/** Daily nutrition targets a weekly menu is judged against. Computed from a
 * personal profile (Mifflin–St Jeor + USDA DRI) by the planner workspace —
 * never LLM-invented. Mirrors the optional `targets` block on the site's
 * `menus` collection. See docs/menus.md. */
export interface DailyTargets {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number;
}

export interface FdcNutrients {
  kcal?: number;
  protein_g?: number;
  carbs_g?: number;
  fat_g?: number;
  fiber_g?: number;
}

export interface FdcFood {
  fdc_id: number;
  description: string;
  data_type: string;
  nutrients: FdcNutrients;
}

/** One row in the Google Sheet log. Null nutrients = FDC lookup miss; never fabricate. */
export interface MealRow {
  timestamp: string;
  meal_type: MealType;
  item: string;
  qty: number;
  unit: string;
  grams: number;
  kcal: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  fiber_g: number | null;
  fdc_id: number | null;
  fdc_description: string | null;
  raw_transcript: string;
}
