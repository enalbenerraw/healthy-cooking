// App Attest fraud receipts (Apple, "Assessing fraud risk"). The receipt from
// attestation has no risk metric; exchanging it with Apple returns one that
// does: roughly how many keys this app attested on this physical device in
// the past 30 days. Reinstalling to mint keys raises it.
//
// A receipt is BER-encoded CMS SignedData with no signed attributes, so the
// signature covers the payload octets directly. The payload is a SET of
// SEQUENCE { field INTEGER, version INTEGER, value OCTET STRING }, values as
// raw bytes (strings in UTF-8, field 3 the attested credential certificate).
import 'reflect-metadata';
import { ContentInfo, SignedData } from '@peculiar/asn1-cms';
import { AsnConvert } from '@peculiar/asn1-schema';
import { X509Certificate } from '@peculiar/x509';
import * as asn1js from 'asn1js';
import { AttestError, derSignatureToRaw } from './appattest';
import { concat, equal, utf8 } from './bytes';

const SIGNER_CN = 'Application Attestation Fraud Receipt Signing';
const MAX_RECEIPT_AGE_MS = 5 * 60 * 1000;

export interface Receipt {
  type: string;
  appId: string;
  environment?: string;
  credential: Uint8Array;
  createdAt: Date;
  expiresAt?: Date;
  riskMetric?: number;
}

const fail = (why: string): never => {
  throw new AttestError(`receipt: ${why}`);
};

/** The content octets of a (possibly chunked, BER-constructed) OCTET STRING. */
function octets(node: asn1js.AsnType): Uint8Array {
  if (!(node instanceof asn1js.OctetString)) return fail('expected an OCTET STRING');
  if (!node.valueBlock.isConstructed) return new Uint8Array(node.valueBlock.valueHexView);
  return concat(...(node.valueBlock.value as asn1js.AsnType[]).map(octets));
}

/** Verify Apple's signature and chain, then read the fields. */
export async function verifyReceipt(raw: Uint8Array, opts: { rootPem: string; appId: string; now: Date }): Promise<Receipt> {
  const ber = asn1js.fromBER(raw);
  if (ber.offset === -1) fail('not BER');
  const info = AsnConvert.parse(ber.result.toBER(false), ContentInfo);
  const signed = AsnConvert.parse(info.content, SignedData);
  const signer = signed.signerInfos[0] ?? fail('no signer');
  if (signer.signedAttrs) fail('unexpected signed attributes');

  // Chain: signing cert <- intermediate <- pinned root.
  const root = new X509Certificate(opts.rootPem);
  const certs = (signed.certificates ?? []).flatMap((c) =>
    c.certificate ? [new X509Certificate(AsnConvert.serialize(c.certificate))] : [],
  );
  const leaf = certs.find((c) => c.subjectName.getField('CN')[0] === SIGNER_CN) ?? fail('no receipt signing certificate');
  const intermediate = certs.find((c) => c.subject === leaf.issuer) ?? fail('no intermediate');
  if (!(await intermediate.verify({ publicKey: root.publicKey, date: opts.now }))) fail('intermediate not signed by Apple root');
  if (!(await leaf.verify({ publicKey: intermediate.publicKey, date: opts.now }))) fail('signer not signed by intermediate');

  // Signature over the payload octets.
  const content = signed.encapContentInfo.eContent ?? fail('no content');
  // `single` when the content parsed as a plain OCTET STRING; `any` (raw DER)
  // when it is constructed, as Apple's BER receipts are.
  const eContentDer = content.single ? AsnConvert.serialize(content.single) : content.any ?? fail('no content');
  const eContent = asn1js.fromBER(eContentDer).result;
  const payload = octets(eContent);
  const curve = (leaf.publicKey.algorithm as { namedCurve: string }).namedCurve;
  const size = curve === 'P-384' ? 48 : 32;
  const key = await crypto.subtle.importKey('spki', leaf.publicKey.rawData, { name: 'ECDSA', namedCurve: curve }, false, ['verify']);
  const signature = derSignatureToRaw(new Uint8Array(signer.signature.buffer), size);
  const hash = size === 48 ? 'SHA-384' : 'SHA-256';
  if (!(await crypto.subtle.verify({ name: 'ECDSA', hash }, key, signature, payload))) fail('bad signature');

  // Fields.
  const set = asn1js.fromBER(payload).result;
  if (!(set instanceof asn1js.Set)) fail('payload not a SET');
  const fields = new Map<number, Uint8Array>();
  for (const item of (set as asn1js.Set).valueBlock.value) {
    const [field, , value] = (item as asn1js.Sequence).valueBlock.value as [asn1js.Integer, asn1js.Integer, asn1js.AsnType];
    fields.set(field.valueBlock.valueDec, octets(value));
  }
  const text = (n: number) => {
    const v = fields.get(n);
    return v ? new TextDecoder().decode(v) : undefined;
  };
  const date = (n: number) => (text(n) ? new Date(text(n)!) : undefined);

  const receipt: Receipt = {
    type: text(6) ?? fail('no type'),
    appId: text(2) ?? fail('no app id'),
    environment: text(7),
    credential: fields.get(3) ?? fail('no attested key'),
    createdAt: date(12) ?? fail('no creation time'),
    expiresAt: date(21),
    riskMetric: text(17) !== undefined ? Number(text(17)) : undefined,
  };
  if (receipt.appId !== opts.appId) fail('wrong app id');
  if (receipt.riskMetric !== undefined && !Number.isInteger(receipt.riskMetric)) fail('bad risk metric');
  return receipt;
}

// --- exchange ----------------------------------------------------------------

export interface ExchangeConfig {
  /** DeviceCheck private key (.p8 PEM) from the developer account. */
  keyPem: string;
  /** Its 10-character key id. */
  keyId: string;
  teamId: string;
  development: boolean;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export type Exchange = { ok: true; receipt: Uint8Array } | { ok: false; status: number; reason: string };

const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** An ES256 provider token, as for APNs: kid = key id, iss = team id. */
export async function providerToken(config: ExchangeConfig, now: Date): Promise<string> {
  const body = config.keyPem.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const header = b64url(utf8(JSON.stringify({ alg: 'ES256', kid: config.keyId })));
  const claims = b64url(utf8(JSON.stringify({ iss: config.teamId, iat: Math.floor(now.getTime() / 1000) })));
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8(`${header}.${claims}`)));
  return `${header}.${claims}.${b64url(signature)}`;
}

/** Trade a receipt for a fresh one that carries the risk metric. */
export async function exchangeReceipt(receipt: Uint8Array, config: ExchangeConfig, now = new Date()): Promise<Exchange> {
  const host = config.development ? 'data-development.appattest.apple.com' : 'data.appattest.apple.com';
  let response: Response;
  try {
    response = await (config.fetch ?? fetch)(`https://${host}/v1/attestationData`, {
      method: 'POST',
      headers: { Authorization: await providerToken(config, now) },
      body: btoa(String.fromCharCode(...receipt)),
      signal: AbortSignal.timeout(config.timeoutMs ?? 5000),
    });
  } catch (err) {
    return { ok: false, status: 0, reason: err instanceof Error ? err.message : String(err) };
  }
  const text = await response.text();
  if (response.status !== 200) return { ok: false, status: response.status, reason: text.slice(0, 200) };
  try {
    return { ok: true, receipt: Uint8Array.from(atob(text.trim()), (c) => c.charCodeAt(0)) };
  } catch {
    return { ok: false, status: 200, reason: 'response not base64' };
  }
}

/** Apple's checks on an exchanged receipt, beyond the signature. */
export function checkExchanged(receipt: Receipt, credential: Uint8Array, now: Date): void {
  if (receipt.type !== 'RECEIPT') fail(`type ${receipt.type}`);
  if (!equal(receipt.credential, credential)) fail('attested key mismatch');
  if (Math.abs(now.getTime() - receipt.createdAt.getTime()) > MAX_RECEIPT_AGE_MS) fail('not fresh');
  if (receipt.riskMetric === undefined) fail('no risk metric');
}
