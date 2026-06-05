import type { DailyTargets } from '@healthy-cooking/shared';

/** A meal's macros as they appear in a menu — any field may be null when FDC
 * had no match for the dish (never fabricated). */
export interface MealMacros {
  kcal: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  fiber_g: number | null;
}

export interface DayNutrition {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number;
  /** Meals whose nutrition is missing (counted as 0 here, so the day total is
   * a floor — surfaced so a green verdict on an incomplete day isn't trusted). */
  missing: number;
}

export interface DayVerdict {
  onTarget: boolean;
  flags: string[];
}

/** How a day is judged "on target". kcal is a ±band around the goal; protein
 * and fiber are floors (over is fine); fat and carbs are flagged only when
 * they fall outside the Acceptable Macronutrient Distribution Ranges. */
export interface Bands {
  kcalTolerance: number; // fraction, e.g. 0.10 → ±10%
}

export const DEFAULT_BANDS: Bands = { kcalTolerance: 0.1 };

// Acceptable Macronutrient Distribution Ranges (USDA/NASEM DRI), as a share of
// total energy. Fat 20–35%, carbohydrate 45–65%.
const AMDR_FAT = { min: 0.2, max: 0.35 };
const AMDR_CARB = { min: 0.45, max: 0.65 };

const n0 = (v: number | null): number => v ?? 0;
const pct = (frac: number): number => Math.round(frac * 100);

/** Sum a day's meals into a single nutrition total. Null macros count as 0 and
 * are tallied in `missing` so an incomplete day can't masquerade as on-target. */
export function sumDay(meals: MealMacros[]): DayNutrition {
  const total: DayNutrition = {
    kcal: 0,
    protein_g: 0,
    carbs_g: 0,
    fat_g: 0,
    fiber_g: 0,
    missing: 0,
  };
  for (const m of meals) {
    total.kcal += n0(m.kcal);
    total.protein_g += n0(m.protein_g);
    total.carbs_g += n0(m.carbs_g);
    total.fat_g += n0(m.fat_g);
    total.fiber_g += n0(m.fiber_g);
    if (m.kcal === null) total.missing += 1;
  }
  return {
    kcal: Math.round(total.kcal),
    protein_g: Math.round(total.protein_g),
    carbs_g: Math.round(total.carbs_g),
    fat_g: Math.round(total.fat_g),
    fiber_g: Math.round(total.fiber_g),
    missing: total.missing,
  };
}

/**
 * Judge one day's totals against the daily targets. Returns the human-readable
 * flags for anything out of band; `onTarget` is true only when there are no
 * flags. A day with missing meal nutrition is always flagged, since its totals
 * are an unreliable floor.
 */
export function validateDay(
  day: DayNutrition,
  targets: DailyTargets,
  bands: Bands = DEFAULT_BANDS,
): DayVerdict {
  const flags: string[] = [];

  const kcalLow = Math.round(targets.kcal * (1 - bands.kcalTolerance));
  const kcalHigh = Math.round(targets.kcal * (1 + bands.kcalTolerance));
  if (day.kcal < kcalLow) {
    flags.push(`kcal ${day.kcal} below ${kcalLow} (−${pct(1 - day.kcal / targets.kcal)}%)`);
  } else if (day.kcal > kcalHigh) {
    flags.push(`kcal ${day.kcal} above ${kcalHigh} (+${pct(day.kcal / targets.kcal - 1)}%)`);
  }

  if (day.protein_g < targets.protein_g) {
    flags.push(`protein ${day.protein_g}g below ${targets.protein_g}g floor`);
  }
  if (day.fiber_g < targets.fiber_g) {
    flags.push(`fiber ${day.fiber_g}g below ${targets.fiber_g}g floor`);
  }

  // AMDR checks use the day's own energy; skip when there's no energy to divide.
  if (day.kcal > 0) {
    const fatFrac = (day.fat_g * 9) / day.kcal;
    if (fatFrac < AMDR_FAT.min) flags.push(`fat ${pct(fatFrac)}% of kcal below ${pct(AMDR_FAT.min)}% AMDR`);
    else if (fatFrac > AMDR_FAT.max) flags.push(`fat ${pct(fatFrac)}% of kcal above ${pct(AMDR_FAT.max)}% AMDR`);

    const carbFrac = (day.carbs_g * 4) / day.kcal;
    if (carbFrac < AMDR_CARB.min) flags.push(`carbs ${pct(carbFrac)}% of kcal below ${pct(AMDR_CARB.min)}% AMDR`);
    else if (carbFrac > AMDR_CARB.max) flags.push(`carbs ${pct(carbFrac)}% of kcal above ${pct(AMDR_CARB.max)}% AMDR`);
  }

  if (day.missing > 0) {
    flags.push(`${day.missing} meal${day.missing > 1 ? 's' : ''} missing nutrition (totals are a floor)`);
  }

  return { onTarget: flags.length === 0, flags };
}
