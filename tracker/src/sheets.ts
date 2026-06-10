import { GoogleAuth } from 'google-auth-library';
import type { MealRow } from '@healthy-cooking/shared';
import { requireEnv, tryEnv } from './config.js';
import { DASHBOARD_TAB, buildDashboardCells, quoteSheetRef } from './dashboard.js';
import type { DashboardCell } from './dashboard.js';

const SCOPES = ['https://www.googleapis.com/auth/spreadsheets'];

export const HEADER_ROW = [
  'timestamp',
  'meal_type',
  'item',
  'qty',
  'unit',
  'grams',
  'kcal',
  'protein_g',
  'carbs_g',
  'fat_g',
  'fiber_g',
  'fdc_id',
  'fdc_description',
  'raw_transcript',
];

// Last column letter for the sheet range, derived from HEADER_ROW length.
// 14 columns → 'N'. Kept derived so adding columns doesn't drift.
const LAST_COL = String.fromCharCode('A'.charCodeAt(0) + HEADER_ROW.length - 1);

interface ServiceAccountCredentials {
  client_email: string;
  private_key: string;
  [key: string]: unknown;
}

let auth: GoogleAuth | undefined;
let authMode: 'service-account' | 'adc' | undefined;

/**
 * Build a GoogleAuth instance. Resolution order:
 *   1. GOOGLE_SHEETS_CREDENTIALS_JSON (env or Keychain) → service-account JWT auth
 *   2. Application Default Credentials → user-OAuth refresh tokens from
 *      `gcloud auth application-default login` (or any other ADC source)
 *
 * If neither is set, construction succeeds but the first API call throws.
 * getAccessToken() catches that and rewrites the error to point the user
 * at scripts/setup-secrets.sh or scripts/setup-gcloud-adc.sh.
 */
function getAuth(): GoogleAuth {
  if (!auth) {
    const raw = tryEnv('GOOGLE_SHEETS_CREDENTIALS_JSON');
    if (raw) {
      let credentials: ServiceAccountCredentials;
      try {
        credentials = JSON.parse(raw) as ServiceAccountCredentials;
      } catch {
        throw new Error(
          'GOOGLE_SHEETS_CREDENTIALS_JSON is set but not valid JSON. ' +
            'Re-run scripts/setup-secrets.sh to re-import the service account file.',
        );
      }
      if (!credentials.client_email || !credentials.private_key) {
        throw new Error(
          'GOOGLE_SHEETS_CREDENTIALS_JSON is missing client_email or private_key — ' +
            'not a service account key file?',
        );
      }
      auth = new GoogleAuth({ credentials, scopes: SCOPES });
      authMode = 'service-account';
    } else {
      // ADC: auto-discovers ~/.config/gcloud/application_default_credentials.json,
      // GOOGLE_APPLICATION_CREDENTIALS, GCE/GKE metadata, etc.
      auth = new GoogleAuth({ scopes: SCOPES });
      authMode = 'adc';
    }
  }
  return auth;
}

export function getAuthMode(): 'service-account' | 'adc' | undefined {
  return authMode;
}

export async function getAccessToken(): Promise<string> {
  let token: string | null | undefined;
  try {
    token = await getAuth().getAccessToken();
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (
      msg.includes('Could not load the default credentials') ||
      msg.includes('Application Default Credentials')
    ) {
      throw new Error(
        'No Google credentials available. Set up one of:\n' +
          '  • Service account (key in Keychain):  bash scripts/setup-secrets.sh\n' +
          '  • User OAuth via gcloud ADC:          bash scripts/setup-gcloud-adc.sh\n' +
          'See docs/google-sheets-setup.md for the full walkthrough.',
      );
    }
    throw err;
  }
  if (!token) throw new Error('Could not obtain Google access token');
  return token;
}

/**
 * Resolve the target tab: env override `SHEETS_TAB` wins; otherwise the
 * spreadsheet's first sheet. Returns both the title (for A1 range refs)
 * and the numeric `sheetId` (gid; required by batchUpdate requests like
 * insertDimension).
 */
export async function resolveTab(
  spreadsheetId: string,
): Promise<{ title: string; sheetId: number }> {
  const token = await getAccessToken();
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties.title,sheets.properties.sheetId`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw await sheetsError(res, 'reading sheet metadata');
  const data = (await res.json()) as {
    sheets?: Array<{ properties?: { title?: string; sheetId?: number } }>;
  };
  const sheets = data.sheets ?? [];

  const wantTitle = process.env.SHEETS_TAB;
  if (wantTitle) {
    const match = sheets.find((s) => s.properties?.title === wantTitle);
    if (!match?.properties || match.properties.sheetId === undefined) {
      throw new Error(`SHEETS_TAB="${wantTitle}" set but no tab with that name in the spreadsheet.`);
    }
    return { title: wantTitle, sheetId: match.properties.sheetId };
  }

  const first = sheets[0];
  if (!first?.properties?.title || first.properties.sheetId === undefined) {
    throw new Error('Spreadsheet has no sheets/tabs?');
  }
  return { title: first.properties.title, sheetId: first.properties.sheetId };
}

async function resolveTabName(spreadsheetId: string): Promise<string> {
  return (await resolveTab(spreadsheetId)).title;
}

async function sheetsError(res: Response, context: string): Promise<Error> {
  const text = await res.text();
  if (res.status === 403) {
    return new Error(
      `Sheets API 403 (permission denied) while ${context}.\n` +
        `Share the sheet with the service account's client_email ` +
        `(visible after running scripts/setup-secrets.sh) with Editor access.\n` +
        text,
    );
  }
  if (res.status === 404) {
    return new Error(
      `Sheets API 404 while ${context}. Check that SHEETS_ID is correct ` +
        `(the part of the sheet URL between /d/ and /edit).\n${text}`,
    );
  }
  return new Error(`Sheets API ${res.status} while ${context}:\n${text}`);
}

async function ensureHeaderRow(spreadsheetId: string, tab: string): Promise<void> {
  const token = await getAccessToken();
  const range = `${encodeURIComponent(tab)}!A1:${LAST_COL}1`;
  const getRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!getRes.ok) throw await sheetsError(getRes, 'reading header row');
  const data = (await getRes.json()) as { values?: unknown[][] };
  const existing = data.values?.[0] ?? [];
  // Rewrite if missing, shorter than HEADER_ROW (old schema), or first cell
  // is unexpected. Same-length headers with matching first cell are left alone.
  const looksCurrent =
    existing.length === HEADER_ROW.length && existing[0] === 'timestamp';
  if (looksCurrent) return;

  const putRes = await fetch(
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
  if (!putRes.ok) throw await sheetsError(putRes, 'writing header row');
}

/** Inverse of rowToValues: map a Sheets value array back into a MealRow.
 * Values come from the API with valueRenderOption=UNFORMATTED_VALUE, so
 * numbers arrive as numbers; empty cells arrive as "" or are omitted from
 * short rows. A blank nutrient cell becomes null (an FDC miss), never 0. */
function valuesToRow(v: unknown[]): MealRow {
  const str = (x: unknown): string => (x == null ? '' : String(x));
  const num = (x: unknown): number => (typeof x === 'number' ? x : Number(x) || 0);
  const nullableNum = (x: unknown): number | null => {
    if (x === '' || x == null) return null;
    return typeof x === 'number' ? x : Number(x);
  };
  return {
    timestamp: str(v[0]),
    meal_type: str(v[1]) as MealRow['meal_type'],
    item: str(v[2]),
    qty: num(v[3]),
    unit: str(v[4]),
    grams: num(v[5]),
    kcal: nullableNum(v[6]),
    protein_g: nullableNum(v[7]),
    carbs_g: nullableNum(v[8]),
    fat_g: nullableNum(v[9]),
    fiber_g: nullableNum(v[10]),
    fdc_id: nullableNum(v[11]),
    fdc_description: v[12] == null || v[12] === '' ? null : str(v[12]),
    raw_transcript: str(v[13]),
  };
}

export function rowToValues(row: MealRow): (string | number | null)[] {
  return [
    row.timestamp,
    row.meal_type,
    row.item,
    row.qty,
    row.unit,
    row.grams,
    row.kcal,
    row.protein_g,
    row.carbs_g,
    row.fat_g,
    row.fiber_g,
    row.fdc_id,
    row.fdc_description,
    row.raw_transcript,
  ];
}

export interface AppendOptions {
  test?: boolean;
}

export interface ReadOptions {
  test?: boolean;
}

/**
 * Read every logged meal row back from the configured Google Sheet. Skips
 * the header row. Read-only — honors `test` (reads SHEETS_ID_TEST) purely
 * for symmetry with appendRows; reading the live sheet is also harmless.
 */
export async function readRows(opts: ReadOptions = {}): Promise<MealRow[]> {
  const spreadsheetId = requireEnv(opts.test ? 'SHEETS_ID_TEST' : 'SHEETS_ID');
  const tab = await resolveTabName(spreadsheetId);

  const token = await getAccessToken();
  const range = `${encodeURIComponent(tab)}!A:${LAST_COL}`;
  const res = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}?valueRenderOption=UNFORMATTED_VALUE`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!res.ok) throw await sheetsError(res, 'reading rows');

  const data = (await res.json()) as { values?: unknown[][] };
  const all = data.values ?? [];
  // Drop the header row when present. An empty sheet yields no rows.
  const dataRows = all[0]?.[0] === 'timestamp' ? all.slice(1) : all;
  return dataRows.map(valuesToRow);
}

/**
 * Append meal rows to the configured Google Sheet. Initializes the header
 * row on first write if missing. Resolves the tab name lazily (env override
 * or first tab of the sheet).
 */
export async function appendRows(rows: MealRow[], opts: AppendOptions = {}): Promise<{
  spreadsheetId: string;
  tab: string;
  rowsAppended: number;
}> {
  const spreadsheetId = requireEnv(opts.test ? 'SHEETS_ID_TEST' : 'SHEETS_ID');
  const tab = await resolveTabName(spreadsheetId);
  await ensureHeaderRow(spreadsheetId, tab);

  const token = await getAccessToken();
  const range = `${encodeURIComponent(tab)}!A:${LAST_COL}`;
  const res = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ values: rows.map(rowToValues) }),
    },
  );
  if (!res.ok) throw await sheetsError(res, 'appending rows');

  return { spreadsheetId, tab, rowsAppended: rows.length };
}

/**
 * Add a tab to the spreadsheet if it doesn't already exist. Returns true if it
 * was created, false if it was already present (idempotent — safe to re-run).
 */
async function ensureSheetTab(spreadsheetId: string, title: string): Promise<boolean> {
  const token = await getAccessToken();
  const metaUrl = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties.title`;
  const res = await fetch(metaUrl, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw await sheetsError(res, 'reading sheet metadata');
  const data = (await res.json()) as { sheets?: Array<{ properties?: { title?: string } }> };
  if ((data.sheets ?? []).some((s) => s.properties?.title === title)) return false;

  const addRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests: [{ addSheet: { properties: { title } } }] }),
    },
  );
  if (!addRes.ok) throw await sheetsError(addRes, `creating the "${title}" tab`);
  return true;
}

/** Clear all values from a tab so a re-run leaves no stale cells behind. */
async function clearTab(spreadsheetId: string, tab: string): Promise<void> {
  const token = await getAccessToken();
  const range = `${encodeURIComponent(tab)}!A:Z`;
  const res = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}:clear`,
    { method: 'POST', headers: { Authorization: `Bearer ${token}` } },
  );
  if (!res.ok) throw await sheetsError(res, `clearing the "${tab}" tab`);
}

/**
 * Write the dashboard cells with valueInputOption=USER_ENTERED so the leading
 * `=` strings are parsed as live formulas (RAW would store them as text).
 */
async function batchWriteFormulas(
  spreadsheetId: string,
  tab: string,
  cells: DashboardCell[],
): Promise<void> {
  const token = await getAccessToken();
  const body = {
    valueInputOption: 'USER_ENTERED',
    data: cells.map((c) => ({
      range: `${quoteSheetRef(tab)}!${c.a1}`,
      values: [[c.value]],
    })),
  };
  const res = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchUpdate`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
  if (!res.ok) throw await sheetsError(res, `writing the "${tab}" tab`);
}

export interface DashboardOptions {
  test?: boolean;
  /** Resolve + build the formulas but make no writes (preview). */
  dryRun?: boolean;
}

/**
 * Install (or refresh) the at-a-glance Dashboard tab: a formula-driven view of
 * daily totals + a per-meal calorie breakdown that reads from the log tab and
 * recomputes live. Non-destructive to the log — only the Dashboard tab is
 * touched. Idempotent: clears and rewrites its formulas each run, so re-running
 * also repairs a renamed log tab.
 */
export async function installDashboard(opts: DashboardOptions = {}): Promise<{
  spreadsheetId: string;
  logTab: string;
  dashboardTab: string;
  created: boolean;
  cells: DashboardCell[];
}> {
  const spreadsheetId = requireEnv(opts.test ? 'SHEETS_ID_TEST' : 'SHEETS_ID');
  const { title: logTab } = await resolveTab(spreadsheetId);
  if (logTab === DASHBOARD_TAB) {
    throw new Error(
      `The resolved data tab is "${DASHBOARD_TAB}" itself — set SHEETS_TAB to ` +
        'your meal-log tab so the dashboard can read from it.',
    );
  }
  const cells = buildDashboardCells(logTab);
  if (opts.dryRun) {
    return { spreadsheetId, logTab, dashboardTab: DASHBOARD_TAB, created: false, cells };
  }
  const created = await ensureSheetTab(spreadsheetId, DASHBOARD_TAB);
  await clearTab(spreadsheetId, DASHBOARD_TAB);
  await batchWriteFormulas(spreadsheetId, DASHBOARD_TAB, cells);
  return { spreadsheetId, logTab, dashboardTab: DASHBOARD_TAB, created, cells };
}
