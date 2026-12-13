// The App Store app's front door (docs/app-gate.md). A request reaches Cloud
// Run's /public/prepare only from an attested copy of the app on a device
// under its daily cap, while the whole app is under its daily total.
import { APPLE_APP_ATTESTATION_ROOT_CA, APPLE_ROOT_CA_G3 } from './apple-root';
import { AttestError, type AttestedKey, verifyAssertion, verifyAttestation } from './appattest';
import { canonicalKeyId, concat, fromBase64 } from './bytes';
import { checkChallenge, issueChallenge } from './challenge';
import { checkExchanged, exchangeReceipt, verifyReceipt } from './receipt';

export { DeviceGate, GlobalGate } from './limits';

const DAY_MS = 86_400_000;
const MAX_PARSE_BODY = 2 * 1024;
const MAX_ATTEST_BODY = 16 * 1024;
const MAX_TRANSCRIPT = 500;
const UPSTREAM_TIMEOUT_MS = 30_000;

const json = (status: number, body: unknown, headers: HeadersInit = {}) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });

const utcDay = (now: number) => new Date(now).toISOString().slice(0, 10);

/**
 * Read a body of at most `max` bytes. Streams and stops past `max`, so a
 * chunked upload with no Content-Length can't make the Worker buffer it all.
 */
async function readBody(request: Request, max: number): Promise<Uint8Array | null> {
  if (Number(request.headers.get('Content-Length') ?? 0) > max) return null;
  if (!request.body) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return concat(...chunks);
}

function parseJson(bytes: Uint8Array): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function attest(request: Request, env: Env, now: number): Promise<Response> {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  if (!(await env.ATTEST_LIMITER.limit({ key: ip })).success) return json(429, { error: 'Too many attempts' });

  const bytes = await readBody(request, MAX_ATTEST_BODY);
  const body = bytes && parseJson(bytes);
  if (!body) return json(400, { error: 'Bad request' });
  const key = canonicalKeyId(typeof body.keyId === 'string' ? body.keyId : null);
  const attestation = typeof body.attestation === 'string' ? fromBase64(body.attestation) : null;
  const challenge = typeof body.challenge === 'string' ? body.challenge : '';
  if (!key || !attestation) return json(400, { error: 'Bad request' });
  if (!(await checkChallenge(env.CHALLENGE_SECRET, challenge, now))) return json(401, { error: 'Challenge expired' });

  let attested: AttestedKey;
  try {
    attested = await verifyAttestation({
      attestation,
      keyId: key.bytes,
      challenge,
      appId: env.APP_ID,
      rootPem: APPLE_APP_ATTESTATION_ROOT_CA,
      allowDevelopment: env.ALLOW_DEVELOPMENT === 'true',
      now: new Date(now),
    });
  } catch (err) {
    if (err instanceof AttestError) return json(401, { error: 'Attestation rejected' });
    throw err;
  }

  const device = env.DEVICE.getByName(key.id);
  if (await device.isRegistered()) return json(409, { error: 'Key already registered' });
  const risk = await assessRisk(attested, env, now);
  if (risk.metric !== null && risk.metric > Number(env.RISK_METRIC_MAX)) {
    console.warn(`attest refused: risk metric ${risk.metric}`);
    return json(403, { error: 'This device has set up the app too many times recently' });
  }
  // Counted per key: concurrent copies of one attestation take one place.
  if (!(await env.GLOBAL.getByName('global').reserveAttest(key.id, utcDay(now), Number(env.ATTESTS_PER_DAY)))) {
    return json(503, { error: 'New installs are paused for today' });
  }
  if (!(await device.register(attested.publicKey, risk.receipt, risk.metric, now))) {
    return json(409, { error: 'Key already registered' });
  }
  return new Response(null, { status: 204 });
}

/**
 * Apple's fraud risk metric for this install. Fails open (metric null, the
 * attestation's own receipt kept) when it can't be had: no DeviceCheck key
 * configured, Apple unreachable or refusing, or a receipt that doesn't check
 * out. A client can't cause any of those, and real users shouldn't be blocked
 * by them; the daily install cap and per-IP limit still apply.
 */
async function assessRisk(attested: AttestedKey, env: Env, now: number): Promise<{ metric: number | null; receipt: Uint8Array }> {
  const unassessed = (why: string) => {
    console.warn(`risk metric unavailable: ${why}`);
    return { metric: null, receipt: attested.receipt };
  };
  if (!env.APPLE_DEVICECHECK_KEY || !env.APPLE_DEVICECHECK_KEY_ID) return unassessed('no DeviceCheck key configured');
  const exchange = await exchangeReceipt(attested.receipt, {
    keyPem: env.APPLE_DEVICECHECK_KEY,
    keyId: env.APPLE_DEVICECHECK_KEY_ID,
    teamId: env.APP_ID.split('.')[0]!,
    development: attested.development,
  }, new Date(now));
  if (!exchange.ok) return unassessed(`Apple returned ${exchange.status}: ${exchange.reason}`);
  try {
    const receipt = await verifyReceipt(exchange.receipt, { rootPem: APPLE_ROOT_CA_G3, appId: env.APP_ID, now: new Date(now) });
    checkExchanged(receipt, attested.credential, new Date(now));
    return { metric: receipt.riskMetric!, receipt: exchange.receipt };
  } catch (err) {
    return unassessed(err instanceof Error ? err.message : String(err));
  }
}

async function parse(request: Request, env: Env, now: number): Promise<Response> {
  // Validate everything that costs nothing before any slot is taken.
  const key = canonicalKeyId(request.headers.get('X-Key-Id'));
  const assertion = fromBase64(request.headers.get('X-Assertion') ?? '');
  const body = await readBody(request, MAX_PARSE_BODY);
  const transcript = body && parseJson(body)?.transcript;
  if (!key || !assertion?.length || !body) return json(400, { error: 'Bad request' });
  if (typeof transcript !== 'string' || !transcript.trim() || transcript.length > MAX_TRANSCRIPT) {
    return json(400, { error: `Say the meal in ${MAX_TRANSCRIPT} characters or fewer` });
  }

  // Per-address limit before any Durable Object is touched, so random key ids
  // can't spin up storage or drain the daily request quota.
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  if (!(await env.PARSE_LIMITER.limit({ key: ip })).success) return json(429, { error: 'Too many requests' });

  const device = env.DEVICE.getByName(key.id);
  const publicKey = await device.publicKey();
  if (!publicKey) return json(401, { error: 'Unknown key' });
  let counter: number;
  try {
    counter = await verifyAssertion({ assertion, body, publicKey, appId: env.APP_ID });
  } catch (err) {
    if (err instanceof AttestError) return json(401, { error: 'Assertion rejected' });
    throw err;
  }

  const slot = await device.reserve(counter, now, DAY_MS, Number(env.PARSES_PER_KEY));
  if (!slot.ok && slot.reason === 'replay') return json(401, { error: 'Assertion rejected' });
  if (!slot.ok) {
    const wait = Math.max(1, Math.ceil((slot.retryAt - now) / 1000));
    return json(429, { error: 'Daily meal limit reached', retryAt: slot.retryAt }, { 'Retry-After': String(wait) });
  }
  if (!(await env.GLOBAL.getByName('global').reserveParse(utcDay(now), Number(env.PARSES_PER_DAY)))) {
    await device.release(slot.slot);
    return json(503, { error: 'Meal parsing is at capacity for today' });
  }

  let upstream: Response;
  try {
    upstream = await fetch(new URL('/public/prepare', env.UPSTREAM_URL), {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.PUBLIC_PARSE_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript }),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    return json(502, { error: "Couldn't parse that meal" });
  }
  if (!upstream.ok) return json(502, { error: "Couldn't parse that meal" });
  let result: { rows?: unknown; misses?: unknown };
  try {
    result = await upstream.json();
  } catch {
    return json(502, { error: "Couldn't parse that meal" });
  }
  return json(200, { rows: result.rows, misses: result.misses }, { 'X-Parses-Left': String(slot.left) });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    const now = Date.now();
    if (request.method === 'GET' && pathname === '/v1/challenge') {
      return json(200, { challenge: await issueChallenge(env.CHALLENGE_SECRET, now) });
    }
    if (request.method === 'POST' && pathname === '/v1/attest') return attest(request, env, now);
    if (request.method === 'POST' && pathname === '/v1/parse') return parse(request, env, now);
    return json(404, { error: 'Not found' });
  },
} satisfies ExportedHandler<Env>;

