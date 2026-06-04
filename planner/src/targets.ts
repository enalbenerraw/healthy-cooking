import type { DailyTargets } from '@healthy-cooking/shared';

export type ActivityLevel = 'sedentary' | 'light' | 'moderate' | 'active' | 'veryActive';
export type Goal = 'lose' | 'maintain' | 'gain';

/** A personal profile — the raw inputs the daily targets are derived from.
 * Stored as Blane gave them (imperial); the calculator converts. */
export interface Profile {
  age: number;
  sex: 'male' | 'female';
  heightIn: number;
  weightLb: number;
  activity: ActivityLevel;
  goal: Goal;
  /** Daily calorie deficit applied to maintenance (TDEE) for weight loss.
   * ~3,500 kcal ≈ 1 lb, so 750/day ≈ 1.5 lb/week. 0 for maintenance.
   * Ignored when `targetKcalOverride` is set. */
  dailyDeficitKcal: number;
  /** Explicit daily calorie target. When set, it overrides the
   * TDEE − deficit derivation, and the deficit/loss rate is reported as
   * *implied* (TDEE − target). Leave undefined to derive from the deficit. */
  targetKcalOverride?: number;
  /** Daily protein target in grams. Treated as a FLOOR — protein-forward
   * snacks push it higher, which is fine. Note: a value below ~0.8 g/kg
   * bodyweight is under the RDA reference; surfaced, not enforced. */
  dailyProteinTargetG: number;
  /** Share of total calories from fat (within the 20–35% AMDR). */
  fatPercentOfKcal: number;
}

/** Activity multipliers applied to BMR to estimate TDEE (maintenance kcal).
 * Standard Mifflin/Harris–Benedict activity factors. */
export const ACTIVITY_FACTORS: Record<ActivityLevel, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  veryActive: 1.9,
};

const LB_TO_KG = 0.45359237;
const IN_TO_CM = 2.54;
const KCAL_PER_LB = 3500;

export interface TargetBreakdown {
  /** Mifflin–St Jeor basal metabolic rate (kcal/day). */
  bmr: number;
  /** Maintenance kcal — BMR × activity factor. */
  tdee: number;
  /** Deficit actually applied — implied (TDEE − target) when an explicit
   * target is set, otherwise the configured deficit after rounding. */
  deficitKcal: number;
  /** Whether the calorie target was set explicitly (vs derived from deficit). */
  explicitTarget: boolean;
  /** Estimated weekly loss at `deficitKcal`, in pounds. */
  weeklyLossLb: number;
  /** The daily macro targets a menu is judged against. */
  targets: DailyTargets;
}

const round = (n: number): number => Math.round(n);
const round1 = (n: number): number => Math.round(n * 10) / 10;
const round50 = (n: number): number => Math.round(n / 50) * 50;

/**
 * Compute daily nutrition targets from a personal profile. Documented, cited,
 * and deterministic — never LLM-invented (the same posture the repo takes
 * toward FDC nutrition). See docs/menus.md.
 *
 * - kcal:    Mifflin–St Jeor BMR × activity factor − deficit, rounded to 50.
 *            (Mifflin MD, St Jeor ST et al., Am J Clin Nutr 1990)
 * - protein: profile.dailyProteinTargetG (a floor).
 * - fiber:   14 g per 1,000 kcal. (USDA Dietary Guidelines / DRI)
 * - fat:     profile.fatPercentOfKcal of target kcal (within the 20–35% AMDR).
 * - carbs:   the remaining calories (lands within the 45–65% AMDR).
 */
export function computeTargets(p: Profile): TargetBreakdown {
  const kg = p.weightLb * LB_TO_KG;
  const cm = p.heightIn * IN_TO_CM;
  const sexConstant = p.sex === 'male' ? 5 : -161;

  const bmr = 10 * kg + 6.25 * cm - 5 * p.age + sexConstant;
  const tdee = bmr * ACTIVITY_FACTORS[p.activity];
  const targetKcal = p.targetKcalOverride ?? round50(tdee - p.dailyDeficitKcal);
  const deficitKcal = round(tdee - targetKcal);

  const protein_g = p.dailyProteinTargetG;
  const fat_g = round((p.fatPercentOfKcal * targetKcal) / 9);
  const fiber_g = round((14 * targetKcal) / 1000);
  const carbs_g = round((targetKcal - protein_g * 4 - fat_g * 9) / 4);

  return {
    bmr: round(bmr),
    tdee: round(tdee),
    deficitKcal,
    explicitTarget: p.targetKcalOverride !== undefined,
    weeklyLossLb: round1((deficitKcal * 7) / KCAL_PER_LB),
    targets: { kcal: targetKcal, protein_g, carbs_g, fat_g, fiber_g },
  };
}
