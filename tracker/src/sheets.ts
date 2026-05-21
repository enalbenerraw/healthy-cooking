import { GoogleAuth } from 'google-auth-library';
import type { MealRow } from '@healthy-cooking/shared';
import { requireEnv, tryEnv } from './config.js';

const SCOPES = ['https://www.googleapis.com/auth/spreadsheets'];

const HEADER_ROW = [
  'timestamp',
  'meal_type',
  'item',
  'qty',
  'unit',
  'kcal',
  'protein_g',
  'carbs_g',
  'fat_g',
  'fiber_g',
  'fdc_id',
  'fdc_description',
  'raw_transcript',
];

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

async function getAccessToken(): Promise<string> {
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
 * Pick a target tab name: env override `SHEETS_TAB` wins; otherwise read
 * the spreadsheet's first sheet (whatever name Google gave it — "Sheet1"
 * by default for an empty new sheet, or "Log" if the user renamed it).
 */
async function resolveTabName(spreadsheetId: string): Promise<string> {
  if (process.env.SHEETS_TAB) return process.env.SHEETS_TAB;
  const token = await getAccessToken();
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties.title`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw await sheetsError(res, 'reading sheet metadata');
  const data = (await res.json()) as { sheets?: Array<{ properties?: { title?: string } }> };
  const title = data.sheets?.[0]?.properties?.title;
  if (!title) throw new Error('Spreadsheet has no sheets/tabs?');
  return title;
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
  const range = `${encodeURIComponent(tab)}!A1:M1`;
  const getRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!getRes.ok) throw await sheetsError(getRes, 'reading header row');
  const data = (await getRes.json()) as { values?: unknown[][] };
  const existing = data.values?.[0] ?? [];
  if (existing.length > 0 && existing[0] === 'timestamp') return;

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

function rowToValues(row: MealRow): (string | number | null)[] {
  return [
    row.timestamp,
    row.meal_type,
    row.item,
    row.qty,
    row.unit,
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
  const range = `${encodeURIComponent(tab)}!A:M`;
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
