/**
 * Builders for the in-sheet "Dashboard" tab: a non-destructive, formula-driven
 * view that aggregates the flat meal log into at-a-glance daily totals and a
 * per-meal calorie breakdown. Pure (no Sheets API calls) so it stays testable;
 * sheets.ts wires these formulas into the live spreadsheet.
 *
 * The log is one row per ingredient — timestamp (col A, ISO string),
 * meal_type (col B), and the nutrient columns kcal..fiber_g (cols G..K). The
 * formulas extract the calendar day with LEFT(...,10) (the UTC date — see the
 * day-bucketing caveat in docs/google-sheets-setup.md) and let Sheets' QUERY
 * do the grouping, so the tab recomputes live as new rows append.
 */

/** Tab the dashboard formulas are written into. */
export const DASHBOARD_TAB = 'Dashboard';

export interface DashboardCell {
  /** A1 reference within the dashboard tab, e.g. "A2". */
  a1: string;
  /** Cell content — a title string or a leading-`=` formula. */
  value: string;
}

/**
 * Render a sheet title for use inside a formula or range. A simple identifier
 * (letters, digits, underscore, not leading-digit) is used bare; anything else
 * (spaces, punctuation) is wrapped in single quotes with embedded quotes
 * doubled, per Google Sheets' A1 grammar.
 */
export function quoteSheetRef(title: string): string {
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(title)) return title;
  return `'${title.replace(/'/g, "''")}'`;
}

/**
 * Two QUERY tables that read from the log tab, side by side:
 *   A1  "Daily totals"        A2  date | kcal | protein | carbs | fat | fiber
 *   H1  "Calories by meal"    H2  date | <one column per meal_type>
 * Both sort newest-day-first and expand downward as the log grows. FDC-miss
 * rows have a blank kcal cell, which sum() ignores (counts as 0, never
 * fabricated) — matching the `--today` summary's treatment.
 */
export function buildDashboardCells(logTab: string): DashboardCell[] {
  const ref = quoteSheetRef(logTab);
  // ISO timestamps in col A → the YYYY-MM-DD prefix is the calendar day. Blank
  // rows map to "" and are filtered out by `where Col1 <> ''`.
  const day = `ARRAYFORMULA(IF(${ref}!A2:A="","",LEFT(${ref}!A2:A,10)))`;

  const dailyTotals =
    `=QUERY({${day}, ${ref}!G2:K}, ` +
    `"select Col1, sum(Col2), sum(Col3), sum(Col4), sum(Col5), sum(Col6) ` +
    `where Col1 <> '' group by Col1 order by Col1 desc ` +
    `label Col1 'date', sum(Col2) 'kcal', sum(Col3) 'protein g', ` +
    `sum(Col4) 'carbs g', sum(Col5) 'fat g', sum(Col6) 'fiber g'", 0)`;

  const byMeal =
    `=QUERY({${day}, ${ref}!B2:B, ${ref}!G2:G}, ` +
    `"select Col1, sum(Col3) where Col1 <> '' ` +
    `group by Col1 pivot Col2 order by Col1 desc label Col1 'date'", 0)`;

  return [
    { a1: 'A1', value: 'Daily totals' },
    { a1: 'A2', value: dailyTotals },
    { a1: 'H1', value: 'Calories by meal' },
    { a1: 'H2', value: byMeal },
  ];
}
