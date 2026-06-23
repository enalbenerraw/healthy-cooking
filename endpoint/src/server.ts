// HTTP endpoint for logging a meal by voice from an iPhone (or anywhere).
//
// It is a thin network skin over the tracker's callable cores: POST a dictated
// transcript to /prepare → it parses + looks up nutrition and returns the rows
// (no write); review them on the phone, then POST them to /commit → it writes
// to the Google Sheet. The prepare/commit split is what lets the phone own the
// "review before write" step the CLI does with [y/n/edit].
//
// Designed to run on Google Cloud Run: it reads secrets from the environment
// (Secret Manager → env), and the Sheets write uses the runtime service
// account's own identity via ADC (no key file) — the tracker's sheets.ts
// already supports that path. See docs/voice-endpoint.md.

import { timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import type { MealRow } from '@healthy-cooking/shared';
import { prepareLog, type PreparedLog } from 'tracker/log-core';
import { appendRows } from 'tracker/sheets';

/** Reject bodies larger than this (defends the parse + Sheets write). */
const MAX_BODY_BYTES = 256 * 1024;

/** Injectable backends so the handlers are unit-testable without network. */
export interface ServerDeps {
  prepare: (transcript: string) => Promise<PreparedLog>;
  commit: (
    rows: MealRow[],
    test: boolean,
  ) => Promise<{ rowsAppended: number; spreadsheetId: string; tab: string }>;
}

const defaultDeps: ServerDeps = {
  // Real defaults: prepareLog offers the parser the recipe library (shipped in
  // the image at content/recipes/), so a spoken recipe name ("my lentil bowl")
  // logs as one composite row from the recipe's computed nutrition, and an
  // unvalidated slug falls back to a plain FDC lookup. Same path as the CLI.
  prepare: (transcript) => prepareLog({ kind: 'text', transcript }),
  commit: (rows, test) => appendRows(rows, { test }),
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

async function route(req: IncomingMessage, res: ServerResponse, deps: ServerDeps, token: string): Promise<void> {
  const method = req.method ?? 'GET';
  const url = (req.url ?? '/').split('?')[0];

  // Health check (Cloud Run startup/liveness) — unauthenticated.
  if (method === 'GET' && (url === '/' || url === '/health')) {
    return send(res, 200, { ok: true, service: 'voice-log' });
  }

  if (!authorized(req, token)) {
    return send(res, 401, { error: 'Unauthorized' });
  }

  let body: unknown;
  try {
    body = await readJson(req);
  } catch (err) {
    return send(res, 400, { error: err instanceof Error ? err.message : 'Invalid request body' });
  }

  try {
    if (method === 'POST' && url === '/prepare') {
      return send(res, ...resultArgs(await handlePrepare(body, deps)));
    }
    if (method === 'POST' && url === '/commit') {
      return send(res, ...resultArgs(await handleCommit(body, deps)));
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

/** Build the HTTP server. `token` and `deps` are injectable for tests. */
export function createApp(token: string, deps: ServerDeps = defaultDeps) {
  return createServer((req, res) => {
    route(req, res, deps, token).catch((err: unknown) => {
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
  createApp(requireToken()).listen(port, () => {
    console.log(`voice-log endpoint listening on :${port}`);
  });
}
