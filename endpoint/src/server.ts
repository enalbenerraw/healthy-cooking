// HTTP API behind thedigitalwell.com's /app pages (and the original iPhone
// voice-log Shortcut). A thin network skin over the tracker/planner/discovery
// callable cores — no logging, summarizing, or discovery logic lives here.
//
// Logging is two-step: POST a dictated transcript to /prepare → it parses +
// looks up nutrition and returns the rows (no write); review them on the
// client, then POST them to /commit → it writes to the Google Sheet. The
// prepare/commit split is what lets the client own the "review before write"
// step the CLI does with [y/n/edit]. Discovery is the same shape: POST
// /discover runs the ranking pipeline and returns candidates (no write).
// /today and /digest are plain read-only summaries.
//
// Designed to run on Google Cloud Run: it reads secrets from the environment
// (Secret Manager → env), and the Sheets write/read uses the runtime service
// account's own identity via ADC (no key file) — the tracker's sheets.ts
// already supports that path. See docs/voice-endpoint.md.

import { timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import type { DailyTargets, MealRow } from '@healthy-cooking/shared';
import { runDiscover, type DiscoverInput, type DiscoverResult } from 'discovery/discover-core';
import { isoWeekStamp } from 'tracker/backup';
import { prepareLog, summarizeDay, type DaySummary, type PreparedLog } from 'tracker/log-core';
import { listRecipes, loadRecipe } from 'tracker/recipe';
import { appendRows, readRows } from 'tracker/sheets';
import { formatDigestMarkdown, weeklyDigest, type WeeklyDigest } from 'tracker/digest';
import { computeTargets } from 'planner/targets';
import { profile } from 'planner/targets.config';

/** Origins allowed to call this API from a browser (the site's /app pages).
 * The iOS Shortcut and curl aren't browsers, so they're unaffected by CORS. */
const ALLOWED_ORIGINS = new Set([
  'https://thedigitalwell.com',
  'http://localhost:4321', // pnpm dev
]);

/** Reject bodies larger than this (defends the parse + Sheets write). */
const MAX_BODY_BYTES = 256 * 1024;

/** Longest transcript the public route parses. A spoken meal runs 50 to 300
 * characters; the cap bounds what one App Store request can cost. */
export const MAX_PUBLIC_TRANSCRIPT = 500;

/** Injectable backends so the handlers are unit-testable without network. */
export interface ServerDeps {
  prepare: (transcript: string) => Promise<PreparedLog>;
  /** The App Store app's parse: published recipes only, never a Sheet. */
  publicPrepare: (transcript: string) => Promise<PreparedLog>;
  commit: (
    rows: MealRow[],
    test: boolean,
  ) => Promise<{ rowsAppended: number; spreadsheetId: string; tab: string }>;
  today: (test: boolean) => Promise<DaySummary & { targets: DailyTargets }>;
  digest: (weekStamp: string, test: boolean) => Promise<{ digest: WeeklyDigest; markdown: string }>;
  discover: (input: DiscoverInput) => Promise<DiscoverResult>;
}

const defaultDeps: ServerDeps = {
  // Real defaults: prepareLog offers the parser the recipe library (shipped in
  // the image at content/recipes/), so a spoken recipe name ("my lentil bowl")
  // logs as one composite row from the recipe's computed nutrition, and an
  // unvalidated slug falls back to a plain FDC lookup. Same path as the CLI.
  prepare: (transcript) => prepareLog({ kind: 'text', transcript }),
  // Public users see only recipes published on the site. The load guard keeps
  // a slug the parser was never offered from reaching an unpublished draft.
  publicPrepare: async (transcript) => {
    const published = (await listRecipes()).filter((r) => r.published);
    const slugs = new Set(published.map((r) => r.slug));
    return prepareLog(
      { kind: 'text', transcript },
      {
        listRecipes: async () => published,
        loadRecipe: async (slug) => {
          if (!slugs.has(slug)) throw new Error(`Recipe ${slug} is not published.`);
          return loadRecipe(slug);
        },
      },
    );
  },
  commit: (rows, test) => appendRows(rows, { test }),
  // Targets ride along so phone clients (the iOS widget) compare against the
  // same profile the digest uses instead of duplicating targets.config.ts.
  today: async (test) => ({ ...(await summarizeDay({ test })), targets: computeTargets(profile).targets }),
  digest: async (weekStamp, test) => {
    const rows = await readRows({ test });
    const targets = computeTargets(profile).targets;
    const digest = weeklyDigest(rows, weekStamp, targets);
    return { digest, markdown: formatDigestMarkdown(digest) };
  },
  // discover runs the same favorites/web-search + extraction pipeline the CLI
  // and MCP tool use; progress lines are dropped (the client waits for the
  // final ranked result, same as the dev-only /discover form does today).
  discover: (input) => runDiscover(input),
};

export interface HandlerResult {
  status: number;
  body: unknown;
}

/** A one-line, phone-friendly summary of what would be logged. */
function summarize(p: PreparedLog): string {
  const kcal = Math.round(p.rows.reduce((s, r) => s + (r.kcal ?? 0), 0));
  const protein = Math.round(p.rows.reduce((s, r) => s + (r.protein_g ?? 0), 0));
  const items = p.parsed.items.map((i) => `${i.qty} ${i.unit} ${i.name}`).join(', ');
  const miss = p.misses.length
    ? ` · ⚠️ ${p.misses.length} with no FDC match: ${p.misses.join(', ')}`
    : '';
  return `${p.parsed.meal_type} — ${items} · ${kcal} kcal, ${protein}g protein${miss}`;
}

/** A row is loggable only if it carries the fields the Sheet expects. Guards
 * against a malformed /commit body writing junk (never fabricate a log). */
function isMealRow(value: unknown): value is MealRow {
  const r = value as Partial<MealRow> | null;
  return (
    !!r &&
    typeof r.timestamp === 'string' &&
    typeof r.meal_type === 'string' &&
    typeof r.item === 'string'
  );
}

/** POST /prepare — parse a transcript + look up nutrition. Does not write. */
export async function handlePrepare(body: unknown, deps: ServerDeps): Promise<HandlerResult> {
  const transcript = (body as { transcript?: unknown })?.transcript;
  if (typeof transcript !== 'string' || transcript.trim() === '') {
    return { status: 400, body: { error: 'Body must be JSON { "transcript": "<non-empty string>" }' } };
  }
  const prepared = await deps.prepare(transcript);
  return {
    status: 200,
    body: { rows: prepared.rows, misses: prepared.misses, summary: summarize(prepared) },
  };
}

/** POST /public/prepare: the App Store app's parse, reached only through the
 * Cloudflare Worker that checks App Attest and the per-device daily cap. */
export async function handlePublicPrepare(body: unknown, deps: ServerDeps): Promise<HandlerResult> {
  const transcript = (body as { transcript?: unknown })?.transcript;
  if (typeof transcript !== 'string' || transcript.trim() === '') {
    return { status: 400, body: { error: 'Body must be JSON { "transcript": "<non-empty string>" }' } };
  }
  if (transcript.length > MAX_PUBLIC_TRANSCRIPT) {
    return { status: 400, body: { error: `Transcript is over ${MAX_PUBLIC_TRANSCRIPT} characters.` } };
  }
  const prepared = await deps.publicPrepare(transcript);
  return { status: 200, body: { rows: prepared.rows, misses: prepared.misses } };
}

/** POST /commit — append previously-prepared rows to the Sheet. */
export async function handleCommit(body: unknown, deps: ServerDeps): Promise<HandlerResult> {
  const b = (body ?? {}) as { rows?: unknown; test?: unknown };
  if (!Array.isArray(b.rows) || b.rows.length === 0) {
    return { status: 400, body: { error: 'Body must be JSON { "rows": [...], "test"?: boolean }' } };
  }
  if (!b.rows.every(isMealRow)) {
    return { status: 400, body: { error: 'Every row must include timestamp, meal_type, and item.' } };
  }
  const test = b.test === true;
  const result = await deps.commit(b.rows, test);
  return {
    status: 200,
    body: {
      ok: true,
      rowsAppended: result.rowsAppended,
      sheet: result.spreadsheetId,
      tab: result.tab,
      target: test ? 'TEST' : 'LIVE',
    },
  };
}

/** GET /today — read back today's local-day totals. Never writes. */
export async function handleToday(
  query: { test?: string },
  deps: ServerDeps,
): Promise<HandlerResult> {
  return { status: 200, body: await deps.today(query.test === 'true') };
}

/** GET /digest — a read-only weekly digest (defaults to the current ISO week). */
export async function handleDigest(
  query: { week?: string; test?: string },
  deps: ServerDeps,
): Promise<HandlerResult> {
  const weekStamp = query.week ?? isoWeekStamp(new Date());
  if (!/^\d{4}-W\d{2}$/.test(weekStamp)) {
    return { status: 400, body: { error: 'week must be YYYY-Www, e.g. 2026-W24.' } };
  }
  const { digest, markdown } = await deps.digest(weekStamp, query.test === 'true');
  return { status: 200, body: { digest, markdown } };
}

/** POST /discover — rank recipe candidates from favorite sites (and optionally
 * a targeted web search) by ingredient coverage. Never writes to the inbox. */
export async function handleDiscover(body: unknown, deps: ServerDeps): Promise<HandlerResult> {
  const b = (body ?? {}) as Partial<DiscoverInput>;
  if (!Array.isArray(b.ingredients) || b.ingredients.length === 0) {
    return {
      status: 400,
      body: {
        error:
          'Body must be JSON { "ingredients": ["...", ...], "site"?, "web"?, "limit"?, ' +
          '"dishType"?, "proteins"?, "minScore"? }',
      },
    };
  }
  const result = await deps.discover(b as DiscoverInput);
  return { status: 200, body: result };
}

/** Constant-time Bearer-token check. A wrong length is rejected without a
 * timing-revealing compare. */
export function authorized(req: IncomingMessage, token: string): boolean {
  const header = req.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
  const provided = Buffer.from(header.slice('Bearer '.length));
  const expected = Buffer.from(token);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(payload);
}

/** Read and JSON-parse the request body, enforcing the size cap. */
function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve(undefined);
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

async function route(
  req: IncomingMessage,
  res: ServerResponse,
  deps: ServerDeps,
  token: string,
  publicToken: string | undefined,
): Promise<void> {
  const method = req.method ?? 'GET';
  const [urlPath, rawQuery = ''] = (req.url ?? '/').split('?');
  const url = urlPath;
  const query = Object.fromEntries(new URLSearchParams(rawQuery));

  // Health check (Cloud Run startup/liveness) — unauthenticated.
  if (method === 'GET' && (url === '/' || url === '/health')) {
    return send(res, 200, { ok: true, service: 'healthy-cooking-api' });
  }

  // The public route has its own token, held only by the Cloudflare Worker.
  // Neither token opens the other's routes. Without PUBLIC_PARSE_TOKEN the
  // route doesn't exist.
  if (url === '/public/prepare' && publicToken) {
    if (method !== 'POST') return send(res, 405, { error: 'Use POST' });
    if (!authorized(req, publicToken)) return send(res, 401, { error: 'Unauthorized' });
    let publicBody: unknown;
    try {
      publicBody = await readJson(req);
    } catch (err) {
      return send(res, 400, { error: err instanceof Error ? err.message : 'Invalid request body' });
    }
    try {
      return send(res, ...resultArgs(await handlePublicPrepare(publicBody, deps)));
    } catch (err) {
      // Public callers get no upstream detail (it can name providers or keys);
      // the full error goes to the Cloud Run log.
      console.error('public/prepare failed:', err);
      return send(res, 502, { error: "Couldn't parse that meal" });
    }
  }

  if (!authorized(req, token)) {
    return send(res, 401, { error: 'Unauthorized' });
  }

  let body: unknown;
  if (method === 'POST') {
    try {
      body = await readJson(req);
    } catch (err) {
      return send(res, 400, { error: err instanceof Error ? err.message : 'Invalid request body' });
    }
  }

  try {
    if (method === 'POST' && url === '/prepare') {
      return send(res, ...resultArgs(await handlePrepare(body, deps)));
    }
    if (method === 'POST' && url === '/commit') {
      return send(res, ...resultArgs(await handleCommit(body, deps)));
    }
    if (method === 'GET' && url === '/today') {
      return send(res, ...resultArgs(await handleToday(query, deps)));
    }
    if (method === 'GET' && url === '/digest') {
      return send(res, ...resultArgs(await handleDigest(query, deps)));
    }
    if (method === 'POST' && url === '/discover') {
      return send(res, ...resultArgs(await handleDiscover(body, deps)));
    }
    return send(res, 404, { error: `No route for ${method} ${url}` });
  } catch (err) {
    // Upstream failure (Anthropic, FDC, or Sheets). Surface the message.
    return send(res, 502, { error: err instanceof Error ? err.message : 'Upstream error' });
  }
}

function resultArgs(r: HandlerResult): [number, unknown] {
  return [r.status, r.body];
}

/** Reflect an allowed browser Origin so the site's /app pages can call this API
 * cross-origin; other callers (the iOS Shortcut, curl) ignore CORS entirely. */
export function applyCors(req: IncomingMessage, res: ServerResponse): void {
  const origin = req.headers.origin;
  if (typeof origin === 'string' && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.setHeader('Access-Control-Max-Age', '86400');
}

/** Build the HTTP server. `token` and `deps` are injectable for tests. */
export function createApp(token: string, deps: ServerDeps = defaultDeps, publicToken?: string) {
  return createServer((req, res) => {
    applyCors(req, res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    route(req, res, deps, token, publicToken).catch((err: unknown) => {
      send(res, 500, { error: err instanceof Error ? err.message : 'Internal error' });
    });
  });
}

function requireToken(): string {
  const token = process.env.LOG_ENDPOINT_TOKEN;
  if (!token) {
    throw new Error(
      'LOG_ENDPOINT_TOKEN is not set. Generate one (e.g. `openssl rand -hex 32`), put it ' +
        'in .env locally or Secret Manager on Cloud Run, and use the same value in the iOS Shortcut.',
    );
  }
  return token;
}

// Start only when run directly (not when imported by tests).
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 8080);
  createApp(requireToken(), defaultDeps, process.env.PUBLIC_PARSE_TOKEN || undefined).listen(port, () => {
    console.log(`voice-log endpoint listening on :${port}`);
  });
}
