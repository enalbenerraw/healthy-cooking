// A throwaway stand-in for Apple's fraud receipts: a P-384 root, an
// intermediate, and a "Application Attestation Fraud Receipt Signing" leaf
// that signs CMS SignedData over the receipt fields, as Apple's do.
import 'reflect-metadata';
import {
  CertificateChoices,
  CertificateSet,
  DigestAlgorithmIdentifiers,
  ContentInfo,
  EncapsulatedContent,
  EncapsulatedContentInfo,
  IssuerAndSerialNumber,
  SignedData,
  SignerIdentifier,
  SignerInfo,
  SignerInfos,
  id_data,
  id_signedData,
} from '@peculiar/asn1-cms';
import { AsnConvert, OctetString } from '@peculiar/asn1-schema';
import { AlgorithmIdentifier, Certificate } from '@peculiar/asn1-x509';
import * as x509 from '@peculiar/x509';
import * as asn1js from 'asn1js';
import { utf8 } from '../src/bytes';
import { rawToDer } from './fake-apple';

const P384 = { name: 'ECDSA', namedCurve: 'P-384' } as const;
const P256 = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const at = (days: number) => new Date(Date.now() + days * 86_400_000);
const keys = (alg: { name: string; namedCurve: string }) =>
  crypto.subtle.generateKey(alg, true, ['sign', 'verify']) as Promise<CryptoKeyPair>;

export interface FakeReceiptCA {
  rootPem: string;
  certs: x509.X509Certificate[];
  leaf: x509.X509Certificate;
  leafKey: CryptoKey;
}

export async function fakeReceiptCA(signerCN = 'Application Attestation Fraud Receipt Signing'): Promise<FakeReceiptCA> {
  const rootKeys = await keys(P384);
  const root = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: '11', name: 'CN=Fake Apple Root CA - G3', notBefore: at(-365), notAfter: at(3650),
    signingAlgorithm: { name: 'ECDSA', hash: 'SHA-384' }, keys: rootKeys,
    extensions: [new x509.BasicConstraintsExtension(true, undefined, true)],
  });
  const midKeys = await keys(P384);
  const mid = await x509.X509CertificateGenerator.create({
    serialNumber: '12', subject: 'CN=Fake Apple Application Integration CA 5 - G1', issuer: root.subject,
    notBefore: at(-365), notAfter: at(1825), signingAlgorithm: { name: 'ECDSA', hash: 'SHA-384' },
    publicKey: midKeys.publicKey, signingKey: rootKeys.privateKey,
    extensions: [new x509.BasicConstraintsExtension(true, 0, true)],
  });
  const leafKeys = await keys(P256);
  const leaf = await x509.X509CertificateGenerator.create({
    serialNumber: '13', subject: `CN=${signerCN}`, issuer: mid.subject,
    notBefore: at(-30), notAfter: at(365), signingAlgorithm: { name: 'ECDSA', hash: 'SHA-384' },
    publicKey: leafKeys.publicKey, signingKey: midKeys.privateKey,
  });
  return { rootPem: root.toString('pem'), certs: [leaf, mid, root], leaf, leafKey: leafKeys.privateKey };
}

export interface ReceiptFields {
  appId?: string;
  type?: string;
  credential: Uint8Array;
  createdAt?: Date;
  riskMetric?: string;
}

/** A signed receipt with the given fields (field numbers as Apple's). */
export async function fakeReceipt(ca: FakeReceiptCA, f: ReceiptFields, tamper = false): Promise<Uint8Array> {
  const field = (n: number, value: Uint8Array) =>
    new asn1js.Sequence({
      value: [new asn1js.Integer({ value: n }), new asn1js.Integer({ value: 1 }), new asn1js.OctetString({ valueHex: value })],
    });
  const values: asn1js.Sequence[] = [
    field(2, utf8(f.appId ?? 'JHM67A2Q8N.com.thedigitalwell.HealthyCooking')),
    field(3, f.credential),
    field(6, utf8(f.type ?? 'RECEIPT')),
    field(7, utf8('production')),
    field(12, utf8((f.createdAt ?? new Date()).toISOString())),
    field(21, utf8(at(90).toISOString())),
  ];
  if (f.riskMetric !== undefined) values.push(field(17, utf8(f.riskMetric)));
  const payload = new Uint8Array(new asn1js.Set({ value: values }).toBER(false));

  const raw = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ca.leafKey, payload));
  if (tamper) payload[payload.length - 1]! ^= 1;

  const leafAsn = AsnConvert.parse(ca.leaf.rawData, Certificate);
  const signed = new SignedData({
    version: 1,
    digestAlgorithms: new DigestAlgorithmIdentifiers([new AlgorithmIdentifier({ algorithm: '2.16.840.1.101.3.4.2.1' })]),
    encapContentInfo: new EncapsulatedContentInfo({
      eContentType: id_data,
      eContent: new EncapsulatedContent({ single: new OctetString(payload) }),
    }),
    certificates: new CertificateSet(
      ca.certs.map((c) => new CertificateChoices({ certificate: AsnConvert.parse(c.rawData, Certificate) })),
    ),
    signerInfos: new SignerInfos([
      new SignerInfo({
        version: 1,
        sid: new SignerIdentifier({
          issuerAndSerialNumber: new IssuerAndSerialNumber({
            issuer: leafAsn.tbsCertificate.issuer,
            serialNumber: leafAsn.tbsCertificate.serialNumber,
          }),
        }),
        digestAlgorithm: new AlgorithmIdentifier({ algorithm: '2.16.840.1.101.3.4.2.1' }),
        signatureAlgorithm: new AlgorithmIdentifier({ algorithm: '1.2.840.10045.4.3.2' }),
        signature: new OctetString(rawToDer(raw)),
      }),
    ]),
  });
  return new Uint8Array(
    AsnConvert.serialize(new ContentInfo({ contentType: id_signedData, content: AsnConvert.serialize(signed) })),
  );
}
