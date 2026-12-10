import { describe, expect, it } from 'vitest';
import { AttestError, derSignatureToRaw, verifyAssertion, verifyAttestation } from '../src/appattest';
import { canonicalKeyId, utf8 } from '../src/bytes';
import { checkChallenge, issueChallenge, CHALLENGE_TTL_MS } from '../src/challenge';
import { AAGUID_DEV, APP_ID, assertion, attestation, b64, fakeApple, newDevice } from './fake-apple';

const apple = await fakeApple();
const base = { appId: APP_ID, rootPem: apple.rootPem, allowDevelopment: false };

describe('verifyAttestation', () => {
  it('accepts a genuine attestation and returns the raw key point', async () => {
    const device = await newDevice();
    const att = await attestation(apple, device, 'chal');
    const key = await verifyAttestation({ ...base, attestation: att, keyId: device.keyId, challenge: 'chal' });
    expect(key.publicKey).toEqual(device.point);
    expect(key.receipt).toBeInstanceOf(Uint8Array);
  });

  const rejects = async (why: RegExp, build: (d: Awaited<ReturnType<typeof newDevice>>) => Promise<Parameters<typeof verifyAttestation>[0]>) => {
    const device = await newDevice();
    await expect(verifyAttestation(await build(device))).rejects.toThrow(why);
  };

  it('rejects a chain from another root', async () => {
    const other = await fakeApple();
    await rejects(/not signed by Apple root/, async (d) => ({ ...base, attestation: await attestation(other, d, 'c'), keyId: d.keyId, challenge: 'c' }));
  });
  it('rejects a different challenge', async () => {
    await rejects(/nonce mismatch/, async (d) => ({ ...base, attestation: await attestation(apple, d, 'c'), keyId: d.keyId, challenge: 'other' }));
  });
  it('rejects another app', async () => {
    await rejects(/wrong app id/, async (d) => ({ ...base, attestation: await attestation(apple, d, 'c', { appId: 'X.other.app' }), keyId: d.keyId, challenge: 'c' }));
  });
  it('rejects a key id that is not the hash of the key', async () => {
    const stranger = await newDevice();
    await rejects(/key id mismatch/, async (d) => ({ ...base, attestation: await attestation(apple, d, 'c'), keyId: stranger.keyId, challenge: 'c' }));
  });
  it('rejects a nonzero counter', async () => {
    await rejects(/counter not zero/, async (d) => ({ ...base, attestation: await attestation(apple, d, 'c', { counter: 1 }), keyId: d.keyId, challenge: 'c' }));
  });
  it('rejects a development key unless development is allowed', async () => {
    const device = await newDevice();
    const att = await attestation(apple, device, 'c', { aaguid: AAGUID_DEV });
    const input = { ...base, attestation: att, keyId: device.keyId, challenge: 'c' };
    await expect(verifyAttestation(input)).rejects.toThrow(/environment not allowed/);
    await expect(verifyAttestation({ ...input, allowDevelopment: true })).resolves.toMatchObject({ publicKey: device.point });
  });
  it('rejects a mismatched credential id', async () => {
    await rejects(/credential id mismatch/, async (d) => ({ ...base, attestation: await attestation(apple, d, 'c', { credentialId: new Uint8Array(32) }), keyId: d.keyId, challenge: 'c' }));
  });
  it('rejects garbage as an AttestError', async () => {
    const device = await newDevice();
    await expect(verifyAttestation({ ...base, attestation: utf8('nope'), keyId: device.keyId, challenge: 'c' })).rejects.toBeInstanceOf(AttestError);
  });
});

describe('verifyAssertion', () => {
  it('verifies a signature over the exact body and returns the counter', async () => {
    const device = await newDevice();
    const body = utf8('{"transcript":"a banana"}');
    const counter = await verifyAssertion({ assertion: await assertion(device, body, 7), body, publicKey: device.point, appId: APP_ID });
    expect(counter).toBe(7);
  });
  it('rejects a tampered body', async () => {
    const device = await newDevice();
    const signed = await assertion(device, utf8('{"transcript":"a banana"}'), 1);
    const input = { assertion: signed, body: utf8('{"transcript":"a cake"}'), publicKey: device.point, appId: APP_ID };
    await expect(verifyAssertion(input)).rejects.toThrow(/bad signature/);
  });
  it('rejects another key', async () => {
    const [device, other] = [await newDevice(), await newDevice()];
    const body = utf8('{}');
    await expect(verifyAssertion({ assertion: await assertion(device, body, 1), body, publicKey: other.point, appId: APP_ID })).rejects.toThrow(/bad signature/);
  });
  it('rejects another app id', async () => {
    const device = await newDevice();
    const body = utf8('{}');
    await expect(verifyAssertion({ assertion: await assertion(device, body, 1, 'X.other'), body, publicKey: device.point, appId: APP_ID })).rejects.toThrow(/wrong app id/);
  });
});

describe('helpers', () => {
  it('derSignatureToRaw strips sign bytes and left-pads', () => {
    const der = new Uint8Array([0x30, 0x07, 0x02, 0x02, 0x00, 0x80, 0x02, 0x01, 0x05]);
    const raw = derSignatureToRaw(der);
    expect(raw.length).toBe(64);
    expect(raw[31]).toBe(0x80);
    expect(raw[63]).toBe(0x05);
  });
  it('canonicalKeyId maps every base64 spelling of a key to one id', async () => {
    const { keyId } = await newDevice();
    const std = b64(keyId);
    const url = std.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    expect(canonicalKeyId(std)?.id).toBe(canonicalKeyId(url)?.id);
    expect(canonicalKeyId(b64(new Uint8Array(31)))).toBeNull();
    expect(canonicalKeyId('not base64!')).toBeNull();
  });
  it('challenges verify for five minutes and resist forgery', async () => {
    const now = Date.now();
    const c = await issueChallenge('s', now);
    expect(await checkChallenge('s', c, now + 1000)).toBe(true);
    expect(await checkChallenge('s', c, now + CHALLENGE_TTL_MS + 1)).toBe(false);
    expect(await checkChallenge('other-secret', c, now)).toBe(false);
    const [t, r, m] = c.split('.');
    expect(await checkChallenge('s', `${Number(t) + 1}.${r}.${m}`, now)).toBe(false);
  });
});
