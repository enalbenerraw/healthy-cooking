// A throwaway stand-in for Apple: a P-384 root and intermediate, and a device
// key whose credential certificate carries the App Attest nonce extension.
// Lets the tests drive real attestations and assertions through the verifier.
import 'reflect-metadata';
import * as x509 from '@peculiar/x509';
import { encode } from 'cbor-x';
import { concat, sha256, utf8 } from '../src/bytes';

export const APP_ID = 'JHM67A2Q8N.com.thedigitalwell.HealthyCooking';
const P384 = { name: 'ECDSA', namedCurve: 'P-384' } as const;
const P256 = { name: 'ECDSA', namedCurve: 'P-256' } as const;
// Relative to now, so the fake chain never expires under the tests.
const year = (n: number) => new Date(Date.now() + n * 365 * 86_400_000);

const keys = (alg: { name: string; namedCurve: string }) =>
  crypto.subtle.generateKey(alg, true, ['sign', 'verify']) as Promise<CryptoKeyPair>;

export interface FakeApple {
  rootPem: string;
  intermediate: x509.X509Certificate;
  intermediateKeys: CryptoKeyPair;
}

export async function fakeApple(): Promise<FakeApple> {
  const rootKeys = await keys(P384);
  const root = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: '01',
    name: 'CN=Fake App Attestation Root CA',
    notBefore: year(-1),
    notAfter: year(10),
    signingAlgorithm: { name: 'ECDSA', hash: 'SHA-384' },
    keys: rootKeys,
    extensions: [new x509.BasicConstraintsExtension(true, undefined, true)],
  });
  const intermediateKeys = await keys(P384);
  const intermediate = await x509.X509CertificateGenerator.create({
    serialNumber: '02',
    subject: 'CN=Fake App Attestation CA 1',
    issuer: root.subject,
    notBefore: year(-1),
    notAfter: year(5),
    signingAlgorithm: { name: 'ECDSA', hash: 'SHA-384' },
    publicKey: intermediateKeys.publicKey,
    signingKey: rootKeys.privateKey,
    extensions: [new x509.BasicConstraintsExtension(true, 0, true)],
  });
  return { rootPem: root.toString('pem'), intermediate, intermediateKeys };
}

export interface Device {
  keys: CryptoKeyPair;
  point: Uint8Array;
  keyId: Uint8Array;
}

export async function newDevice(): Promise<Device> {
  const k = await keys(P256);
  const point = new Uint8Array((await crypto.subtle.exportKey('raw', k.publicKey)) as ArrayBuffer);
  return { keys: k, point, keyId: await sha256(point) };
}

const u32 = (n: number) => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n);
  return b;
};

export interface AttestOptions {
  appId?: string;
  aaguid?: Uint8Array;
  counter?: number;
  credentialId?: Uint8Array;
  nonceChallenge?: string;
}

export const AAGUID_PROD = concat(utf8('appattest'), new Uint8Array(7));
export const AAGUID_DEV = utf8('appattestdevelop');

/** Build the CBOR attestation object a device would send for `challenge`. */
export async function attestation(apple: FakeApple, device: Device, challenge: string, o: AttestOptions = {}) {
  const credId = o.credentialId ?? device.keyId;
  const idLength = new Uint8Array([credId.length >> 8, credId.length & 0xff]);
  const authData = concat(
    await sha256(utf8(o.appId ?? APP_ID)),
    new Uint8Array([0x40]),
    u32(o.counter ?? 0),
    o.aaguid ?? AAGUID_PROD,
    idLength,
    credId,
    new Uint8Array([0xa0]), // stand-in COSE key; the verifier reads the certificate's key
  );
  const nonce = await sha256(authData, await sha256(utf8(o.nonceChallenge ?? challenge)));
  const extension = concat(new Uint8Array([0x30, 0x24, 0xa1, 0x22, 0x04, 0x20]), nonce);
  const credential = await x509.X509CertificateGenerator.create({
    serialNumber: '03',
    subject: 'CN=device',
    issuer: apple.intermediate.subject,
    notBefore: year(-1),
    notAfter: year(1),
    signingAlgorithm: { name: 'ECDSA', hash: 'SHA-256' },
    publicKey: device.keys.publicKey,
    signingKey: apple.intermediateKeys.privateKey,
    extensions: [new x509.Extension('1.2.840.113635.100.8.2', false, extension)],
  });
  return new Uint8Array(
    encode({
      fmt: 'apple-appattest',
      attStmt: { x5c: [new Uint8Array(credential.rawData), new Uint8Array(apple.intermediate.rawData)], receipt: new Uint8Array() },
      authData,
    }),
  );
}

/** Raw r || s to the DER form Apple sends. */
export function rawToDer(raw: Uint8Array): Uint8Array {
  const int = (n: Uint8Array) => {
    let i = 0;
    while (i < n.length - 1 && n[i] === 0) i++;
    const v = n.subarray(i);
    const body = v[0]! & 0x80 ? concat(new Uint8Array([0]), v) : v;
    return concat(new Uint8Array([0x02, body.length]), body);
  };
  const seq = concat(int(raw.subarray(0, 32)), int(raw.subarray(32)));
  return concat(new Uint8Array([0x30, seq.length]), seq);
}

/** Build the CBOR assertion a device would send for `body`. */
export async function assertion(device: Device, body: Uint8Array, counter: number, appId = APP_ID) {
  const authenticatorData = concat(await sha256(utf8(appId)), new Uint8Array([0x40]), u32(counter));
  const nonce = await sha256(authenticatorData, await sha256(body));
  const raw = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, device.keys.privateKey, nonce));
  return new Uint8Array(encode({ signature: rawToDer(raw), authenticatorData }));
}

export const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
