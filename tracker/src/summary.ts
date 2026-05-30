import type { MealRow, MealType } from '@healthy-cooking/shared';
import { pad } from './format.js';

/** Meal types in the order a day is eaten, for grouped output. */
const MEAL_ORDER: MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];

/** Rows whose timestamp falls on the same *local* calendar day as `ref`.
 * Timestamps are stored as UTC ISO strings, but meals are eaten on local
 * time, so we compare local Y/M/D. Rows with an unparseable timestamp are
 * dropped (defensive — a malformed cell shouldn't crash the summary). */
export function rowsForLocalDay(rows: MealRow[], ref: Date): MealRow[] {
  const y = ref.getFullYear();
  const m = ref.getMonth();
  const d = ref.getDate();
  return rows.filter((r) => {
    const t = new Date(r.timestamp);
    if (Number.isNaN(t.getTime())) return false;
    return t.getFullYear() === y && t.getMonth() === m && t.getDate() === d;
  });
}

export interface DayTotals {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number;
  /** Rows counted in the totals. */
  itemCount: number;
  /** Rows whose kcal was null (FDC miss) — summed as 0 but surfaced so the
   * total is never silently understated. */
  missingNutrition: number;
}

/** Sum nutrients across rows. Null nutrients (FDC misses) contribute 0 but
 * are tallied in `missingNutrition`. Sums are rounded to one decimal to
 * match the per-row precision written by the tracker. */
export function sumTotals(rows: MealRow[]): DayTotals {
  const round1 = (n: number): number => Math.round(n * 10) / 10;
  const totals: DayTotals = {
    kcal: 0,
    protein_g: 0,
    carbs_g: 0,
    fat_g: 0,
    fiber_g: 0,
    itemCount: rows.length,
    missingNutrition: 0,
  };
  for (const r of rows) {
    if (r.kcal === null) totals.missingNutrition++;
    totals.kcal += r.kcal ?? 0;
    totals.protein_g += r.protein_g ?? 0;
    totals.carbs_g += r.carbs_g ?? 0;
    totals.fat_g += r.fat_g ?? 0;
    totals.fiber_g += r.fiber_g ?? 0;
  }
  totals.kcal = Math.round(totals.kcal);
  totals.protein_g = round1(totals.protein_g);
  totals.carbs_g = round1(totals.carbs_g);
  totals.fat_g = round1(totals.fat_g);
  totals.fiber_g = round1(totals.fiber_g);
  return totals;
}

/** Compact macro one-liner for a totals row (no "per 100g" — these are
 * absolute day totals, not FDC per-100g values). */
function formatTotals(t: DayTotals): string {
  return [
    `${t.kcal} kcal`,
    `${t.protein_g.toFixed(1)}g P`,
    `${t.carbs_g.toFixed(1)}g C`,
    `${t.fat_g.toFixed(1)}g F`,
    `${t.fiber_g.toFixed(1)}g Fi`,
  ].join(' · ');
}

/** Render the full day summary: items grouped by meal type, then a TOTAL
 * line. `ref` sets which local day to summarize (and labels the header). */
export function formatDaySummary(rows: MealRow[], ref: Date): string {
  const today = rowsForLocalDay(rows, ref);
  const dateLabel = ref.toLocaleDateString(undefined, {
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });

  if (today.length === 0) {
    return `📅 ${dateLabel}\n   No meals logged today.`;
  }

  const lines: string[] = [`📅 ${dateLabel}`];
  for (const meal of MEAL_ORDER) {
    const group = today.filter((r) => r.meal_type === meal);
    if (group.length === 0) continue;
    lines.push(`\n  ${meal}`);
    for (const r of group) {
      const kcal = r.kcal === null ? '   —  ' : `${pad(String(Math.round(r.kcal)), 4)} kcal`;
      lines.push(`    ${pad(r.item, 28)} ${kcal}`);
    }
  }

  const totals = sumTotals(today);
  lines.push(`\n  TOTAL (${totals.itemCount} item${totals.itemCount === 1 ? '' : 's'})`);
  lines.push(`    ${formatTotals(totals)}`);
  if (totals.missingNutrition > 0) {
    lines.push(
      `    ⚠️  ${totals.missingNutrition} item(s) missing nutrition (counted as 0 — fix in the sheet)`,
    );
  }
  return lines.join('\n');
}
