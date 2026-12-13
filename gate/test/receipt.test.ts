import { decode } from 'cbor-x';
import { describe, expect, it } from 'vitest';
import { verifyAttestation } from '../src/appattest';
import { APPLE_APP_ATTESTATION_ROOT_CA, APPLE_ROOT_CA_G3 } from '../src/apple-root';
import { canonicalKeyId, fromBase64, utf8 } from '../src/bytes';
import { checkExchanged, exchangeReceipt, providerToken, verifyReceipt } from '../src/receipt';
import { APP_ID } from './fake-apple';
import { fakeReceipt, fakeReceiptCA } from './fake-receipt';
import fixture from './fixtures/real-device.json';

const credential = utf8('credential-certificate-der');

describe('verifyReceipt', () => {
  it("reads a real iPhone's attestation receipt, signed under Apple Root CA - G3", async () => {
    const attestation = fromBase64(fixture.attestation)!;
    const receiptBytes = new Uint8Array(decode(attestation).attStmt.receipt);
    const now = new Date(fixture.capturedAt);
    const receipt = await verifyReceipt(receiptBytes, { rootPem: APPLE_ROOT_CA_G3, appId: APP_ID, now });
    expect(receipt).toMatchObject({ type: 'ATTEST', appId: APP_ID, environment: 'production', riskMetric: undefined });

    // Field 3 is the same credential certificate the attestation carried.
    const attested = await verifyAttestation({
      attestation, keyId: canonicalKeyId(fixture.keyId)!.bytes, challenge: fixture.challenge, appId: APP_ID,
      rootPem: APPLE_APP_ATTESTATION_ROOT_CA, allowDevelopment: false, now,
    });
    expect(receipt.credential).toEqual(attested.credential);
    // An ATTEST receipt is not what the risk check accepts.
    expect(() => checkExchanged(receipt, attested.credential, receipt.createdAt)).toThrow(/type ATTEST/);
  });

  it('reads the risk metric from an exchanged receipt', async () => {
    const ca = await fakeReceiptCA();
    const receipt = await verifyReceipt(await fakeReceipt(ca, { credential, riskMetric: '3' }), { rootPem: ca.rootPem, appId: APP_ID, now: new Date() });
    expect(receipt.riskMetric).toBe(3);
    expect(() => checkExchanged(receipt, credential, new Date())).not.toThrow();
  });

  it('rejects another root, a tampered payload, another app, or a different signer', async () => {
    const ca = await fakeReceiptCA();
    const now = new Date();
    const good = await fakeReceipt(ca, { credential, riskMetric: '1' });
    await expect(verifyReceipt(good, { rootPem: APPLE_ROOT_CA_G3, appId: APP_ID, now })).rejects.toThrow(/not signed by Apple root/);
    await expect(verifyReceipt(await fakeReceipt(ca, { credential, riskMetric: '1' }, true), { rootPem: ca.rootPem, appId: APP_ID, now })).rejects.toThrow(/bad signature/);
    await expect(verifyReceipt(await fakeReceipt(ca, { credential, appId: 'X.other' }), { rootPem: ca.rootPem, appId: APP_ID, now })).rejects.toThrow(/wrong app id/);
    const other = await fakeReceiptCA('Some Other Apple Service');
    await expect(verifyReceipt(await fakeReceipt(other, { credential }), { rootPem: other.rootPem, appId: APP_ID, now })).rejects.toThrow(/no receipt signing certificate/);
  });

  it('checkExchanged wants the same key, a fresh receipt, and a metric', async () => {
    const ca = await fakeReceiptCA();
    const now = new Date();
    const read = async (f: Parameters<typeof fakeReceipt>[1]) => verifyReceipt(await fakeReceipt(ca, f), { rootPem: ca.rootPem, appId: APP_ID, now });
    const mismatch = await read({ credential: utf8('other'), riskMetric: '1' });
    const stale = await read({ credential, riskMetric: '1', createdAt: new Date(now.getTime() - 10 * 60_000) });
    const noMetric = await read({ credential });
    expect(() => checkExchanged(mismatch, credential, now)).toThrow(/attested key mismatch/);
    expect(() => checkExchanged(stale, credential, now)).toThrow(/not fresh/);
    expect(() => checkExchanged(noMetric, credential, now)).toThrow(/no risk metric/);
  });
});

describe('exchangeReceipt', () => {
  const p8 = async () => {
    const k = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    const der = new Uint8Array((await crypto.subtle.exportKey('pkcs8', k.privateKey)) as ArrayBuffer);
    return { pair: k, pem: `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der))}\n-----END PRIVATE KEY-----` };
  };

  it('signs an ES256 provider token Apple can verify', async () => {
    const { pair, pem } = await p8();
    const now = new Date('2026-12-11T12:00:00Z');
    const token = await providerToken({ keyPem: pem, keyId: 'ABC123DEFG', teamId: 'JHM67A2Q8N', development: false }, now);
    const [h, c, s] = token.split('.') as [string, string, string];
    const json = (part: string) => JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
    expect(json(h)).toEqual({ alg: 'ES256', kid: 'ABC123DEFG' });
    expect(json(c)).toEqual({ iss: 'JHM67A2Q8N', iat: now.getTime() / 1000 });
    const sig = fromBase64(s)!;
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pair.publicKey, sig, utf8(`${h}.${c}`))).toBe(true);
  });

  it('posts the base64 receipt to the right host and decodes the reply', async () => {
    const { pem } = await p8();
    const seen: Request[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      seen.push(new Request(url, init));
      return new Response(btoa('new-receipt'), { status: 200 });
    }) as unknown as typeof fetch;
    const result = await exchangeReceipt(utf8('old-receipt'), { keyPem: pem, keyId: 'K', teamId: 'T', development: false, fetch: fake });
    expect(result).toEqual({ ok: true, receipt: utf8('new-receipt') });
    expect(seen[0]!.url).toBe('https://data.appattest.apple.com/v1/attestationData');
    expect(await seen[0]!.text()).toBe(btoa('old-receipt'));
    expect(seen[0]!.headers.get('Authorization')).toMatch(/^ey[\w-]+\.ey[\w-]+\.[\w-]+$/);

    await exchangeReceipt(utf8('x'), { keyPem: pem, keyId: 'K', teamId: 'T', development: true, fetch: fake });
    expect(seen[1]!.url).toBe('https://data-development.appattest.apple.com/v1/attestationData');
  });

  it('reports Apple refusals and network failures without throwing', async () => {
    const { pem } = await p8();
    const config = (fetch: typeof globalThis.fetch) => ({ keyPem: pem, keyId: 'K', teamId: 'T', development: false, fetch });
    expect(await exchangeReceipt(utf8('x'), config((async () => new Response('', { status: 304 })) as unknown as typeof fetch)))
      .toMatchObject({ ok: false, status: 304 });
    expect(await exchangeReceipt(utf8('x'), config((async () => { throw new Error('offline'); }) as unknown as typeof fetch)))
      .toMatchObject({ ok: false, status: 0, reason: 'offline' });
  });
});
