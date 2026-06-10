import type { DailyTargets, MealRow, MealType } from '@healthy-cooking/shared';
import { type DayTotals, rowsForLocalDay, sumTotals } from './summary.js';

/** Meal types in the order a day is eaten, for the per-meal breakdown. */
const MEAL_ORDER: MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];

/**
 * The Monday (noon local) of an ISO-8601 week stamp like "2026-W24". Inverse of
 * backup.ts `isoWeekStamp`. Jan 4 is always in ISO week 1, so week W's Monday is
 * week-1's Monday plus (W−1)×7 days. Computed on local dates (not UTC) so the
 * days line up with `rowsForLocalDay`, which buckets on local Y/M/D; pinned to
 * noon to sidestep DST edges. Throws on a malformed stamp.
 */
export function mondayOfIsoWeek(stamp: string): Date {
  const m = stamp.match(/^(\d{4})-W(\d{2})$/);
  if (!m) {
    throw new Error(`Invalid ISO week "${stamp}" — expected YYYY-Www, e.g. 2026-W24.`);
  }
  const year = Number(m[1]);
  const week = Number(m[2]);
  const jan4 = new Date(year, 0, 4);
  const jan4Day = (jan4.getDay() + 6) % 7; // Mon=0 .. Sun=6
  const monday = new Date(year, 0, 4 - jan4Day + (week - 1) * 7);
  monday.setHours(12, 0, 0, 0);
  return monday;
}

export interface DigestDay {
  /** Noon-local date for the day. */
  date: Date;
  /** Short label, e.g. "Mon Jun 08". */
  label: string;
  totals: DayTotals;
  logged: boolean;
}

export interface DigestAverages {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number;
}

export interface WeeklyDigest {
  weekStamp: string;
  /** All seven days Mon–Sun, in order (unlogged days included, totals = 0). */
  days: DigestDay[];
  /** Days with at least one logged item. */
  daysLogged: number;
  /** Totals summed across the whole week. */
  weekTotals: DayTotals;
  /** Mean per *logged* day (not per 7) — an unlogged day shouldn't drag the
   * average down. Zeroed when nothing was logged. */
  averages: DigestAverages;
  /** Total kcal per meal type across the week (FDC misses count as 0). */
  kcalByMeal: Record<MealType, number>;
  /** Daily targets to measure the averages against, when provided. */
  targets?: DailyTargets;
}

const round = (n: number): number => Math.round(n);
const round1 = (n: number): number => Math.round(n * 10) / 10;

function labelFor(date: Date): string {
  return date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: '2-digit' });
}

/**
 * Aggregate a week of meal rows into a structured digest: per-day totals across
 * the seven days of `weekStamp`, week totals, per-logged-day averages, and a
 * per-meal-type kcal split. Reuses the tracker's `sumTotals`/`rowsForLocalDay`
 * so the math matches `--today` exactly. Targets-agnostic — pass `targets` to
 * record them on the digest (the renderer adds the vs-target comparison).
 */
export function weeklyDigest(
  rows: MealRow[],
  weekStamp: string,
  targets?: DailyTargets,
): WeeklyDigest {
  const monday = mondayOfIsoWeek(weekStamp);
  const days: DigestDay[] = [];
  for (let i = 0; i < 7; i++) {
    const date = new Date(monday);
    date.setDate(monday.getDate() + i);
    const totals = sumTotals(rowsForLocalDay(rows, date));
    days.push({ date, label: labelFor(date), totals, logged: totals.itemCount > 0 });
  }

  // Week rows = the union of the seven local days (drops rows outside the week
  // and any with an unparseable timestamp, exactly as the daily filter does).
  const weekRows = days.flatMap((d) => rowsForLocalDay(rows, d.date));
  const weekTotals = sumTotals(weekRows);
  const daysLogged = days.filter((d) => d.logged).length;

  const avg = (total: number): number => (daysLogged > 0 ? round1(total / daysLogged) : 0);
  const averages: DigestAverages = {
    kcal: daysLogged > 0 ? round(weekTotals.kcal / daysLogged) : 0,
    protein_g: avg(weekTotals.protein_g),
    carbs_g: avg(weekTotals.carbs_g),
    fat_g: avg(weekTotals.fat_g),
    fiber_g: avg(weekTotals.fiber_g),
  };

  const kcalByMeal = { breakfast: 0, lunch: 0, dinner: 0, snack: 0 } as Record<MealType, number>;
  for (const r of weekRows) kcalByMeal[r.meal_type] += r.kcal ?? 0;
  for (const meal of MEAL_ORDER) kcalByMeal[meal] = round(kcalByMeal[meal]);

  return { weekStamp, days, daysLogged, weekTotals, averages, kcalByMeal, targets };
}

/** Render a target comparison cell: "88 / 100 (88%)", flagging under/over. */
function vsTarget(avg: number, target: number, unit: string): string {
  if (target <= 0) return `${avg}${unit}`;
  const pct = Math.round((avg / target) * 100);
  return `${avg}${unit} / ${target}${unit} (${pct}%)`;
}

/** Render a weekly digest as a self-contained markdown document. */
export function formatDigestMarkdown(d: WeeklyDigest): string {
  const first = d.days[0]!;
  const last = d.days[6]!;
  const range = `${labelFor(first.date)} – ${labelFor(last.date)}`;
  const lines: string[] = [
    `# Weekly digest — ${d.weekStamp}`,
    ``,
    `_${range} · ${d.daysLogged} of 7 days logged_`,
    ``,
    `## Daily totals`,
    ``,
    `| Day | kcal | Protein | Carbs | Fat | Fiber |`,
    `|-----|-----:|--------:|------:|----:|------:|`,
  ];
  for (const day of d.days) {
    if (!day.logged) {
      lines.push(`| ${day.label} | — | — | — | — | — |`);
      continue;
    }
    const t = day.totals;
    lines.push(
      `| ${day.label} | ${t.kcal} | ${t.protein_g.toFixed(1)}g | ${t.carbs_g.toFixed(1)}g | ` +
        `${t.fat_g.toFixed(1)}g | ${t.fiber_g.toFixed(1)}g |`,
    );
  }

  lines.push(``, `## Daily average${d.targets ? ' vs target' : ''}`, ``);
  const a = d.averages;
  if (d.targets) {
    const tg = d.targets;
    lines.push(
      `- **kcal:** ${vsTarget(a.kcal, tg.kcal, '')}`,
      `- **protein:** ${vsTarget(a.protein_g, tg.protein_g, 'g')}`,
      `- **carbs:** ${vsTarget(a.carbs_g, tg.carbs_g, 'g')}`,
      `- **fat:** ${vsTarget(a.fat_g, tg.fat_g, 'g')}`,
      `- **fiber:** ${vsTarget(a.fiber_g, tg.fiber_g, 'g')}`,
    );
  } else {
    lines.push(
      `${a.kcal} kcal · ${a.protein_g.toFixed(1)}g P · ${a.carbs_g.toFixed(1)}g C · ` +
        `${a.fat_g.toFixed(1)}g F · ${a.fiber_g.toFixed(1)}g Fi (per logged day)`,
    );
  }

  lines.push(``, `## Calories by meal (week total)`, ``);
  for (const meal of MEAL_ORDER) {
    lines.push(`- ${meal}: ${d.kcalByMeal[meal]} kcal`);
  }

  if (d.weekTotals.missingNutrition > 0) {
    lines.push(
      ``,
      `> ⚠️ ${d.weekTotals.missingNutrition} item(s) had no FDC match this week and ` +
        `counted as 0 — totals are a floor. Fix those rows in the sheet to firm them up.`,
    );
  }

  lines.push(``);
  return lines.join('\n');
}
