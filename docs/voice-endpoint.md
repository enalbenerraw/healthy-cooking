# The healthy-cooking API (Cloud Run)

A small HTTP service on Google Cloud Run that's a thin network skin over the
tracker/discovery/planner callable cores — no logging, summarizing, or
discovery logic lives in the endpoint itself. It backs two clients: the
original iPhone voice-log Shortcut (below), and the site's `/app` pages
(browser calls, CORS-gated — see "Widened API" below).

Lives in the `endpoint/` workspace (`endpoint/src/server.ts`).

**Live URL:** `https://voice-log-<project-number>.us-central1.run.app` (Cloud Run
service `voice-log`, project `project-768f45c5-fd2e-46eb-8d3`, region
`us-central1`). Redeploy with the same `gcloud run deploy voice-log --source .`
command in "Deploy to Cloud Run" below — it carries forward the existing env
vars/secrets/service-account config, so no flags need to change for a normal
code update. `SHEETS_ID` and `SHEETS_ID_TEST` are both set as plain env vars
on the service (the latter added when the API was widened past voice-only —
see "Widened API" above), so `?test=true` / `"test": true` work against the
live deployment, not just locally.

## Voice logging (iPhone → Cloud Run → Sheet)

Log a meal by voice from your phone when the laptop isn't open. An iOS Shortcut
dictates a sentence, POSTs the transcript to the service, and the service
reuses the tracker's callable cores (`prepareLog` + `appendRows`) to parse it,
look up USDA nutrition, and append a row to the same Google Sheet the CLI
writes to.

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

| Method | Path        | Auth   | Body / query                             | Returns |
|--------|-------------|--------|-------------------------------------------|---------|
| GET    | `/`         | none   | —                                          | `{ ok, service }` (health check) |
| POST   | `/prepare`  | Bearer | `{ "transcript": "..." }`                  | `{ rows, misses, summary }` |
| POST   | `/commit`   | Bearer | `{ "rows": [...], "test"?: bool }`          | `{ ok, rowsAppended, sheet, tab, target }` |
| GET    | `/today`    | Bearer | `?test=true` (optional)                    | `{ date, rows, totals, targets, text }` |
| GET    | `/digest`   | Bearer | `?week=YYYY-Www&test=true` (both optional) | `{ digest, markdown }` |
| POST   | `/discover` | Bearer | `DiscoverInput` (see `discovery/discover-core.ts`) | `DiscoverResult` |

`null` nutrients (FDC misses) are surfaced in `summary`/`text`, never fabricated.
`/today` and `/digest` are read-only. `/discover` never writes to the inbox —
saving a candidate is still a separate step (`pnpm discover:normalize`, or a
future `/app` "save" action).

## Widened API: /today, /digest, /discover

These three routes exist so the site's `/app` pages (Phase 2 of the
architecture) can read today's log, read a weekly digest, and run recipe
discovery — the same three things the CLI and MCP tools already do — from a
browser on any device, not just the CLI's machine.

- **`GET /today`** — thin skin over `tracker/log-core`'s `summarizeDay`, plus
  `computeTargets(profile).targets`. `rows` holds only the local day's rows
  (not the whole log), `totals` is `sumTotals` over them, and `date` is that
  day as `YYYY-MM-DD`. "Local" is the container's clock: the `Dockerfile` sets
  `TZ=America/New_York`, so the day rolls over at local midnight, not UTC.
- **`GET /digest`** — thin skin over `tracker/digest`'s `weeklyDigest` +
  `planner/targets`'s `computeTargets(profile)`. `week` defaults to the
  current ISO week (`YYYY-Www`); a malformed value 400s before touching the
  Sheet.
- **`POST /discover`** — thin skin over `discovery/discover-core`'s
  `runDiscover`. Progress lines are dropped (the caller gets the final
  `DiscoverResult` only); this is the same trade-off the dev-only
  `/discover` Astro page already makes. A `web: true` search run can take
  tens of seconds — the Cloud Run request timeout must stay comfortably
  above that (default 300s is fine; don't lower it).

### CORS

Browser calls from the site's `/app` pages are cross-origin (the pages are
served by Cloudflare, the API by Cloud Run), so the service reflects an
allow-list of origins via `applyCors` in `server.ts`:

```
https://thedigitalwell.com
http://localhost:4321   # pnpm dev
```

The iOS Shortcut and `curl` aren't browsers, so CORS never applies to them —
only fetches made from inside a page are subject to it. Add an origin to
`ALLOWED_ORIGINS` in `server.ts` before pointing a new client at the API from
a browser context.

## Public parse route (App Store app)

`POST /public/prepare` is the free App Store app's parse. The app never calls
Cloud Run directly: a Cloudflare Worker checks Apple App Attest and a daily cap
of 6 meals per device, then forwards here with `PUBLIC_PARSE_TOKEN`.

| | `/prepare` (personal) | `/public/prepare` (App Store) |
|---|---|---|
| Token | `LOG_ENDPOINT_TOKEN` | `PUBLIC_PARSE_TOKEN`, held only by the Worker |
| Recipes offered to the parser | all | `published: true` only; an unpublished slug can't load |
| Transcript limit | body size only | 500 characters |
| Response | rows, misses, summary | rows, misses |
| Writes | none (commit is separate) | none, and no commit route: logs stay on the phone |

Neither token opens the other's routes. With `PUBLIC_PARSE_TOKEN` unset (the
default locally) the route doesn't exist and returns 404.

Enable it on Cloud Run once:

```bash
openssl rand -hex 32 | gcloud secrets create public-parse-token --data-file=-
gcloud secrets add-iam-policy-binding public-parse-token \
  --member="serviceAccount:$SA_EMAIL" --role=roles/secretmanager.secretAccessor
gcloud run deploy voice-log --source . --region us-central1 \
  --update-secrets PUBLIC_PARSE_TOKEN=public-parse-token:latest
```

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
- CORS (`ALLOWED_ORIGINS` in `server.ts`) restricts which *browser* origins can
  call the API — it is not an auth mechanism, and doesn't apply to the iOS
  Shortcut or `curl`. The bearer token is still the only real gate.
- The `/app` pages store the token in the browser's `localStorage`, which is
  an accepted v1 trade-off for a single-user tool (see the architecture
  review). A stricter v2 replaces it with Cloudflare Access in front of both
  `thedigitalwell.com/app/*` and the Cloud Run URL — no token in the browser
  at all.
- Body size is capped (256 KB) and `/commit` rejects rows missing `timestamp` /
  `meal_type` / `item`, so a malformed call can't write junk.
- Cost is negligible: Cloud Run scales to zero; per-log cost is ~a fraction of a
  cent (one Haiku parse + free FDC lookups). A `/discover` call with `web: true`
  costs ~$0.01/search (Anthropic web search), same as the CLI's `--web` flag.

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
- **`/discover` has no save step.** It returns ranked candidates only; saving
  one to the inbox is still `pnpm discover ... --save` or the MCP tool.
- **No PWA manifest yet.** The `/app` pages (see `docs/app.md`) work in any
  mobile/desktop browser but don't install to a home screen yet — that's
  Phase 3 of the mobile/desktop architecture.

