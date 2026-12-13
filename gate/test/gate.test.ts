import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
import { hex, utf8 } from '../src/bytes';
import { issueChallenge } from '../src/challenge';
import { assertion, b64, newDevice, type Device } from './fake-apple';

const call = (path: string, init?: RequestInit) => worker.fetch(new Request(`https://api.test${path}`, init), env);

let upstreamCalls: Request[] = [];
beforeEach(() => {
  upstreamCalls = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    upstreamCalls.push(new Request(input, init));
    return Response.json({ rows: [{ item: 'banana', kcal: 105 }], misses: [] });
  });
});
afterEach(() => vi.restoreAllMocks());

/** A device already through attestation (registered directly in its Durable Object). */
async function registered(): Promise<Device> {
  const device = await newDevice();
  expect(await env.DEVICE.getByName(hex(device.keyId)).register(device.point, new Uint8Array([1]), null, Date.now())).toBe(true);
  return device;
}

let counter = 0;
async function parseAs(device: Device, transcript = 'a banana', opts: { counter?: number; keyId?: string } = {}) {
  const body = utf8(JSON.stringify({ transcript }));
  const n = opts.counter ?? ++counter;
  return call('/v1/parse', {
    method: 'POST',
    headers: { 'X-Key-Id': opts.keyId ?? b64(device.keyId), 'X-Assertion': b64(await assertion(device, body, n)) },
    body,
  });
}

describe('/v1/parse', () => {
  it('forwards a verified request with the public token and reports parses left', async () => {
    const res = await parseAs(await registered());
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Parses-Left')).toBe('5');
    expect(await res.json()).toEqual({ rows: [{ item: 'banana', kcal: 105 }], misses: [] });
    expect(upstreamCalls).toHaveLength(1);
    expect(upstreamCalls[0]!.url).toBe('https://upstream.test/public/prepare');
    expect(upstreamCalls[0]!.headers.get('Authorization')).toBe('Bearer test-public-token');
    expect(await upstreamCalls[0]!.json()).toEqual({ transcript: 'a banana' });
  });

  it('allows 6 parses per device in 24 hours, then 429 with Retry-After', async () => {
    const device = await registered();
    for (let i = 0; i < 6; i++) expect((await parseAs(device)).status).toBe(200);
    const seventh = await parseAs(device);
    expect(seventh.status).toBe(429);
    expect(Number(seventh.headers.get('Retry-After'))).toBeGreaterThan(86_000);
    expect(upstreamCalls).toHaveLength(6);
  });

  it('rejects a replayed assertion (counter not rising)', async () => {
    const device = await registered();
    expect((await parseAs(device, 'a banana', { counter: 50 })).status).toBe(200);
    expect((await parseAs(device, 'a banana', { counter: 50 })).status).toBe(401);
    expect((await parseAs(device, 'a banana', { counter: 49 })).status).toBe(401);
  });

  it('lets only one of two concurrent requests with the same counter through', async () => {
    const device = await registered();
    const [a, b] = await Promise.all([parseAs(device, 'x', { counter: 900 }), parseAs(device, 'x', { counter: 900 })]);
    expect([a.status, b.status].sort()).toEqual([200, 401]);
  });

  it('counts a URL-safe spelling of the key id as the same device', async () => {
    const device = await registered();
    const urlSafe = b64(device.keyId).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    for (let i = 0; i < 3; i++) expect((await parseAs(device)).status).toBe(200);
    for (let i = 0; i < 3; i++) expect((await parseAs(device, 'x', { keyId: urlSafe })).status).toBe(200);
    expect((await parseAs(device, 'x', { keyId: urlSafe })).status).toBe(429);
  });

  it('rejects an unknown key, a bad key id, and a tampered body without spending a slot', async () => {
    const stranger = await newDevice();
    expect((await parseAs(stranger)).status).toBe(401);
    expect((await parseAs(stranger, 'x', { keyId: 'short' })).status).toBe(400);
    const device = await registered();
    const signed = await assertion(device, utf8('{"transcript":"a banana"}'), ++counter);
    const res = await call('/v1/parse', {
      method: 'POST',
      headers: { 'X-Key-Id': b64(device.keyId), 'X-Assertion': b64(signed) },
      body: '{"transcript":"a whole cake"}',
    });
    expect(res.status).toBe(401);
    expect(upstreamCalls).toHaveLength(0);
  });

  it('rejects blank, over-long, and oversized transcripts before any slot', async () => {
    const device = await registered();
    expect((await parseAs(device, ' ')).status).toBe(400);
    expect((await parseAs(device, 'a'.repeat(501))).status).toBe(400);
    const big = await call('/v1/parse', { method: 'POST', headers: { 'X-Key-Id': b64(device.keyId), 'X-Assertion': 'AA' }, body: 'x'.repeat(3000) });
    expect(big.status).toBe(400);
    expect((await parseAs(device)).headers.get('X-Parses-Left')).toBe('5');
  });

  it('rejects a chunked body over the limit without buffering it', async () => {
    const device = await registered();
    const stream = new ReadableStream({
      pull(c) {
        c.enqueue(new Uint8Array(1024).fill(0x61));
      },
    });
    const res = await call('/v1/parse', {
      method: 'POST',
      headers: { 'X-Key-Id': b64(device.keyId), 'X-Assertion': 'AA' },
      body: stream,
      // @ts-expect-error duplex is required for a streamed request body
      duplex: 'half',
    });
    expect(res.status).toBe(400);
  });

  it('rate limits parse requests per address before touching storage', async () => {
    const stranger = await newDevice();
    const statuses: number[] = [];
    for (let i = 0; i < 35; i++) {
      const body = utf8('{"transcript":"x"}');
      const res = await call('/v1/parse', {
        method: 'POST',
        headers: { 'X-Key-Id': b64(stranger.keyId), 'X-Assertion': 'AA', 'CF-Connecting-IP': '198.51.100.99' },
        body,
      });
      statuses.push(res.status);
    }
    expect(statuses).toContain(429);
  });

  it('returns a generic 502 when upstream sends non-JSON', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(new Response('<html>oops</html>', { status: 200 }));
    expect((await parseAs(await registered())).status).toBe(502);
  });

  it('hides upstream error detail and still counts the slot', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(Response.json({ error: 'Anthropic: secret detail' }, { status: 502 }));
    const device = await registered();
    const res = await parseAs(device);
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain('secret');
    expect((await parseAs(device)).headers.get('X-Parses-Left')).toBe('4');
  });

  it('stops every device at the global daily cap and gives the device its slot back', async () => {
    const day = new Date().toISOString().slice(0, 10);
    const global = env.GLOBAL.getByName('global');
    while (await global.reserveParse(day, Number(env.PARSES_PER_DAY)));
    const device = await registered();
    expect((await parseAs(device)).status).toBe(503);
    expect(upstreamCalls).toHaveLength(0);
    const recent = await env.DEVICE.getByName(hex(device.keyId)).reserve(++counter, Date.now(), 86_400_000, 6);
    expect(recent).toMatchObject({ ok: true, left: 5 });
  });
});

describe('/v1/attest', () => {
  const attestBody = async (over: Record<string, unknown> = {}) => {
    const device = await newDevice();
    return JSON.stringify({ keyId: b64(device.keyId), attestation: b64(utf8('x')), challenge: await issueChallenge(env.CHALLENGE_SECRET), ...over });
  };
  const attest = (body: string, ip = '203.0.113.1') =>
    call('/v1/attest', { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body });

  it('issues challenges', async () => {
    const res = await call('/v1/challenge');
    expect((await res.json() as { challenge: string }).challenge).toMatch(/^\d{13}\.[\w-]+\.[\w-]+$/);
  });
  it('rejects a forged challenge, a bad key id, and an invalid attestation', async () => {
    expect((await attest(await attestBody({ challenge: '1.2.3' }), '203.0.113.2')).status).toBe(401);
    expect((await attest(await attestBody({ keyId: 'abc' }), '203.0.113.3')).status).toBe(400);
    expect((await attest(await attestBody(), '203.0.113.4')).status).toBe(401);
  });
  it('rate limits attempts from one address', async () => {
    const statuses = [];
    for (let i = 0; i < 7; i++) statuses.push((await attest(await attestBody(), '198.51.100.7')).status);
    expect(statuses).toContain(429);
  });
  it('counts installs per key, so repeats of one key take one place', async () => {
    const day = new Date().toISOString().slice(0, 10);
    const global = env.GLOBAL.getByName('global');
    const limit = Number(env.ATTESTS_PER_DAY);
    for (let i = 0; i < limit * 2; i++) expect(await global.reserveAttest('same-key', day, limit)).toBe(true);
    let n = 1;
    while (await global.reserveAttest(`key-${n}`, day, limit)) n++;
    expect(n).toBe(limit);
    expect(await global.reserveAttest('same-key', day, limit)).toBe(true);
  });
});
