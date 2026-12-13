# CLAUDE.md — conventions for this repo

Loaded into context for every Claude Code session in this repo. Read
[PROJECT.md](./PROJECT.md) for the full plan, architecture, and phased build
sequence — this file holds only the conventions.

## Current phase

**Phases 0–4 complete.** Site live at https://thedigitalwell.com via
Cloudflare Workers Static Assets, auto-deploys on push to `main`.
`@astrojs/cloudflare` adapter, `@astrojs/sitemap`, and allow-all
`robots.txt` all wired. See `docs/deploy.md` for the deploy shape.

Next: **Phase 5+ backlog** (no fixed sequencing). Done: `pnpm log --today`
summary ✅, HTML microdata extractor ✅ (`discovery/src/scrape.ts` — JSON-LD
fallback for Article-only sites), loveandlemons.com re-added to favorites
via that fallback ✅, weekly Sheet backup ✅ (`pnpm log:backup`),
at-a-glance Sheet dashboard ✅ (`pnpm log:dashboard` — daily totals +
per-meal kcal breakdown via live QUERY formulas), found
recipe write-ups ✅ (credit + link without reproduction; `found/` collection
renders a write-up + facts + source link, and `discover ... --found` routes
there — see `docs/found-recipes.md`). Site renamed to **Blane Warrene's
Healthy Cooking** (domain stays thedigitalwell.com). **Menus** section live ✅:
`menus` content collection + `/menus` pages render a week of meals (library
recipes and/or discovered links) with per-day nutrition vs daily targets;
hand-author from `content/_templates/menu.md`, or generate with the planner.
The menu-development **planner CLI is live** ✅ (`pnpm menu`): a voice/text focus
session → targets from stats → library-first selection (rotated for variety) →
live discovery gap-fill → FDC validation against tolerance bands → a
`published: false` draft in `content/menus/`. See `docs/menus.md` for the flow
and flags (`--text`/`--dry-run`/`--days`/`--yes`/`--slug`). `pnpm menu:targets`
still prints just the derived daily targets (explicit 2,400 kcal / 100 g P /
320 g C / 80 g F / 34 g fiber; tune in `planner/src/targets.config.ts`).
Household composition, dietary constraints, and the 5-day prep-day framework
(not encoded in `targets.config.ts`) live in `docs/household-profile.md` —
read it before any menu-planning task.
The **weekly digest is live** ✅ (`pnpm --filter planner digest`): a read-only
summary of an ISO week's log — per-day totals, per-logged-day averages vs the
profile's targets, a per-meal kcal split, and an FDC-miss floor note — written
to `data/digests/<ISO-week>.md` (the digest sibling of `log:backup`'s CSV; not
rendered on the site). Defaults to the current week; `--week <YYYY-Www>`
backfills a past week, `--dry-run` previews, `--test` reads `SHEETS_ID_TEST`.
It lives in the **planner** workspace, not `pnpm log`, because it's the one
command that needs both the log (tracker) and the targets (planner) — and
`planner` already depends on `tracker`, so siting it here avoids a dependency
cycle. Engine: `tracker/src/digest.ts` (`weeklyDigest` + `formatDigestMarkdown`,
targets-agnostic); the `digest` subcommand in `planner/src/cli.ts` supplies
`computeTargets(profile)`.
**Discovery yield:** an ingredient-targeted `WebSearchSource` is now live ✅ —
it uses Claude's `web_search` tool (reuses `ANTHROPIC_API_KEY`, no new secret;
~$0.01/search) to find recipe pages *for the focus ingredients*, then chains
ahead of the sitemap-order `FavoriteSitesSource` via `mergeSources` (web hits
first, deduped, same extract+rank pipeline). The **planner** gap-fill uses the
chained source by default, so non-library slots now draw on targeted results
instead of stubbing out; the **`pnpm discover`** CLI gates it behind `--web`
(off by default to avoid surprise cost). See `docs/discovery.md` (`--web`
section + cost). Tune the per-run search cap (`MAX_SEARCHES`) in
`discovery/src/sources/websearch.ts`.
The **LLM prose-extraction path is live** ✅ — a third extractor rung
(`discovery/src/prose.ts`, `proseExtractRecipe`) after JSON-LD and microdata:
for sites with no structured data at all (free-form prose), Claude Haiku reads
the page text and pulls out the ingredient list (facts only — no method;
`RecipeCandidate` has no instructions field). It's **opt-in per site** via
`prose: true` in `sites.ts` (the per-page LLM call costs money), and fires only
when both structured extractors return 0. Output marks `via prose (LLM)`.
**brianlagerstrom is re-added** to `FAVORITE_SITES` on this path (verified
end-to-end: key-lime-pie → 17 ingredients with gram weights).
**foodnetwork is re-added** ✅ — its blocker was never extraction (pages carry
clean Recipe JSON-LD) but an HTTP 403 from a header-fingerprinting WAF. A new
per-site `browserHeaders: true` opt-in (`sites.ts`) sends a full Chrome header
set from `fetch.ts` on every fetch to that host, which the WAF passes; robots.txt
is still honored (our UA token sits in the allow-all `*` group, and `/recipes/`
is permitted there). Its sub-sitemaps are gzipped (`.xml.gz`, served as
`application/gzip` with no `Content-Encoding`), so `fetch.ts` now gunzips any
body whose raw bytes carry the gzip magic `1f 8b`. Verified end-to-end:
sitemap-walk → recipe pages → ingredient lists, protein filter dropping
beef/pork.
The **agent-layer refactor (PR1) is live** ✅ — the tracker's log commands are
now I/O-free callable cores (`tracker/src/log-core.ts`: `prepareLog` builds rows
but never writes/prints/records; `summarizeDay` backs `--today`), with `cli.ts`
a thin wrapper. Built so MCP tools *and* HTTP callers reuse one core; deps are
injectable for testing.
The **iPhone voice-log endpoint is live** ✅ — `endpoint/` workspace
(`endpoint/src/server.ts`): a `node:http` skin over those cores. `POST /prepare`
parses a dictated transcript (Claude + FDC) → returns rows; `POST /commit`
appends to the Sheet. Bearer auth, two-step prepare/commit, stateless. Deploys
to **Google Cloud Run** (keyless Sheets write via the runtime service account's
ADC — no key file; Anthropic/FDC keys in Secret Manager). Build from the root
`Dockerfile`; `pnpm serve` runs it locally. Runbook + iOS Shortcut:
`docs/voice-endpoint.md`.
The **conversational agent layer is complete** ✅ — the local stdio **MCP server**
(`agent/` workspace, registered in `.mcp.json`) exposes **nine tools** over the
same cores: read-only `today_summary`, `recipe_nutrition`, `weekly_digest`,
`discover_recipes`; writes (host-approval-gated) `prepare_meal_log`,
`prepare_recipe_log`, `commit_log`, `normalize_inbox`, `save_to_inbox`. Logging
and discovery are both two-step (prepare→commit, discover→save) mirroring the
CLI's `[y/n/edit]`. PR3b extracted the callable `runDiscover` core
(`discovery/src/discover-core.ts`); the discover CLI is now a thin wrapper over
it. See `docs/agent.md`.
The **local-dev discovery UI is live** ✅ — a form at `/discover`
(`site/src/pages/discover.astro`) over the same `runDiscover` core, gated
behind `import.meta.env.DEV` (Node-only pipeline; eliminated from the prod
Worker bundle, public URL shows a "runs locally" note). See `docs/discovery.md`.
**Discovery relevance floor + auto-save are live** ✅ — `runDiscover` drops kept
candidates scoring below `DEFAULT_MIN_SCORE` (35; ≈ a third of the query
ingredients covered), applied in `rankCandidates` only when the query carries
ingredients (no-ingredient browse is unaffected). Both the CLI and the MCP
`discover_recipes` tool inherit it. CLI `--min-score <n>` overrides (`0`
disables); CLI `--auto-save <n>` writes candidates scoring `>= n` straight to
the inbox without `--save` or the prompt. See `docs/discovery.md`.
**Adapt-on-save provenance linter is live** ✅ — `pnpm discover:check-provenance`
confirms a published `adapted`/`found` recipe's write-up is original, not a
near-copy of its source (free placeholder check, then a live re-fetch +
Haiku wording-similarity judgment). Wired into the `pre-push` hook, scoped
to files that changed in the push. See `docs/discovery.md` ("Provenance
check"). The homepage's Gamma iframe is also gone — replaced with a
self-hosted, in-repo `<Slideshow />` (`site/src/data/slides.ts`,
`site/src/components/`).
**Mobile/desktop app-shell Phase 1 is live** ✅ — the Cloud Run service
(`endpoint/`, formerly voice-log-only) is widened into a general API: `GET
/today` (`summarizeDay`), `GET /digest` (`weeklyDigest` + `planner`'s
`computeTargets`), and `POST /discover` (`runDiscover`) join the existing
`/prepare`/`/commit`, all thin skins over the same callable cores, all
Bearer-gated. CORS (`ALLOWED_ORIGINS` in `endpoint/src/server.ts`) allows
browser calls from `thedigitalwell.com` and `localhost:4321`, since the next
phases are browser clients rather than the iOS Shortcut. `endpoint/`
now depends on `planner` and `discovery` (no cycle: neither depends on
`endpoint`); the `Dockerfile` copies both into the image. See
`docs/voice-endpoint.md`.
**Phase 2 is live** ✅ — four static, prerendered pages (`/app`, `/app/log`,
`/app/today`, `/app/discover`) are pure browser clients of that API: no Node,
no local Keychain, just `fetch()`, so unlike the dev-only `/discover` page
these ship to production and work on any phone or desktop browser. The client
(`site/src/scripts/api.ts`) holds the API base URL + bearer token in
`localStorage` and defines its own local response types rather than importing
from `tracker`/`discovery`, keeping the browser bundle isolated from
Node-only code (confirmed via `pnpm --filter site build`: the client chunk is
~1.4 kB). `/app/log` mirrors the CLI's review-then-commit flow (no inline
edit, same as the iOS Shortcut); `/app/today` renders the same formatted text
as the CLI's `--today`/digest output rather than re-implementing the layout;
`/app/discover` mirrors the dev-only page's form against the deployed API.
See `docs/app.md`.
Remaining: **Phase 3** — a PWA manifest so the site installs to a phone's
home screen; per-user favorite-sites remains open separately.
**Paprika bulk import is live** ✅ — `pnpm import:paprika <export.paprikarecipes>`
(`discovery/src/paprika.ts` + `discovery/src/import-paprika.ts`) reuses
`normalizeProse` (the same Haiku ingredient-normalizer behind
`discover:normalize`) to bulk-import a Paprika 3 library export: recipes
with a source URL land in `content/recipes/found/` (no reproduced
directions, same no-reproduction rule); recipes with none land in
`content/recipes/original/` (Paprika's own directions/notes carried into
the body). Everything writes `published: false`. See `docs/discovery.md`
("Importing from Paprika").

## Working with the site

- `pnpm dev` — Astro dev server (HMR for content + components)
- `pnpm build` — static build into `site/dist/`
- `pnpm check` — TypeScript + Astro type-check
- `pnpm changelog` — regenerate `site/src/data/changelog.json` from `git log`
  (commits grouped by date), which the public `/changelog` page renders (linked
  in the footer). A committed artifact like the recipe cards, not built from git
  at deploy time (Cloudflare/CI checkouts don't guarantee full history). Run it
  before a push so the page reflects the latest commits; it won't include the
  commit that runs it until the next regen. Commits that touch **only**
  `changelog.json` (the "Regenerate changelog" commits) are skipped by the
  generator, so they never appear as entries. A **`pre-push` git hook**
  (`scripts/hooks/pre-push`, enabled via `git config core.hooksPath
  scripts/hooks`) regenerates and **aborts the push if the artifact was stale**,
  so it can't drift again; `pnpm changelog:check` is the same check (no write),
  and `git push --no-verify` bypasses it. Fresh clones need the one-time
  `core.hooksPath` setup (see `docs/deploy.md`).
- `pnpm recipe:cards` — (re)generate the branded 1200×630 social-share card
  for every **published** recipe into `site/public/images/recipes/<slug>-card.png`
  (matches the site-wide `social-card.png`). Requires ImageMagick locally;
  cards are committed and served statically, so re-run after publishing a
  recipe or changing its title, else its `og:image` 404s. Recipe pages fall
  back to this card unless the recipe ships a local dish photo (`image:`
  starting with `/`).
- Adding content: copy a file from `/content/_templates/` into the
  appropriate collection dir, fill the frontmatter, write the body.
  Reminder: frontmatter `ingredients:` is logging data and does NOT render;
  the markdown **body** is what the site shows, so a published recipe needs
  body content. For an `original` recipe saved with frontmatter only,
  `pnpm recipe:draft <slug>` AI-drafts a body + polished title/summary
  (empty-body + original-only; `[y/n/edit]` review) — see
  `docs/recipe-logging.md`.
- A bad frontmatter fails the build (Zod). That's intentional.
- In `.astro` templates, never end a line with a word and start the next line
  with an inline tag (`see\n<code>`). Astro 7's HTML compression drops that
  line break without leaving a space, gluing the word to the tag. Keep the
  word on the tag's line (`\n(see <code>`).
- New dependency versions must clear pnpm's `minimumReleaseAge` (one day).
  Never let `pnpm add` write `minimumReleaseAgeExclude` entries; pin the
  newest version that clears the window instead.

## Working with the tracker

- `pnpm log --help` — usage
- `pnpm log --dry-run --text "..."` — parse + FDC lookup, no Sheets call
- `pnpm log --test --text "..."` — writes to `SHEETS_ID_TEST`
- `pnpm log` — default: voice → parse → FDC → confirm → `SHEETS_ID`.
  **Recipe references:** the parser is offered the recipe library
  (`listRecipes()`), so a spoken food that names one of your recipes
  ("I had my lentil bowl and an apple") is flagged with a `recipe_slug` and
  logged as one composite row carrying the recipe's computed nutrition
  (`computeRecipeNutrition` × servings, `fdc_id` null) instead of an FDC
  guess. Mixes freely with ad-hoc foods; an unvalidated slug falls back to a
  plain FDC lookup. This is the natural-language counterpart to the explicit
  `--recipe <slug>` flag (which still explodes a recipe into per-ingredient
  rows). Row builder: `buildRecipeRow` in `tracker/src/nutrition.ts`.
- `pnpm log --date <YYYY-MM-DD>` — backdate the entry to catch up on a
  missed meal. The row is anchored at noon local on that day so it buckets
  onto the right calendar date in `--today`/summaries (must be today or
  earlier). Composes with `--text`/`--recipe`/`--dry-run`/`--test`/`--yes`;
  rejected with the read-only `--today`/`--backup` modes.
- `pnpm log --today` — read-only summary of today's local-day totals
  (kcal + macros, grouped by meal type). Add `--test` to read the test
  sheet. FDC-miss rows count as 0 and are flagged, never fabricated.
- `pnpm log:backup` (or `pnpm log --backup`) — read-only export of the
  whole live sheet to `$HC_BACKUP_DIR/<ISO-week>.csv` (e.g.
  `2026-W23.csv`), in the private `healthy-cooking-data` repo, never this one. Full snapshot per week, committed for versioned
  history. `--backup --dry-run` previews without writing. Runs
  automatically every Sunday 23:00 local via a `launchd` LaunchAgent
  (commit-only, no push) — see `docs/backup-schedule.md`.
- `pnpm log:dashboard` (or `pnpm log --dashboard`) — install/refresh an
  at-a-glance `Dashboard` tab in the sheet: daily totals (kcal + macros)
  and a per-day-per-meal calorie breakdown, driven by live `QUERY`
  formulas. Non-destructive to the log (only the `Dashboard` tab is
  written) and idempotent — clears + rewrites each run, so it also repairs
  a renamed log tab. `--dashboard --dry-run` previews the formulas;
  `--dashboard --test` builds on `SHEETS_ID_TEST`. Day bucketing uses the
  UTC date of the timestamp (caveat + the timezone-aware tweak point are in
  `docs/google-sheets-setup.md`; formula builders live in
  `tracker/src/dashboard.ts`).
- `pnpm log:recipe <slug>` — load `content/recipes/<collection>/<slug>.md`
  (searches `original`, `adapted`, and `found`; slug must be unique across
  them) and use its `ingredients` frontmatter directly (exact grams, no AI
  estimation). Same `--test` / `--dry-run` / `--yes` flags apply.
  Create new recipes from `content/_templates/recipe.md`. End-user how-to:
  `docs/recipe-logging.md` (build a top-10 of go-to meals, log by slug).
  Convention: grams in `ingredients:` represent a single serving — `log:recipe`
  logs the recipe as one meal; edit at the `[y/n/edit]` step if you
  ate more than one serving. `pnpm log:recipe <slug> --nutrition` is the
  read-only variant: it sums FDC lookups across the recipe's ingredients and
  prints per-serving macros without recording, parsing, or writing (misses
  flagged, never fabricated; engine in `tracker/src/nutrition.ts`). Every recipe in any subcollection
  (`original`, `adapted`, `found`) must include `meal_type` and at
  least one structured ingredient; the schema enforces this so the
  whole library stays loggable.
- `pnpm --filter tracker check` — TypeScript check
- First-time setup: `bash scripts/setup-secrets.sh` (stores keys in
  Keychain), then `bash scripts/setup-whisper.sh` (builds whisper.cpp).
  For Google Sheets specifically, follow `docs/google-sheets-setup.md` —
  it documents two interchangeable auth paths (gcloud user ADC vs
  service-account key in Keychain).
- Required Anthropic + USDA secrets: `ANTHROPIC_API_KEY`, `FDC_API_KEY`
  resolve env var → Keychain → error. Keychain services:
  `healthy-cooking/anthropic`, `healthy-cooking/fdc`. When adding a new
  secret, update `KEYCHAIN_SERVICE` in `tracker/src/config.ts` and add
  a prompt step in `scripts/setup-secrets.sh`.
- Google Sheets auth resolves: `GOOGLE_SHEETS_CREDENTIALS_JSON` env or
  Keychain (service account) → Application Default Credentials (user OAuth
  via `gcloud auth application-default login`). If both are set up, the
  service account wins. The `sheets.ts` module catches the
  "Could not load the default credentials" error and rewrites it to point
  at both setup scripts.
- Required non-secret env (in `.env`): `SHEETS_ID`, optionally
  `SHEETS_ID_TEST` and `SHEETS_TAB`.
- **SDK auto-env-read gotcha:** Any SDK that "auto-reads from env" silently
  bypasses the Keychain fallback. Always pass secrets explicitly:
  `new Anthropic({ apiKey: requireEnv('ANTHROPIC_API_KEY') })`,
  `new GoogleAuth({ credentials: JSON.parse(requireEnv(...)) })`.
- Model: **`claude-haiku-4-5`** (bare alias — do not append a date suffix).
- Structured output: **always** via `client.messages.parse()` + Zod's
  `zodOutputFormat` (`@anthropic-ai/sdk/helpers/zod`). Do not regress to
  raw tool-use forcing — `messages.parse()` validates against the schema
  and returns `parsed_output` typed.
- Nutrition rule: if FDC returns no match, write `null` to the row, never
  guess. Log the miss for the user to fix manually.
- USDA match selection (`tracker/src/fdc.ts` `chooseFood`,
  `tracker/src/fdc-select.ts`): `lookupFood` searches FDC (25 results), then
  Claude Haiku picks one candidate id or "none", constrained by an enum of the
  returned ids, so it selects USDA data and never invents it. "none" is a miss
  (null row). If selection fails or times out (15 s), the word-overlap scorer
  `pickBestMatch` decides. Only settled answers are cached (`fdc-v2`): a
  fallback pick or a "none" is retried next time. Word overlap alone picked
  "Salad dressing, coleslaw" for potato salad; don't reinstate it as the
  primary path. With "none", Haiku also names what USDA likely calls the food
  ("Milk, whole"), and `lookupFood` retries once with that name, as a quoted
  phrase and as plain words in parallel,
  because the relevance search buries some plain foods ("whole milk" returns
  25 cheeses and yogurts). Searches are POSTs with a JSON body: as GETs, USDA
  rejects about half of quoted queries with a bare nginx 400.
  Cooked vs raw: the meal parser names grains, pasta, oats, legumes, meat,
  and fish as eaten ("cooked brown rice"), and the selector treats raw/dry
  and cooked entries as different foods. A name with no state (a recipe
  ingredient) gets the raw/dry entry, which matches recipe amounts.
  Meal items and recipe ingredients are looked up concurrently;
  cache writes go through `setCacheEntry` (queued, atomic).
  **Bread stand-in (user decision 2026-12-13):** a bread USDA has no
  match for (`isBreadQuery`) logs as whole-wheat bread (`BREAD_STAND_IN`)
  instead of a miss, with `(stand-in for "...")` appended to the FDC
  description so the swap stays visible. It's the one sanctioned exception
  to the null-on-miss rule; don't extend it without asking.

## Repo layout (planned — see PROJECT.md §5 for the full tree)

- `/content` — markdown source of truth (articles, research, recipes)
- `/site` — Astro static site (Phase 1)
- `/tracker` — CLI food logger (Phase 2+)
- `/discovery` — CLI recipe discovery (Phase 3.5; saves prose drafts to
  `/discovery/inbox/`, then a normalize step promotes them to
  `/content/recipes/adapted/` once structured ingredients are filled in)
- `/packages/shared` — TypeScript types shared across workspaces
- `/scripts` — setup scripts (whisper.cpp, etc.)

## Conventions

**Publishing.** Never flip a content file from `published: false` to
`published: true` without explicit user confirmation.

**Food log.** Never write to the real Google Sheet from a test run. Use
`--dry-run`, or read `SHEETS_ID_TEST` from `.env` for non-production writes.

**Nutrition data.** USDA FoodData Central (api.nal.usda.gov/fdc) is the only
authoritative source. Do not let an LLM invent macros — if an FDC lookup
fails or is ambiguous, surface that to the user; do not fabricate values.

**Citations.** Anything not original (research, adapted recipes, found
recipes) requires a populated `source:` block in its frontmatter (author, url,
license) before it can be published.

**Found recipes.** A `found` recipe credits + links a source without
reproducing it: the page renders your write-up, the structured ingredient
list (facts), optional photo/rating, and a prominent source link — never the
method (no instructions field exists; `source.url` is required). Create by
hand from `content/_templates/recipe-found.md`, or via discovery with
`pnpm discover ... --save --found` then `pnpm discover:normalize <slug>`
(writes to `content/recipes/found/` with a write-up scaffold + blank summary;
the source's description is intentionally NOT carried into a found summary).
See `docs/found-recipes.md`.

**Discovery drafts.** Discovery is two-stage (full how-to:
`docs/discovery.md` — favorite-site crawl, ranking, options, manners):
- `pnpm discover ... --save` writes selected candidates to
  `/discovery/inbox/<slug>.md` with raw `ingredients_prose:` carry-through
  and `published: false`. The Astro schema doesn't apply to inbox files.
- `pnpm discover:normalize <slug>` reads the inbox file, asks Claude
  Haiku to convert prose lines into structured `{name, qty, unit, grams}`
  rows (per single serving, scaled from `recipe_yield`) plus a
  `meal_type`, presents a `[y/n/edit]` review (same pattern as the
  tracker), then writes `/content/recipes/adapted/<slug>.md` and deletes
  the inbox file. With no slug arg, lists available inbox slugs.

Provenance lives in the adapted file's `ingredients_prose:` (the raw
imported lines) and `normalize_skipped:` (skipped seasonings/garnishes
with AI reasons). Astro's Zod strips those silently — they survive in
the file for audit but don't render. Never republish the source's prose
verbatim; ingredient lists (facts) are fine. Respect `robots.txt` and
per-host rate limits when fetching; cache by URL with a TTL.

**Protein preferences (user-specific).** When suggesting, discovering, or
adapting recipes:
- Focus on chicken and seafood.
- Exclude beef and pork.
- User likes vegetarian dishes including tofu; propose plant-based protein
  substitutes (tofu, tempeh, legumes, seitan) alongside or instead of
  chicken/seafood when adapting recipes that traditionally use beef or pork.
- For the tracker (food logging), just log what was actually eaten — no
  filtering or substitution.

## Toolchain

- Node 20+ (Node 26 in use locally)
- pnpm workspaces
- TypeScript across `tracker` and `site`
- Astro (Phase 1)
- whisper.cpp for local speech-to-text (Phase 2)
- USDA FoodData Central + Google Sheets (Phase 2/3)
- Anthropic API (Claude Haiku) for meal parsing (Phase 2)
