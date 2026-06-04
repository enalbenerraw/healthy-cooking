import type { Profile } from './targets.js';

// Blane's profile — the single source of truth for daily targets. Edit these
// inputs and `pnpm menu:targets` (and, later, every generated menu) updates.
// Targets are DERIVED from this, never invented; see docs/menus.md for the
// formula and citations.
export const profile: Profile = {
  age: 57,
  sex: 'male',
  heightIn: 75, // 6 ft 3 in
  weightLb: 275, // down 25 lb in 2026, still losing
  activity: 'light', // ~140 min/week moderate cardio (treadmill fast-walking)
  goal: 'lose',
  dailyDeficitKcal: 750, // fallback only — overridden by targetKcalOverride below
  targetKcalOverride: 2400, // explicit target "for now" (implies ~−567/day, ≈1.1 lb/week)
  dailyProteinTargetG: 100, // a floor; ≈0.8 g/kg RDA reference at current weight
  fatPercentOfKcal: 0.3,
  // Eating windows: 3 meals + 2 snacks/day — protein spreads across them.
};
