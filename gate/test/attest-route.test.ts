// The full install path through /v1/attest, with both pinned Apple roots
// swapped for fake ones in this test file only (no override exists in the Worker).
import { env } from 'cloudflare:test';
import { decode } from 'cbor-x';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { b64, attestation, fakeApple, newDevice } from './fake-apple';
import { fakeReceipt, fakeReceiptCA } from './fake-receipt';

const apple = await fakeApple();
const receiptCA = await fakeReceiptCA();
vi.mock('../src/apple-root', () => ({ APPLE_APP_ATTESTATION_ROOT_CA: '', APPLE_ROOT_CA_G3: '' }));
const root = await import('../src/apple-root');
Object.defineProperty(root, 'APPLE_APP_ATTESTATION_ROOT_CA', { value: apple.rootPem });
Object.defineProperty(root, 'APPLE_ROOT_CA_G3', { value: receiptCA.rootPem });
const { default: worker } = await import('../src/index');
const { issueChallenge } = await import('../src/challenge');
const { hex } = await import('../src/bytes');

const attest = (body: unknown, ip: string) =>
  worker.fetch(new Request('https://api.test/v1/attest', { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: JSON.stringify(body) }), env);

describe('/v1/attest with a genuine attestation', () => {
  it('registers the key once and refuses it the second time', async () => {
    const device = await newDevice();
    const challenge = await issueChallenge(env.CHALLENGE_SECRET);
    const body = { keyId: b64(device.keyId), attestation: b64(await attestation(apple, device, challenge)), challenge };
    expect((await attest(body, '192.0.2.10')).status).toBe(204);
    expect(await env.DEVICE.getByName(hex(device.keyId)).publicKey()).toEqual(device.point);
    expect((await attest(body, '192.0.2.11')).status).toBe(409);
  });

  it('many concurrent copies of one attestation register once and use one install place', async () => {
    const device = await newDevice();
    const challenge = await issueChallenge(env.CHALLENGE_SECRET);
    const body = { keyId: b64(device.keyId), attestation: b64(await attestation(apple, device, challenge)), challenge };
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => attest(body, `192.0.2.${100 + i}`)));
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 204)).toHaveLength(1);
    expect(statuses.every((s) => s === 204 || s === 409)).toBe(true);
    // The other 19 installs today still have room.
    const other = await newDevice();
    const c2 = await issueChallenge(env.CHALLENGE_SECRET);
    expect((await attest({ keyId: b64(other.keyId), attestation: b64(await attestation(apple, other, c2)), challenge: c2 }, '192.0.2.200')).status).toBe(204);
  });

  it('answers malformed attestation bytes with 401, not 500', async () => {
    const device = await newDevice();
    const challenge = await issueChallenge(env.CHALLENGE_SECRET);
    for (const bad of [new Uint8Array([0xf6]), new Uint8Array([0xa1, 0x63, 0x66, 0x6d, 0x74, 0x00])]) {
      expect((await attest({ keyId: b64(device.keyId), attestation: b64(bad), challenge }, '192.0.2.201')).status).toBe(401);
    }
  });
});

describe('/v1/attest with the fraud risk check', () => {
  afterEach(() => vi.restoreAllMocks());

  // A throwaway DeviceCheck key; Apple's endpoint is faked below.
  const deviceCheckKey = async () => {
    const k = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])) as CryptoKeyPair;
    const der = new Uint8Array((await crypto.subtle.exportKey('pkcs8', k.privateKey)) as ArrayBuffer);
    return `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der))}\n-----END PRIVATE KEY-----`;
  };
  const withKey = async () => ({ ...env, APPLE_DEVICECHECK_KEY: await deviceCheckKey(), APPLE_DEVICECHECK_KEY_ID: 'ABC123DEFG' });

  /** Attest a new device while Apple answers the exchange with `reply`. */
  async function install(reply: (credential: Uint8Array) => Promise<Response>, ip: string) {
    const device = await newDevice();
    const challenge = await issueChallenge(env.CHALLENGE_SECRET);
    const att = await attestation(apple, device, challenge);
    const credential = new Uint8Array(decode(att).attStmt.x5c[0]);
    const appleFetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      expect(String(input instanceof Request ? input.url : input)).toBe('https://data.appattest.apple.com/v1/attestationData');
      return reply(credential);
    });
    const body = JSON.stringify({ keyId: b64(device.keyId), attestation: b64(att), challenge });
    const res = await worker.fetch(new Request('https://api.test/v1/attest', { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body }), await withKey());
    return { res, device, appleCalls: appleFetch.mock.calls.length };
  }
  const receiptReply = (metric: string) => async (credential: Uint8Array) =>
    new Response(b64(await fakeReceipt(receiptCA, { credential, riskMetric: metric })), { status: 200 });

  it('registers a device at or under the risk limit', async () => {
    const { res, device, appleCalls } = await install(receiptReply('10'), '192.0.2.50');
    expect(res.status).toBe(204);
    expect(appleCalls).toBe(1);
    expect(await env.DEVICE.getByName(hex(device.keyId)).publicKey()).toEqual(device.point);
  });

  it('refuses a device over the risk limit, without spending an install place', async () => {
    const { res, device } = await install(receiptReply('11'), '192.0.2.51');
    expect(res.status).toBe(403);
    expect(await env.DEVICE.getByName(hex(device.keyId)).isRegistered()).toBe(false);
  });

  it('registers anyway when Apple is unavailable or its receipt does not check out', async () => {
    expect((await install(async () => new Response('', { status: 503 }), '192.0.2.52')).res.status).toBe(204);
    expect((await install(async () => { throw new Error('offline'); }, '192.0.2.53')).res.status).toBe(204);
    const wrongKey = async () => new Response(b64(await fakeReceipt(receiptCA, { credential: new Uint8Array([1]), riskMetric: '1' })), { status: 200 });
    expect((await install(wrongKey, '192.0.2.54')).res.status).toBe(204);
  });
});
