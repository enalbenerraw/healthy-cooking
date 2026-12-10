import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { test } from 'node:test';
import type { MealRow, ParsedMeal } from '@healthy-cooking/shared';
import type { PreparedLog } from 'tracker/log-core';
import type { AddressInfo } from 'node:net';
import {
  applyCors,
  authorized,
  createApp,
  handlePublicPrepare,
  MAX_PUBLIC_TRANSCRIPT,
  handleCommit,
  handleDigest,
  handleDiscover,
  handlePrepare,
  handleToday,
  type ServerDeps,
} from './server.js';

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

const day = (text: string, rows: MealRow[] = [row()]) => ({
  date: '2026-06-17',
  rows,
  totals: { kcal: 105, protein_g: 1.3, carbs_g: 27, fat_g: 0.4, fiber_g: 3.1, itemCount: rows.length, missingNutrition: 0 },
  text,
  targets: { kcal: 2400, protein_g: 100, carbs_g: 320, fat_g: 80, fiber_g: 34 },
});

const fakeDeps = (over: Partial<ServerDeps> = {}): ServerDeps => ({
  prepare: async () => prepared(),
  publicPrepare: async () => prepared(),
  commit: async (rows) => ({ rowsAppended: rows.length, spreadsheetId: 'sheet123', tab: 'Log' }),
  today: async () => day('lunch: 105 kcal'),
  digest: async (weekStamp) => ({
    digest: {
      weekStamp,
      days: [],
      daysLogged: 0,
      weekTotals: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0, itemCount: 0, missingNutrition: 0 },
      averages: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0 },
      kcalByMeal: { breakfast: 0, lunch: 0, dinner: 0, snack: 0 },
    },
    markdown: `# Weekly digest — ${weekStamp}`,
  }),
  discover: async () => ({ kept: [], dropped: [], urlsVisited: 0, extracted: 0, usedWeb: false }),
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

test('handleToday reads today\'s summary and honors test', async () => {
  let sawTest: boolean | undefined;
  const res = await handleToday(
    { test: 'true' },
    fakeDeps({
      today: async (test) => {
        sawTest = test;
        return day('lunch: 105 kcal');
      },
    }),
  );
  assert.equal(res.status, 200);
  assert.equal(sawTest, true);
  const body = res.body as ReturnType<typeof day>;
  assert.match(body.text, /105 kcal/);
  assert.equal(body.date, '2026-06-17');
  assert.equal(body.totals.kcal, 105);
  assert.equal(body.targets.kcal, 2400);
});

test('handleToday defaults to the live sheet when test is omitted', async () => {
  let sawTest: boolean | undefined;
  await handleToday({}, fakeDeps({ today: async (test) => ((sawTest = test), day('', [])) }));
  assert.equal(sawTest, false);
});

test('handleDigest defaults to the current ISO week and rejects a malformed one', async () => {
  let sawWeek: string | undefined;
  const res = await handleDigest(
    {},
    fakeDeps({
      digest: async (weekStamp, test) => (
        (sawWeek = weekStamp), { digest: { weekStamp } as never, markdown: `# ${weekStamp}` }
      ),
    }),
  );
  assert.equal(res.status, 200);
  assert.match(sawWeek!, /^\d{4}-W\d{2}$/);

  const bad = await handleDigest({ week: 'not-a-week' }, fakeDeps());
  assert.equal(bad.status, 400);
});

test('handleDigest passes an explicit week through and honors test', async () => {
  let sawWeek: string | undefined;
  let sawTest: boolean | undefined;
  const res = await handleDigest(
    { week: '2026-W24', test: 'true' },
    fakeDeps({
      digest: async (weekStamp, test) => {
        sawWeek = weekStamp;
        sawTest = test;
        return { digest: { weekStamp } as never, markdown: `# ${weekStamp}` };
      },
    }),
  );
  assert.equal(res.status, 200);
  assert.equal(sawWeek, '2026-W24');
  assert.equal(sawTest, true);
});

test('handleDiscover rejects a missing/empty ingredients list', async () => {
  for (const body of [undefined, {}, { ingredients: [] }, { ingredients: 'salmon' }]) {
    const res = await handleDiscover(body, fakeDeps());
    assert.equal(res.status, 400);
  }
});

test('handleDiscover passes the input through and returns the ranking result', async () => {
  let sawInput: unknown;
  const res = await handleDiscover(
    { ingredients: ['salmon', 'lemon'], web: true },
    fakeDeps({
      discover: async (input) => {
        sawInput = input;
        return { kept: [], dropped: [], urlsVisited: 3, extracted: 2, usedWeb: true };
      },
    }),
  );
  assert.equal(res.status, 200);
  assert.deepEqual(sawInput, { ingredients: ['salmon', 'lemon'], web: true });
  assert.equal((res.body as { usedWeb: boolean }).usedWeb, true);
});

function fakeResponse(): ServerResponse & { headers: Record<string, string> } {
  const headers: Record<string, string> = {};
  return {
    headers,
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
  } as unknown as ServerResponse & { headers: Record<string, string> };
}

test('applyCors reflects an allowed origin and rejects an unknown one', () => {
  const allowed = fakeResponse();
  applyCors({ headers: { origin: 'https://thedigitalwell.com' } } as IncomingMessage, allowed);
  assert.equal(allowed.headers['access-control-allow-origin'], 'https://thedigitalwell.com');
  assert.equal(allowed.headers['vary'], 'Origin');

  const unknown = fakeResponse();
  applyCors({ headers: { origin: 'https://evil.example' } } as IncomingMessage, unknown);
  assert.equal(unknown.headers['access-control-allow-origin'], undefined);
});

test('handlePublicPrepare rejects blank and over-long transcripts', async () => {
  assert.equal((await handlePublicPrepare({ transcript: ' ' }, fakeDeps())).status, 400);
  const long = 'a'.repeat(MAX_PUBLIC_TRANSCRIPT + 1);
  assert.equal((await handlePublicPrepare({ transcript: long }, fakeDeps())).status, 400);
});

test('handlePublicPrepare returns rows and misses from the public parse only', async () => {
  let personal = 0;
  const deps = fakeDeps({ prepare: async () => (personal++, prepared()) });
  const result = await handlePublicPrepare({ transcript: 'a banana' }, deps);
  assert.equal(result.status, 200);
  assert.deepEqual(Object.keys(result.body as object), ['rows', 'misses']);
  assert.equal(personal, 0);
});

/** Start the real server on a free port and call `fn` with its base URL. */
async function withServer(
  publicToken: string | undefined,
  fn: (base: string) => Promise<void>,
  deps: ServerDeps = fakeDeps(),
) {
  const server = createApp('personal-token', deps, publicToken);
  await new Promise<void>((done) => server.listen(0, done));
  try {
    await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    server.close();
  }
}

const post = (url: string, token: string) =>
  fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ transcript: 'a banana' }),
  });

test('the public token opens only /public/prepare, and the personal token never opens it', async () => {
  await withServer('public-token', async (base) => {
    assert.equal((await post(`${base}/public/prepare`, 'public-token')).status, 200);
    assert.equal((await post(`${base}/public/prepare`, 'personal-token')).status, 401);
    assert.equal((await post(`${base}/prepare`, 'public-token')).status, 401);
    assert.equal((await post(`${base}/commit`, 'public-token')).status, 401);
    assert.equal((await post(`${base}/prepare`, 'personal-token')).status, 200);
  });
});

test('without PUBLIC_PARSE_TOKEN the public route does not exist', async () => {
  await withServer(undefined, async (base) => {
    assert.equal((await post(`${base}/public/prepare`, 'personal-token')).status, 404);
  });
});

test('a public upstream failure returns a generic message, never the error text', async () => {
  const deps = fakeDeps({ publicPrepare: async () => { throw new Error('Anthropic 401: invalid x-api-key sk-ant-123'); } });
  const quiet = console.error;
  console.error = () => {};
  try {
    await withServer('public-token', async (base) => {
      const res = await post(`${base}/public/prepare`, 'public-token');
      assert.equal(res.status, 502);
      const text = await res.text();
      assert.ok(!/Anthropic|sk-ant/.test(text), text);
    }, deps);
  } finally {
    console.error = quiet;
  }
});
