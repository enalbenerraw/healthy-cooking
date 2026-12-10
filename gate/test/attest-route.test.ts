// The full install path through /v1/attest, with the pinned Apple root swapped
// for the fake one in this test file only (no override exists in the Worker).
import { env } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import { b64, attestation, fakeApple, newDevice } from './fake-apple';

const apple = await fakeApple();
vi.mock('../src/apple-root', () => ({ APPLE_APP_ATTESTATION_ROOT_CA: '' }));
const root = await import('../src/apple-root');
Object.defineProperty(root, 'APPLE_APP_ATTESTATION_ROOT_CA', { value: apple.rootPem });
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
