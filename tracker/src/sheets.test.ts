import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { HEADER_ROW, getAccessToken, getAuthMode } from './sheets.js';

const CREDS_ENV = 'GOOGLE_SHEETS_CREDENTIALS_JSON';
let savedCreds: string | undefined;

beforeEach(() => {
  savedCreds = process.env[CREDS_ENV];
});

afterEach(() => {
  if (savedCreds === undefined) delete process.env[CREDS_ENV];
  else process.env[CREDS_ENV] = savedCreds;
});

test('HEADER_ROW is 14 columns, timestamp-first, raw_transcript-last', () => {
  // sheets.ts derives the A:N range from HEADER_ROW.length; if this count
  // changes without a matching rowToValues update, append calls silently
  // truncate. Pin the shape.
  assert.equal(HEADER_ROW.length, 14);
  assert.equal(HEADER_ROW[0], 'timestamp');
  assert.equal(HEADER_ROW.at(-1), 'raw_transcript');
  for (const col of ['kcal', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g', 'fdc_id']) {
    assert.ok(HEADER_ROW.includes(col), `missing column: ${col}`);
  }
});

test('getAccessToken rewrites malformed-JSON creds into a setup hint', async () => {
  process.env[CREDS_ENV] = '{not valid json';
  await assert.rejects(
    () => getAccessToken(),
    /GOOGLE_SHEETS_CREDENTIALS_JSON is set but not valid JSON/,
  );
  // Validation fails before `auth` is memoized — authMode stays undefined,
  // so this test can run in any order without polluting the singleton.
  assert.equal(getAuthMode(), undefined);
});

test('getAccessToken rejects service-account JSON missing client_email/private_key', async () => {
  process.env[CREDS_ENV] = JSON.stringify({ project_id: 'foo' });
  await assert.rejects(
    () => getAccessToken(),
    /missing client_email or private_key/,
  );
  assert.equal(getAuthMode(), undefined);
});
