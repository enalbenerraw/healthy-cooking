// Apple App Attest verification, following Apple's "Validating apps that
// connect to your server". Byte-level rules (from review, see docs/app-gate.md):
// the cert extension holds DER, keyId hashes the raw EC point (not SPKI), and
// assertion signatures arrive DER-encoded while WebCrypto wants raw r || s.
import 'reflect-metadata';
import { X509Certificate } from '@peculiar/x509';
import { decode } from 'cbor-x';
import { concat, equal, sha256, utf8 } from './bytes';

const NONCE_EXTENSION = '1.2.840.113635.100.8.2';
const AAGUID_PRODUCTION = concat(utf8('appattest'), new Uint8Array(7));
const AAGUID_DEVELOPMENT = utf8('appattestdevelop');
const P256 = { name: 'ECDSA', namedCurve: 'P-256' } as const;

export class AttestError extends Error {}

const fail = (why: string): never => {
  throw new AttestError(why);
};

// --- DER ---------------------------------------------------------------------

interface Tlv {
  tag: number;
  value: Uint8Array;
}

/** Read one DER element at `at`; returns it and the offset after it. */
function readTlv(bytes: Uint8Array, at = 0): Tlv & { next: number } {
  const tag = bytes[at] ?? fail('DER: truncated');
  let len = bytes[at + 1] ?? fail('DER: truncated');
  let start = at + 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n === 0 || n > 3) fail('DER: bad length');
    len = 0;
    for (let i = 0; i < n; i++) len = (len << 8) | (bytes[start + i] ?? fail('DER: truncated'));
    start += n;
  }
  const end = start + len;
  if (end > bytes.length) fail('DER: truncated');
  return { tag, value: bytes.subarray(start, end), next: end };
}

/** The nonce inside the App Attest extension: SEQUENCE { [1] { OCTET STRING } }. */
export function nonceFromExtension(der: Uint8Array): Uint8Array {
  const seq = readTlv(der);
  if (seq.tag !== 0x30) fail('nonce extension: not a SEQUENCE');
  const tagged = readTlv(seq.value);
  if (tagged.tag !== 0xa1) fail('nonce extension: missing [1]');
  const octets = readTlv(tagged.value);
  if (octets.tag !== 0x04) fail('nonce extension: not an OCTET STRING');
  return octets.value;
}

/** ECDSA-Sig-Value (DER) to the raw r || s WebCrypto verifies. */
export function derSignatureToRaw(der: Uint8Array, size = 32): Uint8Array {
  const seq = readTlv(der);
  if (seq.tag !== 0x30) fail('signature: not a SEQUENCE');
  const r = readTlv(seq.value);
  const s = readTlv(seq.value, r.next);
  if (r.tag !== 0x02 || s.tag !== 0x02) fail('signature: not two INTEGERs');
  const fit = (n: Uint8Array) => {
    let i = 0;
    while (i < n.length - 1 && n[i] === 0) i++;
    const trimmed = n.subarray(i);
    if (trimmed.length > size) fail('signature: integer too long');
    const out = new Uint8Array(size);
    out.set(trimmed, size - trimmed.length);
    return out;
  };
  return concat(fit(r.value), fit(s.value));
}

// --- authenticator data ------------------------------------------------------

interface AuthData {
  rpIdHash: Uint8Array;
  counter: number;
  aaguid?: Uint8Array;
  credentialId?: Uint8Array;
}

function parseAuthData(data: Uint8Array, withCredential: boolean): AuthData {
  if (data.length < 37) fail('authData: too short');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const out: AuthData = { rpIdHash: data.subarray(0, 32), counter: view.getUint32(33) };
  if (withCredential) {
    if (data.length < 55) fail('authData: no credential data');
    const idLength = view.getUint16(53);
    if (data.length < 55 + idLength) fail('authData: credential id truncated');
    out.aaguid = data.subarray(37, 53);
    out.credentialId = data.subarray(55, 55 + idLength);
  }
  return out;
}

const bytesOf = (v: unknown, what: string): Uint8Array =>
  v instanceof Uint8Array ? new Uint8Array(v) : fail(`${what}: missing`);

// --- attestation -------------------------------------------------------------

export interface AttestationInput {
  attestation: Uint8Array;
  keyId: Uint8Array;
  challenge: string;
  appId: string;
  rootPem: string;
  allowDevelopment: boolean;
  now?: Date;
}

export interface AttestedKey {
  publicKey: Uint8Array;
  receipt: Uint8Array;
  /** The credential certificate (DER), which a fraud receipt's field 3 must match. */
  credential: Uint8Array;
  /** Attested in Apple's development environment (only when allowed). */
  development: boolean;
}

/** Turn any throw from attacker-supplied bytes into an AttestError (a 401, not a 500). */
async function rejecting<T>(what: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof AttestError) throw err;
    throw new AttestError(`${what}: malformed (${err instanceof Error ? err.message : String(err)})`);
  }
}

/** Verify a one-time key attestation. Returns the key's raw P-256 point and Apple's receipt. */
export function verifyAttestation(input: AttestationInput): Promise<AttestedKey> {
  return rejecting('attestation', () => attestationSteps(input));
}

async function attestationSteps(input: AttestationInput): Promise<AttestedKey> {
  const now = input.now ?? new Date();
  const obj: { fmt?: unknown; attStmt?: { x5c?: unknown; receipt?: unknown }; authData?: unknown } | null =
    decode(input.attestation);
  if (!obj || typeof obj !== 'object') return fail('attestation: not a CBOR map');
  if (obj.fmt !== 'apple-appattest') fail('attestation: wrong fmt');
  const x5c = obj.attStmt?.x5c;
  if (!Array.isArray(x5c) || x5c.length < 2) fail('attestation: missing certificate chain');
  const [credential, intermediate] = (x5c as unknown[]).map((c) => new X509Certificate(bytesOf(c, 'x5c')));
  const root = new X509Certificate(input.rootPem);

  // 1. Chain: credential <- intermediate <- pinned Apple root, all in date.
  if (now < root.notBefore || now > root.notAfter) fail('attestation: root out of date');
  if (!(await intermediate!.verify({ publicKey: root.publicKey, date: now }))) {
    fail('attestation: intermediate not signed by Apple root');
  }
  if (!(await credential!.verify({ publicKey: intermediate!.publicKey, date: now }))) {
    fail('attestation: credential not signed by intermediate');
  }

  // 2. Nonce binds this attestation to our challenge.
  const authData = bytesOf(obj.authData, 'authData');
  const clientDataHash = await sha256(utf8(input.challenge));
  const nonce = await sha256(authData, clientDataHash);
  const ext = credential!.getExtension(NONCE_EXTENSION) ?? fail('attestation: no nonce extension');
  if (!equal(nonceFromExtension(new Uint8Array(ext.value)), nonce)) fail('attestation: nonce mismatch');

  // 3. keyId is SHA-256 of the raw uncompressed point.
  const key = await crypto.subtle.importKey('spki', credential!.publicKey.rawData, P256, true, ['verify']);
  const point = new Uint8Array((await crypto.subtle.exportKey('raw', key)) as ArrayBuffer);
  if (!equal(await sha256(point), input.keyId)) fail('attestation: key id mismatch');

  // 4-6. App id, fresh counter, environment, credential id.
  const auth = parseAuthData(authData, true);
  if (!equal(auth.rpIdHash, await sha256(utf8(input.appId)))) fail('attestation: wrong app id');
  if (auth.counter !== 0) fail('attestation: counter not zero');
  const prod = equal(auth.aaguid!, AAGUID_PRODUCTION);
  const dev = equal(auth.aaguid!, AAGUID_DEVELOPMENT);
  if (!prod && !(dev && input.allowDevelopment)) fail('attestation: environment not allowed');
  if (!equal(auth.credentialId!, input.keyId)) fail('attestation: credential id mismatch');

  return { publicKey: point, receipt: bytesOf(obj.attStmt?.receipt, 'receipt'), credential: new Uint8Array(credential!.rawData), development: dev };
}

// --- assertion ---------------------------------------------------------------

export interface AssertionInput {
  assertion: Uint8Array;
  body: Uint8Array;
  publicKey: Uint8Array;
  appId: string;
}

/** Verify a per-request assertion over the exact body. Returns its counter. */
export function verifyAssertion(input: AssertionInput): Promise<number> {
  return rejecting('assertion', () => assertionSteps(input));
}

async function assertionSteps(input: AssertionInput): Promise<number> {
  const obj: { signature?: unknown; authenticatorData?: unknown } | null = decode(input.assertion);
  if (!obj || typeof obj !== 'object') return fail('assertion: not a CBOR map');
  const authenticatorData = bytesOf(obj.authenticatorData, 'authenticatorData');
  const signature = derSignatureToRaw(bytesOf(obj.signature, 'signature'));
  const nonce = await sha256(authenticatorData, await sha256(input.body));
  const key = await crypto.subtle.importKey('raw', input.publicKey, P256, false, ['verify']);
  // WebCrypto hashes `nonce` with SHA-256 again, as the device's signing did.
  if (!(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, signature, nonce))) {
    fail('assertion: bad signature');
  }
  const auth = parseAuthData(authenticatorData, false);
  if (!equal(auth.rpIdHash, await sha256(utf8(input.appId)))) fail('assertion: wrong app id');
  return auth.counter;
}
