// One real attestation and assertion from an iPhone (captured with the iOS
// app's debug "Capture App Attest fixture" button), checked against Apple's
// real pinned root. Guards against the verifier and test/fake-apple.ts sharing
// one misreading of Apple's format. The key was never registered.
import { describe, expect, it } from 'vitest';
import { verifyAssertion, verifyAttestation } from '../src/appattest';
import { APPLE_APP_ATTESTATION_ROOT_CA } from '../src/apple-root';
import { canonicalKeyId, fromBase64, utf8 } from '../src/bytes';
import fixture from './fixtures/real-device.json';
import { APP_ID } from './fake-apple';

const keyId = canonicalKeyId(fixture.keyId)!;
const capturedAt = new Date(fixture.capturedAt);

describe('real iPhone App Attest fixture', () => {
  it('verifies the attestation against the Apple root in production', async () => {
    const key = await verifyAttestation({
      attestation: fromBase64(fixture.attestation)!,
      keyId: keyId.bytes,
      challenge: fixture.challenge,
      appId: APP_ID,
      rootPem: APPLE_APP_ATTESTATION_ROOT_CA,
      allowDevelopment: false,
      now: capturedAt,
    });
    expect(key.publicKey.length).toBe(65);
    expect(key.receipt.length).toBeGreaterThan(0);

    const counter = await verifyAssertion({
      assertion: fromBase64(fixture.assertion)!,
      body: utf8(fixture.body),
      publicKey: key.publicKey,
      appId: APP_ID,
    });
    expect(counter).toBe(1);
  });

  it('rejects it for another challenge or a changed body', async () => {
    const base = {
      attestation: fromBase64(fixture.attestation)!,
      keyId: keyId.bytes,
      appId: APP_ID,
      rootPem: APPLE_APP_ATTESTATION_ROOT_CA,
      allowDevelopment: false,
      now: capturedAt,
    };
    await expect(verifyAttestation({ ...base, challenge: `${fixture.challenge}x` })).rejects.toThrow(/nonce mismatch/);
    const { publicKey } = await verifyAttestation({ ...base, challenge: fixture.challenge });
    await expect(
      verifyAssertion({ assertion: fromBase64(fixture.assertion)!, body: utf8('{"transcript":"a cake"}'), publicKey, appId: APP_ID }),
    ).rejects.toThrow(/bad signature/);
  });
});
