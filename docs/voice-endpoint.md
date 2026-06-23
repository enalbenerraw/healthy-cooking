# Voice-log endpoint (iPhone → Cloud Run → Sheet)

Log a meal by voice from your phone when the laptop isn't open. An iOS Shortcut
dictates a sentence, POSTs the transcript to a small HTTP service on Google
Cloud Run, and the service reuses the tracker's callable cores
(`prepareLog` + `appendRows`) to parse it, look up USDA nutrition, and append a
row to the same Google Sheet the CLI writes to.

It is a thin network skin over `tracker/` — no new logging logic. Lives in the
`endpoint/` workspace (`endpoint/src/server.ts`).

## How it works

```
iPhone Shortcut
   │  "Hey Siri, log a meal" → Dictate Text
   │  POST /prepare  { transcript }      Authorization: Bearer <token>
   ▼
Cloud Run service (Node, scales to zero)
   ├─ prepareLog({kind:'text', transcript})   → Claude (parse) + FDC (nutrition)
   └─ returns { rows, summary }                (nothing written yet)
   ◀── phone shows the summary, you tap "Log"
   │  POST /commit   { rows }            Authorization: Bearer <token>
   ▼
   └─ appendRows(rows)                         → Google Sheet (keyless, via the
                                                 service account's own identity)
```

The two-step (`/prepare` then `/commit`) mirrors the CLI's `[y/n/edit]`: you see
what would be logged before anything is written. The rows ride back to the phone
between the two calls — the service keeps no session state, so it scales to zero
cleanly.

### Routes

| Method | Path       | Auth   | Body                          | Returns |
|--------|------------|--------|-------------------------------|---------|
| GET    | `/`        | none   | —                             | `{ ok, service }` (health check) |
| POST   | `/prepare` | Bearer | `{ "transcript": "..." }`     | `{ rows, misses, summary }` |
| POST   | `/commit`  | Bearer | `{ "rows": [...], "test"?: bool }` | `{ ok, rowsAppended, sheet, tab, target }` |

`null` nutrients (FDC misses) are surfaced in `summary`, never fabricated.

## Run it locally

```bash
# Needs ANTHROPIC_API_KEY + FDC_API_KEY (env/Keychain, as the CLI does) and
# SHEETS_ID / SHEETS_ID_TEST in .env, plus a token for this endpoint:
echo "LOG_ENDPOINT_TOKEN=$(openssl rand -hex 32)" >> .env

pnpm serve                       # listens on :8080 (PORT to override)

# In another shell — prepare, then commit to the TEST sheet:
TOKEN=$(grep LOG_ENDPOINT_TOKEN .env | cut -d= -f2)
curl -s localhost:8080/prepare -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"transcript":"two eggs and a banana"}'
# → copy the "rows" array into the next call:
curl -s localhost:8080/commit -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"rows":[ ...prepared rows... ], "test":true}'
```

`test:true` routes the write to `SHEETS_ID_TEST` — never the live sheet.

## Deploy to Cloud Run

The Google credential is **keyless**: the service runs *as* a service account
and writes to Sheets via Application Default Credentials (the same ADC path
`tracker/src/sheets.ts` already supports). No key file is created or stored.

Set your values once:

```bash
PROJECT=$(gcloud config get-value project)
REGION=us-central1
SA=voice-log
SA_EMAIL="$SA@$PROJECT.iam.gserviceaccount.com"
SHEETS_ID=...        # the live food-log spreadsheet id
```

**1. Enable the APIs** (Sheets is what the write needs; Run + Cloud Build for deploy):

```bash
gcloud services enable run.googleapis.com cloudbuild.googleapis.com \
  secretmanager.googleapis.com sheets.googleapis.com
```

**2. Create the runtime service account:**

```bash
gcloud iam service-accounts create "$SA" --display-name "voice-log endpoint"
```

**3. Share the Sheet with the service account** — this, not an IAM role, is what
grants data access. In the Google Sheet: **Share → add `$SA_EMAIL` as Editor**.
(Echo it if you need to copy it: `echo "$SA_EMAIL"`.)

**4. Store the three secrets** (the Anthropic + USDA keys have no keyless
equivalent, so they live in Secret Manager; the endpoint token too):

```bash
printf '%s' "$ANTHROPIC_API_KEY" | gcloud secrets create anthropic-api-key --data-file=-
printf '%s' "$FDC_API_KEY"       | gcloud secrets create fdc-api-key       --data-file=-
openssl rand -hex 32             | gcloud secrets create log-endpoint-token --data-file=-
# (save that token value — the iOS Shortcut needs the same string)
gcloud secrets versions access latest --secret=log-endpoint-token   # prints it

# Let the service account read them:
for S in anthropic-api-key fdc-api-key log-endpoint-token; do
  gcloud secrets add-iam-policy-binding "$S" \
    --member="serviceAccount:$SA_EMAIL" --role=roles/secretmanager.secretAccessor
done
```

**5. Let Cloud Build read the source.** A `--source` build runs as the Compute
Engine default service account, which on a fresh project lacks access to the
build's source bucket (you'll see a `storage.objects.get` 403 otherwise). Grant
it the builder role once:

```bash
PNUM=$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')
gcloud projects add-iam-policy-binding "$PROJECT" \
  --member="serviceAccount:$PNUM-compute@developer.gserviceaccount.com" \
  --role=roles/cloudbuild.builds.builder --condition=None
```

**6. Deploy** (builds from the root `Dockerfile`, which is pinned to a Node 22+
base — pnpm 11 needs `node:sqlite`). The service does its own bearer-token auth,
so ingress is public (`--allow-unauthenticated`) — the token is the gate:

```bash
gcloud run deploy voice-log \
  --source . \
  --region "$REGION" \
  --service-account "$SA_EMAIL" \
  --allow-unauthenticated \
  --set-env-vars "SHEETS_ID=$SHEETS_ID" \
  --set-secrets "ANTHROPIC_API_KEY=anthropic-api-key:latest,FDC_API_KEY=fdc-api-key:latest,LOG_ENDPOINT_TOKEN=log-endpoint-token:latest"
```

Grab the URL it prints (`https://voice-log-….run.app`) and smoke-test:

```bash
curl -s https://voice-log-….run.app/                       # {"ok":true,...}
curl -s https://voice-log-….run.app/prepare \
  -H "Authorization: Bearer <token>" -H 'Content-Type: application/json' \
  -d '{"transcript":"a banana"}'
```

## iOS Shortcut

1. **Dictate Text** → (it captures speech as text).
2. **Get Contents of URL** → `https://voice-log-….run.app/prepare`
   - Method `POST`, Header `Authorization` = `Bearer <token>`
   - Request Body `JSON`: `transcript` = (Dictated Text variable)
3. **Get Dictionary Value** `summary` from the response → **Show Alert** (or
   *Speak Text*) so you see what will be logged.
4. **If** you approve → **Get Contents of URL** → `…/commit`
   - Method `POST`, same `Authorization` header
   - Request Body `JSON`: `rows` = the `rows` value from the `/prepare` response
5. **Show Notification** with `rowsAppended` so you get a confirmation.

Trigger it with "Hey Siri, log a meal."

## Security notes

- The bearer token is the only gate (ingress is public). Use a long random one
  (`openssl rand -hex 32`) and treat it like a password; rotate by adding a new
  `log-endpoint-token` secret version and redeploying.
- Body size is capped (256 KB) and `/commit` rejects rows missing `timestamp` /
  `meal_type` / `item`, so a malformed call can't write junk.
- Cost is negligible: Cloud Run scales to zero; per-log cost is ~a fraction of a
  cent (one Haiku parse + free FDC lookups).

## Recipe-by-voice

Naming one of your library recipes works the same as on the CLI: say "I had my
lentil bowl and an apple" and the parser flags the recipe, logging it as one
composite row carrying the recipe's computed nutrition (FDC-summed, `fdc_id`
null) alongside the ad-hoc apple. An unrecognized name falls back to a plain FDC
lookup. The recipe library ships in the image (`COPY content/recipes` in the
`Dockerfile`); add or edit recipes under `content/recipes/` and redeploy to pick
them up.

## v1 limitations / next

- **No edit step.** The phone flow is review-then-commit (yes/no), not the CLI's
  `[y/n/edit]`. Re-dictate to correct a misparse.
```
