# The /app pages (browser client)

Four static, prerendered pages on the site — `/app`, `/app/log`, `/app/today`,
`/app/discover` — that are pure browser clients of the healthy-cooking API
(`endpoint/`, deployed on Cloud Run). Nothing here runs Node or touches a
local Keychain; every action is a `fetch()` from the browser to the API, so
these pages ship in the production build and work on any device with a
browser — phone or desktop, unlike the local-dev-only `/discover` page.

This is Phase 2 of the mobile/desktop architecture (Phase 1: the API itself;
Phase 3: a PWA manifest so the site installs to a phone's home screen).

## How it's wired

- `site/src/scripts/api.ts` — the client. Holds the API base URL + bearer
  token in `localStorage` (key `hc:settings`) and wraps every call
  (`prepareLog`, `commitLog`, `fetchToday`, `fetchDigest`, `discover`) with
  auth + JSON handling. Its response types are **local mirrors** of the
  endpoint's JSON contract, not imports from `tracker`/`discovery` — the
  client is deliberately isolated from the Node-only workspaces so nothing
  server-side leaks into the browser bundle.
- `site/src/styles/app.css` — shared form/card/button/table primitives for
  the four pages, imported globally (not component-scoped) since the pages
  share far more UI than they differ.
- Each page follows the same gate pattern: an `#gate` notice ("No API
  connection saved yet") is visible by default; a `<script>` checks
  `loadSettings()` on load and swaps to `#tool` if a connection is saved.
  A page with no settings is inert but never broken — this is the accepted
  v1 trade-off (see the security note below and `docs/voice-endpoint.md`).

## Setting it up

1. Deploy the API (`docs/voice-endpoint.md` → "Deploy to Cloud Run") and note
   its URL and `LOG_ENDPOINT_TOKEN`.
2. Visit `/app` on the site (or `http://localhost:4321/app` in `pnpm dev`),
   paste the base URL and token into the Connection card, **Test connection**,
   then **Save**. This is a one-time step per browser.
3. The three tools (`/app/log`, `/app/today`, `/app/discover`) work from then
   on, in that browser, until the token is cleared.

## What each page does

- **`/app/log`** — type or dictate (tap the mic on the mobile keyboard) what
  you ate, **Prepare** (`POST /prepare`, no write), review the parsed rows,
  **Log it** (`POST /commit`). No inline edit in v1 — same limitation as the
  iOS Shortcut; re-type to fix a misparse. A "test sheet" checkbox routes to
  `SHEETS_ID_TEST`.
- **`/app/today`** — two tabs: **Today** (`GET /today`, auto-loads) and
  **This week** (`GET /digest`, optional `YYYY-Www` input, defaults to the
  current week). Both render the same formatted text the CLI/MCP tools show
  rather than re-implementing the layout client-side.
- **`/app/discover`** — the same form as the dev-only `/discover` page
  (ingredients, proteins, dish type, site, web-search toggle), posting to
  `POST /discover` on the deployed API instead of running the pipeline
  in-process. Never writes to the inbox; saving a candidate is still
  `pnpm discover:normalize` or the MCP tool.

## Security note

The token lives in `localStorage`, readable by any script on the page's
origin. For a single-user tool this is an accepted v1 trade-off — see
`docs/voice-endpoint.md` → "Security notes" for the stricter v2 (Cloudflare
Access in front of both the site and the API, no token in the browser at
all).

## Verifying changes

There's no staging API, so exercising the full fetch flow against a live
Cloud Run instance from this machine isn't always available. `pnpm dev` +
a throwaway local HTTP server that echoes the same JSON shapes as
`endpoint/src/server.ts` (health, `/prepare`, `/commit`, `/today`, `/digest`,
`/discover`, with CORS for `http://localhost:4321`) is enough to exercise
every page's real fetch/render/error path end-to-end before shipping a UI
change here.
