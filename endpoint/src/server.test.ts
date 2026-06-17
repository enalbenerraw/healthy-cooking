import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import { test } from 'node:test';
import type { MealRow, ParsedMeal } from '@healthy-cooking/shared';
import type { PreparedLog } from 'tracker/log-core';
import { authorized, handleCommit, handlePrepare, type ServerDeps } from './server.js';

function row(over: Partial<MealRow> = {}): MealRow {
  return {
    timestamp: '2026-06-17T12:00:00.000Z',
    meal_type: 'lunch',
    item: 'banana',
    qty: 1,
    unit: 'piece',
    grams: 118,
    kcal: 105,
    protein_g: 1.3,
    carbs_g: 27,
    fat_g: 0.4,
    fiber_g: 3.1,
    fdc_id: 173944,
    fdc_description: 'Bananas, raw',
    raw_transcript: 'a banana',
    ...over,
  };
}

function prepared(over: Partial<PreparedLog> = {}): PreparedLog {
  const parsed: ParsedMeal = { meal_type: 'lunch', items: [{ name: 'banana', qty: 1, unit: 'piece', grams: 118 }] };
  return {
    parsed,
    transcript: 'a banana',
    timestamp: '2026-06-17T12:00:00.000Z',
    rows: [row()],
    resolutions: [],
    misses: [],
    ...over,
  };
}

const fakeDeps = (over: Partial<ServerDeps> = {}): ServerDeps => ({
  prepare: async () => prepared(),
  commit: async (rows) => ({ rowsAppended: rows.length, spreadsheetId: 'sheet123', tab: 'Log' }),
  ...over,
});

const reqWith = (authHeader?: string): IncomingMessage =>
  ({ headers: authHeader ? { authorization: authHeader } : {} }) as IncomingMessage;

test('authorized accepts the exact Bearer token and rejects everything else', () => {
  assert.equal(authorized(reqWith('Bearer s3cret'), 's3cret'), true);
  assert.equal(authorized(reqWith('Bearer wrong'), 's3cret'), false);
  assert.equal(authorized(reqWith('s3cret'), 's3cret'), false); // missing "Bearer "
  assert.equal(authorized(reqWith(undefined), 's3cret'), false); // no header
  assert.equal(authorized(reqWith('Bearer s3cre'), 's3cret'), false); // length mismatch
});

test('handlePrepare rejects a missing/blank transcript', async () => {
  for (const body of [undefined, {}, { transcript: '' }, { transcript: '   ' }, { transcript: 5 }]) {
    const res = await handlePrepare(body, fakeDeps());
    assert.equal(res.status, 400);
  }
});

test('handlePrepare returns rows + a summary for a valid transcript', async () => {
  const res = await handlePrepare({ transcript: 'a banana' }, fakeDeps());
  assert.equal(res.status, 200);
  const body = res.body as { rows: MealRow[]; summary: string; misses: string[] };
  assert.equal(body.rows.length, 1);
  assert.match(body.summary, /lunch/);
  assert.match(body.summary, /105 kcal/);
});

test('handlePrepare summary surfaces FDC misses, never hides them', async () => {
  const res = await handlePrepare(
    { transcript: 'mystery stew' },
    fakeDeps({ prepare: async () => prepared({ misses: ['mystery stew'], rows: [row({ kcal: null })] }) }),
  );
  assert.match((res.body as { summary: string }).summary, /no FDC match: mystery stew/);
});

test('handleCommit rejects empty or malformed rows', async () => {
  assert.equal((await handleCommit({}, fakeDeps())).status, 400);
  assert.equal((await handleCommit({ rows: [] }, fakeDeps())).status, 400);
  assert.equal((await handleCommit({ rows: [{ item: 'x' }] }, fakeDeps())).status, 400); // missing fields
});

test('handleCommit writes rows and reports the live target by default', async () => {
  let sawTest: boolean | undefined;
  const res = await handleCommit(
    { rows: [row()] },
    fakeDeps({
      commit: async (rows, test) => {
        sawTest = test;
        return { rowsAppended: rows.length, spreadsheetId: 'sheet123', tab: 'Log' };
      },
    }),
  );
  assert.equal(res.status, 200);
  assert.equal(sawTest, false);
  assert.deepEqual(res.body, {
    ok: true,
    rowsAppended: 1,
    sheet: 'sheet123',
    tab: 'Log',
    target: 'LIVE',
  });
});

test('handleCommit honors test:true to route at the test sheet', async () => {
  let sawTest: boolean | undefined;
  await handleCommit(
    { rows: [row()], test: true },
    fakeDeps({
      commit: async (rows, test) => {
        sawTest = test;
        return { rowsAppended: rows.length, spreadsheetId: 'sheetTEST', tab: 'Log' };
      },
    }),
  );
  assert.equal(sawTest, true);
});
