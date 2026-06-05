/**
 * Parse a `--date` arg (`YYYY-MM-DD`) into a Date anchored at noon *local*
 * time on that calendar day.
 *
 * The summary/`--today` views bucket rows by their *local* calendar date
 * (see `rowsForLocalDay` in summary.ts), even though timestamps are stored
 * as UTC ISO strings. Anchoring a backdated entry at noon local time makes
 * it land on the intended day regardless of the user's UTC offset or DST —
 * the widest possible margin from either midnight boundary. The caller
 * serializes the result with `.toISOString()` for storage, identical in
 * shape to a live (`new Date()`) entry.
 *
 * @param input  The raw `--date` value.
 * @param now    Reference "today" (injectable for tests); defaults to now.
 * @throws if the string is malformed, not a real calendar date, or in the
 *         future (backdating is for catching up on missed meals).
 */
export function parseDateArg(input: string, now: Date = new Date()): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.trim());
  if (!match) {
    throw new Error(`--date must be in YYYY-MM-DD format (got "${input}").`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  const date = new Date(year, month - 1, day, 12, 0, 0, 0);
  // Reject calendar-invalid dates: JS rolls 2026-02-30 over into March, so
  // a mismatch on any field means the input wasn't a real date.
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    throw new Error(`--date "${input}" is not a real calendar date.`);
  }

  // Catch-up logging targets past days or today; a future date is almost
  // always a typo (e.g. a transposed year), so refuse it loudly.
  const endOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    23,
    59,
    59,
    999,
  );
  if (date.getTime() > endOfToday.getTime()) {
    throw new Error(
      `--date "${input}" is in the future; backdating is for catching up on missed meals.`,
    );
  }

  return date;
}
