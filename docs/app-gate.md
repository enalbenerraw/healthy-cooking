# App gate: the App Store app's front door

The free App Store app parses meals with Claude, which costs money per call.
The gate is a Cloudflare Worker that lets a request through only when it
comes from a genuine copy of the app (Apple App Attest) on a device still
under its daily limit, then forwards it to Cloud Run's `POST /public/prepare`
(see `docs/voice-endpoint.md`, "Public parse route").

```
iPhone app ──▶ gate Worker ──(PUBLIC_PARSE_TOKEN)──▶ Cloud Run /public/prepare
               App Attest check, daily cap            Claude + USDA
```

## Decisions

| Decision | Choice | Why |
|---|---|---|
| Where it runs | New `gate/` workspace, a Worker at `api.thedigitalwell.com` | DNS is already on Cloudflare; keeps Cloud Run's URL private to the gate |
| Per-device state | One SQLite Durable Object per App Attest key (`getByName(keyId)`) | Strongly consistent counter per device; Free plan allows SQLite DOs |
| Daily cap | 6 parses per key in any rolling 24 hours (`PARSES_PER_KEY`), reserved before forwarding | Rolling window needs no time zone; failed parses still cost tokens |
| Global backstop | One Durable Object, rows keyed by UTC date: 300 parses a day (`PARSES_PER_DAY`, about $3) | New keys are free to mint on a real iPhone, so per-key caps alone don't bound spend |
| Key minting | 20 new keys a day in total (`ATTESTS_PER_DAY`, counted per key so concurrent copies of one attestation take one place) and a per-IP limit on `/v1/attest` (5 a minute) | Without it, about 50 minted keys use up the global cap for every user |
| Request floods | Per-IP limit on `/v1/parse` (30 a minute) before any Durable Object is touched; bodies are streamed and cut off at 2 KB | Random key ids would otherwise create storage and drain the Free plan's daily request quota |
| Key identity | `keyId` must base64-decode to exactly 32 bytes; the Durable Object is named by its hex | Standard and URL-safe base64 spellings would otherwise be separate devices with separate caps |
| Challenge | Stateless: HMAC(`CHALLENGE_SECRET`, timestamp + random), valid 5 minutes | No storage; a key can attest only once, so a challenge can't be reused to register twice |
| Request binding | Assertion over SHA-256 of the exact request body | Ties the signature to this transcript; the counter must rise, so a replay fails |
| X.509 and CBOR | `@peculiar/x509` (WebCrypto, runs in Workers, needs `reflect-metadata`) and `cbor-x` | No native code; chain checked against Apple's root pinned in `gate/src/apple-root.ts` |
| Spend ceiling | Anthropic Console monthly spend limit, set by Blane | Last line if every other check fails |

## Endpoints

| Route | Body | Does |
|---|---|---|
| `GET /v1/challenge` | | Returns a challenge string |
| `POST /v1/attest` | `{ keyId, attestation, challenge }` (base64) | Verifies the attestation once and stores the key's public key and counter |
| `POST /v1/parse` | `{ transcript }`, headers `X-Key-Id`, `X-Assertion` | Verifies the assertion, checks both caps, forwards, returns rows plus `X-Parses-Left` |

## Attestation checks (Apple's documented steps)

The app hashes the challenge as UTF-8 text: `clientDataHash = SHA-256(utf8(challenge))`. One shared test vector pins this on both sides.

1. `fmt` is `apple-appattest`; `x5c` chains from the credential certificate through the intermediate to the pinned Apple App Attestation Root CA (a P-384 key), all within validity dates.
2. `nonce = SHA-256(authData + clientDataHash)` equals the octet string inside the DER value of the credential certificate's extension `1.2.840.113635.100.8.2` (`SEQUENCE { [1] OCTET STRING }`), parsed, not compared as raw bytes.
3. SHA-256 of the credential key's 65-byte uncompressed EC point (`04 || x || y`, not the SPKI DER) equals the 32 `keyId` bytes.
4. `authData` relying-party hash equals SHA-256(`JHM67A2Q8N.com.thedigitalwell.HealthyCooking`).
5. Counter is 0; AAGUID is `appattest` followed by seven zero bytes (production), or `appattestdevelop` only when `ALLOW_DEVELOPMENT=true`.
6. The credential id in `authData` equals `keyId`, and the key isn't already registered.

## Assertion checks

Before any Durable Object is touched, the Worker rejects a body over 2 KB, malformed JSON, or a transcript that is blank or over 500 characters. Those never cost a slot.

1. The key is registered.
2. `nonce = SHA-256(authenticatorData + SHA-256(body))`. Apple's signature is DER; convert it to raw 64-byte `r || s` and verify with WebCrypto ECDSA P-256 / SHA-256 over `nonce` (WebCrypto hashes it once more, as Apple's signing did).
3. The relying-party hash matches.
4. Then, in one synchronous SQL block with no `await` inside, the per-key Durable Object checks the counter is greater than the stored one and a rolling-window slot is free, and stores both. Concurrent requests can't both pass.
5. The global Durable Object's `reserve()` checks and counts in one call. If it refuses, the per-key slot is released.
6. Forward. Upstream errors come back as a plain "Couldn't parse that meal" with no upstream detail.

## Secrets and config

| Name | Kind | Value |
|---|---|---|
| `PUBLIC_PARSE_TOKEN` | Worker secret | Same as Cloud Run's |
| `CHALLENGE_SECRET` | Worker secret | 32 random bytes |
| `UPSTREAM_URL` | var | Cloud Run service URL |
| `APP_ID` | var | `JHM67A2Q8N.com.thedigitalwell.HealthyCooking` |
| `ALLOW_DEVELOPMENT` | var | `false`. Xcode builds use production App Attest by setting the `com.apple.developer.devicecheck.appattest-environment` entitlement to `production` |

## Cost backstops outside the gate

- Cloud Run `voice-log` max instances lowered to 3. Its `run.app` URL is discoverable, so `PUBLIC_PARSE_TOKEN` is the real guard there.
- Cloud Run's public route stops echoing upstream error text (it currently returns the raw Anthropic or USDA message).
- Anthropic Console monthly spend limit.

## Testing

- Unit tests (Vitest with `@cloudflare/vitest-plugin`, the renamed `vitest-pool-workers`) build a throwaway root, intermediate, and credential certificate plus a P-256 key, and run real attestations and assertions through the verifier with that root swapped in.
- Cases: valid attest and parse; wrong root; wrong App ID; wrong nonce; reused key; replayed assertion (same counter); tampered body; seventh parse in 24 hours; global cap; expired or forged challenge.
- More cases: `keyId` aliases (URL-safe or unpadded base64), two concurrent assertions with one counter value, the attestation cap.
- A timing check on `/v1/attest` (`pnpm --filter gate bench`): Workers Free allows 10 ms of CPU per request. Measured December 10, 2026 under Node with fake certificates, warmed up: attestation p50 1.4 ms, assertion 0.12 ms. That understated it. The first live attest from a real iPhone used 35 ms of CPU (Workers logs), and under Node a cold first verification of the real-device fixture takes 14 to 38 ms (about 3 ms warm). Installs usually land on a cold isolate, so Workers Free's 10 ms limit can fail them with error 1102; parse requests use about 4 ms. Workers Paid ($5 a month) is needed, as planned for this case. (Workers freeze the clock during CPU work, so the bench runs under Node; `cpuTime` in `wrangler tail` is the live figure.)
- A real-device check happens in step 3, when the app produces genuine attestations.

## Not in v1

- Accounts or cross-device limits. The app has none by design.

## Before App Store release

- ~~Real-device fixture.~~ Done 2026-12-10: `gate/test/fixtures/real-device.json` (an iPhone 17 Pro Max, production environment, never registered) verifies against the real Apple root in `gate/test/real-device.test.ts`.
- **Key accumulation.** Keys never expire, so one person reinstalling 20 times a day for 3 days holds 60 keys, which is 360 parses a day, above the 300 global cap; the same person can also use up the 20 new installs a day. Spend stays capped; availability for everyone else does not. A young-key budget only delays this a week, so the fix is Apple's fraud-metric check on the stored receipt (it counts keys per physical device), which needs a DeviceCheck key from the developer account. Done 2026-12-12, see "Fraud risk check" below.

## Fraud risk check

On a new install, after the attestation verifies, the gate exchanges Apple's attestation receipt at `data.appattest.apple.com/v1/attestationData` (ES256 JWT from the DeviceCheck key `APPLE_DEVICECHECK_KEY_ID`, private key in the secret `APPLE_DEVICECHECK_KEY`). `gate/src/receipt.ts` verifies the returned receipt (CMS signature chained to Apple Root CA G3, app ID, same credential, created within 5 minutes) and reads the risk metric: Apple's count of attested keys on that physical device over about 30 days. Above `RISK_METRIC_MAX` (10) the install gets a 403 and is not registered; otherwise the exchanged receipt and metric are stored with the key.

- **Fails open.** If Apple is unreachable, refuses the exchange, or returns a receipt that fails verification, the gate logs a warning and registers the key with no metric. The daily caps still bound spend.
- **Verified live 2026-12-12:** the real-device fixture's receipt exchanged for a verified RECEIPT with risk metric 5.
- **Verified through the app 2026-12-13** (TestFlight 1.0.0 (3) on a real iPhone): attest 204 with no fail-open warning, then parse 200.
- **CPU:** a cold install (attestation plus receipt verification) measures about 52 ms under Node but used 101 ms live (`wrangler tail`), so `limits.cpu_ms` is 200. The exchange's network wait is not CPU time.
