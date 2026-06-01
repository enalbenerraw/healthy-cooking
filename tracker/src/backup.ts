import type { MealRow } from '@healthy-cooking/shared';
import { HEADER_ROW, rowToValues } from './sheets.js';

/** ISO 8601 week stamp for a date, e.g. "2026-W22". Week 1 is the week
 * containing the year's first Thursday; weeks start Monday. Computed on a
 * UTC copy of the date's local Y/M/D so the stamp tracks the local calendar
 * week without DST/timezone drift. The returned year is the ISO week-year,
 * which can differ from the calendar year at the boundary (e.g. 2025-12-29
 * falls in 2026-W01). */
export function isoWeekStamp(date: Date): string {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = (d.getUTCDay() + 6) % 7; // Mon=0 .. Sun=6
  d.setUTCDate(d.getUTCDate() - dayNum + 3); // shift to this week's Thursday
  const isoYear = d.getUTCFullYear();
  const firstThursday = new Date(Date.UTC(isoYear, 0, 4)); // Jan 4 is always in week 1
  const ftDayNum = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - ftDayNum + 3);
  const week = 1 + Math.round((d.getTime() - firstThursday.getTime()) / (7 * 24 * 3600 * 1000));
  return `${isoYear}-W${String(week).padStart(2, '0')}`;
}

/** RFC 4180 cell: quote when the value contains a comma, quote, or newline,
 * doubling any embedded quotes. null → empty cell (never the string "null"). */
function csvCell(value: string | number | null): string {
  if (value === null) return '';
  const s = String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Serialize meal rows to a CSV string with the canonical HEADER_ROW header.
 * Column order comes from rowToValues (shared with the Sheets writer) so the
 * backup can't drift from the live schema. */
export function rowsToCsv(rows: MealRow[]): string {
  const lines = [HEADER_ROW.map(csvCell).join(',')];
  for (const row of rows) {
    lines.push(rowToValues(row).map(csvCell).join(','));
  }
  return `${lines.join('\n')}\n`;
}
