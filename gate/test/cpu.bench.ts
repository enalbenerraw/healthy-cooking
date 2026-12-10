// Run with: pnpm --filter gate exec tsx test/cpu.bench.ts
// Times the CPU-only work of each route (no I/O), to compare with the
// Workers Free plan's 10 ms CPU limit. Workers freeze the clock during CPU
// work, so this runs under Node, whose V8 and WebCrypto are comparable.
import { verifyAssertion, verifyAttestation } from '../src/appattest';
import { utf8 } from '../src/bytes';
import { APP_ID, assertion, attestation, fakeApple, newDevice } from './fake-apple';

const apple = await fakeApple();
const device = await newDevice();
const att = await attestation(apple, device, 'c');
const body = utf8('{"transcript":"two eggs and toast"}');
const asr = await assertion(device, body, 1);

async function time(label: string, fn: () => Promise<unknown>, n = 200) {
  for (let i = 0; i < 20; i++) await fn();
  const ms: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = performance.now();
    await fn();
    ms.push(performance.now() - t);
  }
  ms.sort((a, b) => a - b);
  console.log(`${label}: p50 ${ms[n >> 1]!.toFixed(2)} ms, p95 ${ms[Math.floor(n * 0.95)]!.toFixed(2)} ms`);
}

await time('attest  (verifyAttestation)', () =>
  verifyAttestation({ attestation: att, keyId: device.keyId, challenge: 'c', appId: APP_ID, rootPem: apple.rootPem, allowDevelopment: false }));
await time('parse   (verifyAssertion)', () =>
  verifyAssertion({ assertion: asr, body, publicKey: device.point, appId: APP_ID }));
