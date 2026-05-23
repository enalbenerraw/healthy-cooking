#!/usr/bin/env node
/**
 * One-shot migration: insert a `grams` column at position F in the configured
 * Google Sheet so existing rows align with the 14-column schema introduced
 * when we added portion-aware nutrient scaling.
 *
 * Before:  A=timestamp B=meal_type C=item D=qty E=unit F=kcal      … M=raw_transcript
 * After:   A=timestamp B=meal_type C=item D=qty E=unit F=grams G=kcal … N=raw_transcript
 *
 * Idempotent: if the sheet already has the 14-column header, exits without
 * touching anything. If the sheet is empty, just writes the new header.
 *
 * Usage:
 *   pnpm --filter tracker migrate:add-grams --test     # SHEETS_ID_TEST
 *   pnpm --filter tracker migrate:add-grams            # SHEETS_ID (live)
 *   pnpm --filter tracker migrate:add-grams --test --yes   # skip confirmation
 */
import { parseArgs } from 'node:util';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { requireEnv } from '../src/config.js';
import { HEADER_ROW, getAccessToken, resolveTab } from '../src/sheets.js';

// Column index (0-based) where `grams` is inserted. Must match HEADER_ROW.
const GRAMS_COL_INDEX = HEADER_ROW.indexOf('grams');

const LAST_COL = String.fromCharCode('A'.charCodeAt(0) + HEADER_ROW.length - 1);
const OLD_HEADER_LENGTH = HEADER_ROW.length - 1;

async function readHeader(
  spreadsheetId: string,
  tabTitle: string,
): Promise<string[]> {
  const token = await getAccessToken();
  // Read enough columns to detect both old (13) and new (14) headers.
  const range = `${encodeURIComponent(tabTitle)}!A1:${LAST_COL}1`;
  const res = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!res.ok) throw new Error(`Sheets API ${res.status} reading header: ${await res.text()}`);
  const data = (await res.json()) as { values?: string[][] };
  return data.values?.[0] ?? [];
}

async function insertGramsColumn(spreadsheetId: string, sheetId: number): Promise<void> {
  const token = await getAccessToken();
  const body = {
    requests: [
      {
        insertDimension: {
          range: {
            sheetId,
            dimension: 'COLUMNS',
            startIndex: GRAMS_COL_INDEX,
            endIndex: GRAMS_COL_INDEX + 1,
          },
          inheritFromBefore: true,
        },
      },
    ],
  };
  const res = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    },
  );
  if (!res.ok) throw new Error(`Sheets API ${res.status} inserting column: ${await res.text()}`);
}

async function writeHeader(spreadsheetId: string, tabTitle: string): Promise<void> {
  const token = await getAccessToken();
  const range = `${encodeURIComponent(tabTitle)}!A1:${LAST_COL}1`;
  const res = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}?valueInputOption=RAW`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ values: [HEADER_ROW] }),
    },
  );
  if (!res.ok) throw new Error(`Sheets API ${res.status} writing header: ${await res.text()}`);
}

async function confirm(prompt: string): Promise<boolean> {
  const rl = readline.createInterface({ input, output });
  try {
    const answer = (await rl.question(`${prompt} [y/N] `)).trim().toLowerCase();
    return answer === 'y' || answer === 'yes';
  } finally {
    rl.close();
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      test: { type: 'boolean', default: false },
      yes: { type: 'boolean', default: false },
    },
  });

  const spreadsheetId = requireEnv(values.test ? 'SHEETS_ID_TEST' : 'SHEETS_ID');
  const target = values.test ? 'TEST' : 'LIVE';

  console.log(`Migrating ${target} sheet (${spreadsheetId})…`);

  const { title: tabTitle, sheetId } = await resolveTab(spreadsheetId);
  console.log(`  Tab: "${tabTitle}" (sheetId=${sheetId})`);

  const header = await readHeader(spreadsheetId, tabTitle);
  console.log(`  Current header (${header.length} cols): ${JSON.stringify(header)}`);

  // Case 1: already migrated.
  if (
    header.length === HEADER_ROW.length &&
    header[GRAMS_COL_INDEX] === 'grams' &&
    header[0] === 'timestamp'
  ) {
    console.log('✓ Already migrated. Nothing to do.');
    return;
  }

  // Case 2: empty sheet — just write the new header.
  if (header.length === 0) {
    if (!values.yes && !(await confirm(`Sheet is empty. Write new ${HEADER_ROW.length}-column header?`))) {
      console.log('Aborted.');
      return;
    }
    await writeHeader(spreadsheetId, tabTitle);
    console.log(`✓ Wrote new header to A1:${LAST_COL}1.`);
    return;
  }

  // Case 3: old 13-column schema — insert column F, then rewrite header.
  const oldLooksRight =
    header.length === OLD_HEADER_LENGTH &&
    header[0] === 'timestamp' &&
    header[GRAMS_COL_INDEX] === 'kcal';
  if (!oldLooksRight) {
    console.error(
      `✗ Unexpected header shape. Expected either an empty sheet, the new ${HEADER_ROW.length}-col schema, ` +
        `or the old ${OLD_HEADER_LENGTH}-col schema with 'kcal' at column ${GRAMS_COL_INDEX + 1}.`,
    );
    console.error('  Refusing to mutate. Fix the header manually or delete the sheet contents and re-run.');
    process.exit(2);
  }

  console.log('\nProposed change:');
  console.log(`  • Insert empty column at position ${GRAMS_COL_INDEX + 1} (between "unit" and "kcal")`);
  console.log(`  • Rewrite row 1 to: ${HEADER_ROW.join(' | ')}`);
  console.log('  Existing data rows: grams will be empty for prior entries; all other values stay aligned.');

  if (!values.yes) {
    if (!(await confirm(`Apply to ${target} sheet?`))) {
      console.log('Aborted.');
      return;
    }
  }

  await insertGramsColumn(spreadsheetId, sheetId);
  await writeHeader(spreadsheetId, tabTitle);

  console.log(`✓ Migration applied to ${target} sheet.`);
}

main().catch((err: unknown) => {
  console.error(`❌ ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
