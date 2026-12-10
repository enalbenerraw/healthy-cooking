// Stateless one-time-use challenges for attestation. A challenge is
// `<issued ms>.<random>.<HMAC of both>`; a key can attest only once, so a
// challenge needs no storage to stop it registering the same key twice.
import { fromBase64, toBase64Url, utf8 } from './bytes';

export const CHALLENGE_TTL_MS = 5 * 60 * 1000;

const hmacKey = (secret: string) =>
  crypto.subtle.importKey('raw', utf8(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);

export async function issueChallenge(secret: string, now = Date.now()): Promise<string> {
  const body = `${now}.${toBase64Url(crypto.getRandomValues(new Uint8Array(16)))}`;
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret), utf8(body)));
  return `${body}.${toBase64Url(mac)}`;
}

/** True when the challenge was issued by us within the last five minutes. */
export async function checkChallenge(secret: string, challenge: string, now = Date.now()): Promise<boolean> {
  const parts = challenge.split('.');
  if (parts.length !== 3) return false;
  const [issued, random, mac] = parts as [string, string, string];
  const age = now - Number(issued);
  if (!/^\d{13}$/.test(issued) || age < 0 || age > CHALLENGE_TTL_MS) return false;
  const sig = fromBase64(mac);
  if (!sig) return false;
  // crypto.subtle.verify compares in constant time.
  return crypto.subtle.verify('HMAC', await hmacKey(secret), sig, utf8(`${issued}.${random}`));
}
