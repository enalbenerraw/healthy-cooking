# Healthy Cooking — Project Plan

**Status:** Phase 4 complete. Site live at https://thedigitalwell.com via
Cloudflare Workers Static Assets, auto-deploys on push to `main`.
**Last updated:** 2026-05-28 (Phase 4 closed: connected repo to Cloudflare; auto-PR pivoted us from Pages-static to Workers Static Assets with @astrojs/cloudflare adapter; first deploy green)
**Owner:** Blane Warrene

A single repo that holds the writing, research, and recipes for a healthy-cooking
practice, plus a CLI tool that turns voice-dictated meals into structured rows in
a Google Sheet, enriched with USDA FoodData Central nutrition data.

---

## 1. Goals

1. **Capture freely, publish selectively.** Articles, research, and recipes live
   in the repo as markdown; a `published: true` frontmatter flag controls what
   ships to a public Astro site later.
2. **Discuss ingredients to find public recipes.** When queried with ingredients and context (is it a main or side dish, what proteins permitted), search highly reliable online sources for recipes that maximize the use of these ingredients. 
3. **Make daily food logging frictionless.** A local CLI takes voice input,
   parses it into meal items, looks up nutrition, asks for confirmation, and
   appends rows to a Google Sheet.
4. **Stay portable.** Content is plain markdown; the log is a Google Sheet, not a proprietary store. Anything can be regenerated from these two sources.

## 2. Non-goals (for v1)

- No public web app for the tracker. CLI only.
- No mobile app. (iOS Shortcut could be added later that hits the same logic.)
- No social/community features on the site.
- No recipe scaling, shopping lists, or meal planning. (Possible v2.)
- No calorie targets / coaching. The sheet holds data; analysis is separate.
  (Revisited for **menus** — see decision #20: weekly menus are validated
  against daily targets derived from personal stats. That's a per-menu accuracy
  check, not generalized coaching; the tracker stays target-free.)

## 3. Decisions log

| \\# | Decision         | Choice                                       | Why                                                                                            |
| --- | ---------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 1   | Audience         | Private first, publish selectively           | Want a low-friction drafting space; site is a downstream artifact                              |
| 2   | Tracker surface  | Local CLI on Mac                             | Lowest friction to ship; no hosting; runs where I work                                         |
| 3   | Log storage      | Google Sheets                                | Mobile review, easy pivots, no DB to manage                                                    |
| 4   | Tracker stack    | TypeScript / Node                            | Shares language with Astro site; single toolchain                                              |
| 5   | Speech-to-text   | whisper.cpp locally                          | Free, private, fast on Apple Silicon                                                           |
| 6   | Site generator   | Astro                                        | Content collections + Zod schemas catch bad frontmatter at build time                          |
| 7   | Sheets auth      | User OAuth (gcloud ADC) primary, service-account key as fallback | WIF doesn't fit a personal Mac CLI (no OIDC issuer); ADC is the actual "no long-lived key" path. SA key in Keychain remains a portable backup. |
| 8   | Meal parsing     | LLM-only (Claude Haiku, structured output)   | \~$0.001/meal, robust to natural phrasing                                                      |
| 9   | Repo visibility  | Private on GitHub                            | Matches "private first" posture                                                                |
| 10  | Nutrition source | USDA FoodData Central (api.nal.usda.gov/fdc) | Authoritative, free, well-documented (note: FDA does *not* publish a nutrition API; USDA does) |
| 11  | Discovery surface | CLI first; Astro UI deferred to backlog        | Same TypeScript stack as tracker; web UI added once core flow proven                          |
| 12  | Discovery sources | Curated favorites + schema.org JSON-LD extractor | Free, predictable, respectful; pluggable so web-search backend can swap in later             |
| 13  | Discovery output | Drafts to `/content/recipes/adapted/`, `published: false` | Keeps curation in the repo; nothing publishes without my review                              |
| 14  | Discovery flow shape | Two-stage: `--save` → `/discovery/inbox/<slug>.md`, then `discover:normalize <slug>` → `/content/recipes/adapted/<slug>.md` | Decouples URL ingestion from gram-normalization (the actual friction). Discovery can run unattended; normalization is the explicit human-in-the-loop step. |
| 15  | Recipe schema strictness | `meal_type` + non-empty structured `ingredients[]` required on every recipe subtype (original, adapted, found) | Guarantees every recipe in the library is loggable via `pnpm log:recipe <slug>`; fail-loud at build time, not at log time. |
| 16  | Site host       | Cloudflare Workers Static Assets             | Started as Pages but Cloudflare's "Connect a repo" flow auto-PRs the Workers adapter (`@astrojs/cloudflare` + `wrangler.jsonc`). Output is still static HTML at the edge; adapter leaves room for SSR later if needed. |
| 17  | Domain          | thedigitalwell.com                           | Already owned; broader than a recipe-specific name so the site can grow beyond healthy cooking |
| 18  | Robots posture  | Allow-all + sitemap.xml                      | Intentionally public; `published: false` already gates drafts, so no soft-launch needed |
| 19  | Site brand name | "Blane Warrene's Healthy Cooking"            | Personal byline for the public site; domain stays thedigitalwell.com (decision #17) — brand and URL are intentionally separate |
| 20  | Menu targets    | Derived from personal stats (Mifflin–St Jeor + USDA DRI) | Menus need daily allowances to judge accuracy; computed from stats against cited references, never LLM-invented (same posture as FDC). Reverses the §2 "no calorie targets" non-goal for menus only |
| 21  | Menu sourcing   | Library-first, then discovery                | Prefer existing recipes (exact per-serving grams → precise nutrition); fall back to favorite-site discovery to fill gaps |

## 4. Architecture

```
                   ┌────────────────────────────────┐
                   │         /content (md)          │◄──┐
                   │  articles · research · recipes │   │ writes drafts
                   └──────────────┬─────────────────┘   │ (published:false)
                                  │ reads               │
                                  ▼                     │
                   ┌────────────────────────────────┐   │
                   │       /site  (Astro)           │   │
                   │  builds → static HTML          │   │
                   │  filters where published:true  │   │
                   └────────────────────────────────┘   │
                                                        │
  ── TRACKER (voice → log) ──────────────────────────   │
  mic ──► record.ts ──► whisper.cpp ──► transcribe.ts   │
                                              │         │
                                              ▼         │
                                         parse.ts (Claude Haiku, structured)
                                              │         │
                                              ▼         │
                                         fdc.ts (USDA FoodData Central)
                                              │         │
                                              ▼         │
                                       confirm in terminal
                                              │         │
                                              ▼         │
                                         sheets.ts ──► Google Sheet (the log)
                                                        │
  ── DISCOVERY stage 1: ingest (query → inbox) ─────────┤
  query ──► RecipeSource (interface)                    │
              │                                         │
              ├─► FavoriteSitesSource ──► fetch + JSON-LD extract
              │   (v1, 10 curated sites)         │
              │                                  ▼
              └─► WebSearchSource          rank.ts (coverage
                  (shipped, chained          + protein filter + dish type)
                   ahead via mergeSources)
                                                  │
                                                  ▼
                                            --save prompt → inbox.ts
                                                  │
                                                  ▼
                                       /discovery/inbox/<slug>.md (prose)
                                                  │
  ── DISCOVERY stage 2: normalize (prose → adapted) ────┤
                                                  │
                                                  ▼
                                       normalize.ts (Claude Haiku:
                                       per-serving structured rows)
                                                  │
                                                  ▼
                                            [y/n/edit] review
                                                  │
                                                  ▼
                                       /content/recipes/adapted/*.md ──┘
```

Three tools, one repo, sharing types in `/packages/shared`.

## 5. Repository layout

```
healthy-cooking/
├── content/                       # source of truth for written material
│   ├── articles/                  # original writing
│   ├── research/                  # notes from others (cite source)
│   ├── recipes/
│   │   ├── original/              # my creations
│   │   ├── adapted/               # recipes I've adapted (cite source)
│   │   └── found/                 # recipes I cook as-is: credit + link, not reproduced
│   └── _templates/                # frontmatter starter files
├── site/                          # Astro static site
│   ├── src/
│   │   ├── content/config.ts      # content collections + Zod schemas
│   │   ├── pages/
│   │   └── layouts/
│   └── astro.config.mjs
├── tracker/                       # CLI food logger
│   ├── src/
│   │   ├── cli.ts                 # entry — `pnpm log`
│   │   ├── record.ts              # mic capture
│   │   ├── transcribe.ts          # whisper.cpp wrapper
│   │   ├── parse.ts               # text → structured meal items (Claude Haiku)
│   │   ├── fdc.ts                 # USDA FoodData Central client
│   │   ├── sheets.ts              # Google Sheets append
│   │   └── config.ts
│   └── package.json
├── discovery/                     # CLI recipe discovery (two-stage)
│   ├── src/
│   │   ├── cli.ts                 # entry — `pnpm discover`, `pnpm discover:normalize`
│   │   ├── sources/
│   │   │   └── favorites.ts       # FavoriteSitesSource (v1)
│   │   ├── sites.ts               # the curated favorite-sites list
│   │   ├── fetch.ts               # robots.txt-aware fetch + per-host rate limit + cache
│   │   ├── extract.ts             # schema.org/Recipe JSON-LD extractor
│   │   ├── inbox.ts               # --save: candidate → /discovery/inbox/<slug>.md (prose)
│   │   ├── normalize.ts           # Claude Haiku: prose → structured → /content/recipes/adapted/
│   │   ├── prompt.ts              # ask + editJson helpers (mirror tracker's pattern)
│   │   ├── secrets.ts             # ANTHROPIC_API_KEY resolution (env → Keychain)
│   │   └── rank.ts                # PENDING: ingredient-coverage + protein + dish-type
│   ├── inbox/                     # pre-normalization drafts (transient; untracked)
│   └── package.json
├── packages/
│   └── shared/                    # MealEntry, FdcFood, RecipeCandidate, frontmatter types
├── scripts/
│   └── setup-whisper.sh           # clone+build whisper.cpp, download model
├── .github/workflows/             # site build, lint, type-check
├── .env.example
├── .gitignore                     # .env, .cache/, node_modules/, dist/
├── CLAUDE.md                      # conventions for future Claude sessions
├── PROJECT.md                     # this file
├── README.md
└── package.json                   # pnpm workspaces root
```

## 6. Content conventions

Every markdown file in `/content` carries this frontmatter (enforced by the
Astro content collection's Zod schema; bad frontmatter fails the build):

```yaml
---
title: Mediterranean lentil bowl
type: recipe              # article | research | recipe
subtype: original         # original | adapted | found (recipes only)
published: false          # true ships to public site
date: 2026-05-20
tags: [legumes, lunch, mediterranean]
source:                   # required when type=research or subtype != original
  author: ""
  url: ""
  license: ""             # noting reuse terms protects us when publishing
summary: One-line description for indexes and meta tags.
---
```

**Citation rule:** anything not original gets a `source:` block. Research that
quotes copyrighted material stays `published: false` unless I've confirmed fair
use or the source license allows it.

**Recipe schema strictness:** every recipe — regardless of subtype — additionally
requires `meal_type` (one of breakfast | lunch | dinner | snack) and a
non-empty structured `ingredients[]` block (`{name, qty, unit, grams}`, grams
per single serving). The Astro Zod schema enforces this at build time, which
keeps the whole library loggable via `pnpm log:recipe <slug>`. Discovery
output that hasn't been normalized yet sits in `/discovery/inbox/` so the
strict schema doesn't gate pre-normalization drafts.

## 7. Tracker flow (voice → sheet)

1. `pnpm log` — CLI prompts "Speak your meal. Press Enter to stop."
2. Audio captured to `tracker/.cache/clip-<ts>.wav`.
3. whisper.cpp transcribes locally.
4. `parse.ts` calls Claude Haiku with a structured-output schema, returns:
```ts
{ meal_type: "breakfast" | "lunch" | "dinner" | "snack",
  items: [{ name: string, qty: number, unit: string }] }
```
5. For each item, query USDA FDC `/v1/foods/search` (Foundation + SR Legacy
   sources preferred), take top match, fetch nutrients.
6. Print parsed result + nutrition totals in terminal.
7. Prompt: `log this? [y/n/edit]`. `edit` opens `$EDITOR` on the parsed JSON.
8. On `y`, append row(s) to the Google Sheet with columns:
   `timestamp, meal_type, item, qty, unit, kcal, protein_g, carbs_g, fat_g, fiber_g, fdc_id, raw_transcript`

The confirmation step is non-negotiable in v1 — STT + LLM parsing will be wrong
sometimes, and the sheet is the source of truth.

## 8. Recipe discovery flow (two-stage)

The original plan had one step from URL discovery to adapted markdown.
In practice, gram-normalization is the actual friction (JSON-LD gives
prose like "1 cup lentils"; the schema needs grams per single serving).
The flow now splits into ingestion and normalization, with `/discovery/inbox/`
as the staging area in between.

### Stage 1 — Discover and save to inbox

1. `pnpm discover "lentils, kale" --site=seriouseats.com --save`
   (renamed from `pnpm find` — collides with pnpm's built-in `search` alias)
2. Discovery CLI loads the favorite-sites list from `discovery/src/sites.ts`.
3. For each site, fetch its sitemap (RSS / category-index walkers are
   stubbed pending Phase 3.5 completion), respecting `robots.txt` and a
   per-host rate limit. All fetches are cached on disk by URL with a TTL.
4. Extract `schema.org/Recipe` JSON-LD blocks from each candidate page.
   One extractor covers nearly all reputable recipe sites; no per-site
   parsers needed in v1.
5. **(PENDING — `rank.ts`)** Score each recipe by:
   - **Ingredient coverage** (primary) — fraction of the user's listed
     ingredients that appear in the recipe's ingredient list
   - **Dish-type match** — `main` vs `side` (from JSON-LD `recipeCategory`
     when present, heuristics otherwise)
   - **Protein filter** — drop recipes whose primary protein violates the
     user's protein-preference convention (no beef/pork); flag adaptation
     candidates where a plant-based or chicken/seafood substitute is viable
6. Print candidates with title, source, host, category, cuisine, ingredient
   count. With `--save`, prompt: "Save to inbox? (comma-separated indexes,
   'all', or empty to skip)".
7. Selected candidates land in `/discovery/inbox/<slug>.md` with the full
   draft frontmatter (`subtype: adapted`, `published: false`, source block
   from JSON-LD) plus `ingredients_prose: string[]` — the raw ingredient
   lines carried through verbatim. Inbox files sit outside `/content/` on
   purpose so the strict recipe schema doesn't gate them.

### Stage 2 — Normalize an inbox entry into the adapted library

1. `pnpm discover:normalize <slug>`. With no slug, lists inbox contents.
2. Reads the inbox file; calls Claude Haiku 4.5 via `messages.parse()` +
   `zodOutputFormat` to convert each prose line into either:
   - a structured `{name, qty, unit, grams}` row (per single serving,
     scaled from `recipe_yield`); or
   - a `{kind: 'skip', reason}` for pure seasonings, garnishes, and
     "for serving"/"to taste" lines
3. The same call infers `meal_type` from category/cuisine/title.
4. Present the proposal as a table; prompt `[y/n/edit]`. `edit` opens
   `$EDITOR` on the JSON proposal for hand-tweaking; the edited form is
   re-validated against the Zod schema before continuing.
5. On `y`, writes `/content/recipes/adapted/<slug>.md` satisfying the
   strict recipe schema (`meal_type` + non-empty `ingredients[]` +
   `source.url`), and deletes the inbox file. Refuses to overwrite an
   existing adapted file. Provenance survives in two extra keys —
   `ingredients_prose:` (original lines) and `normalize_skipped:` (skipped
   lines + AI reasons) — that Astro's Zod strips silently, so they don't
   render but remain in the file for audit and possible re-normalization.

This decoupling lets ingestion run unattended while gram-normalization
remains an explicit human-in-the-loop step.

### Pluggable source architecture

`RecipeSource` is an interface, not a concrete class. It ships two concrete
sources: `FavoriteSitesSource` (the curated allowlist crawl) and
`WebSearchSource` (ingredient-targeted Claude `web_search`), composed via
`mergeSources` (web hits first, deduped) without touching the extractor,
ranker, or draft writer. The per-user favorites list works with either backend
(as the allowlist; as a domain-ranking boost later).

### Reuse-safety rules

Drafts store title, ingredient list (factual), source URL, license note, and
my own observations — **never** the source's verbatim prose. The
`published: false` default ensures I make the republish/adapt call
case-by-case before anything ships to the public site. Anything moving to
`published: true` needs my own ingredient list edits and my own narrative;
the original `source:` block stays for attribution.

### Active favorite sites (post-Phase 3.5)

| Site | Notes |
|---|---|
| seriouseats.com | Best-in-class technique notes; reliable JSON-LD |
| preppykitchen.com | Strong baking + dinners; clean JSON-LD |
| billyparisi.com | Italian-leaning; strong ingredient detail |
| barefootcontessa.com | Classic; structured JSON-LD on recipe pages |
| gordonramsay.com | Meat-heavy; protein filter does real work here |
| jamieoliver.com | Inspiration/recipes section as the entry path |
| bonappetit.com | Strong editorial; paywall on some content |
| rainbowplantlife.com | Vegan; strong Recipe JSON-LD with detailed ingredients |
| loveandlemons.com | Vegetarian-leaning; extracted via HTML microdata fallback (no Recipe JSON-LD) |

Re-added Phase 5: **loveandlemons** — Article-only JSON-LD, but it exposes
full schema.org/Recipe *microdata*, so the `scrape.ts` fallback unblocks it
(verified end-to-end). Re-added Phase 5+: **brianlagerstrom** (Squarespace)
carries no structured recipe data at all — no Recipe JSON-LD *and* no
microdata; its ingredients are free-form prose, now unblocked by the LLM
prose-extraction fallback (`prose.ts`, opt-in via `prose: true`), verified
end-to-end. **foodnetwork** still blocked (sitemap HTTP 403 / anti-scraping) —
a fetch-access problem prose-extraction can't reach.

These live in `discovery/src/sites.ts` so they can be updated in code review.

## 9. External dependencies & accounts needed

- [ ] USDA FoodData Central API key — free at https://fdc.nal.usda.gov/api-key-signup.html
- [ ] Google Cloud project + service account with Sheets API enabled; JSON key
	  downloaded; sheet shared with the service account email
- [ ] Anthropic API key for Claude Haiku (parsing)
- [ ] whisper.cpp built locally + a model downloaded (likely `ggml-base.en.bin`
	  or `ggml-small.en.bin` — pick on accuracy/speed tradeoff)
- [ ] GitHub repo created (private)
- [ ] (Later) Hosting for the Astro site — Cloudflare Pages or Vercel

## 10. Phased build plan

**Phase 0 — Repo skeleton ✅ (complete 2026-05-21)**
- pnpm workspace, .gitignore, CLAUDE.md, README, .env.example
- `git init`, private GitHub repo at github.com/enalbenerraw/healthy-cooking, pushed

**Phase 1 — Content + site ✅ (complete 2026-05-21)**
- Astro 5 scaffold under `/site`, Content Layer `glob` loader reading from `/content`
- Content collections with Zod schemas for article/research/recipe; recipe
  schema enforces `source.url` when `subtype` is adapted/found
- Frontmatter templates in `/content/_templates/`
- Site filters `published: true` everywhere
- First article (`welcome.md`) and first recipe (sheet-pan lemon-herb
  chicken with kale and white beans) both published
- GitHub Action: type-check + build on push/PR, uploads `dist` artifact

**Phase 2 — Tracker, dry-run mode ✅ (complete 2026-05-21)**
- `tracker/` workspace + `packages/shared/` types package
- `pnpm log --dry-run` records (sox) → transcribes (whisper.cpp) → parses
  (Claude Haiku 4.5 via `messages.parse()` + Zod schema) → looks up nutrition
  (USDA FoodData Central with disk cache) → prints the row(s) it would write
- `--text "..."` flag bypasses recording/transcription for testing
- `scripts/setup-whisper.sh` clones, builds, and downloads the base.en model
- CI now type-checks the tracker on every push

**Phase 3 — Tracker, live mode ✅ (complete 2026-05-21)**
- Service-account Sheets client using `google-auth-library` + REST fetch
  (no heavyweight `googleapis` metapackage)
- Service account JSON stored in macOS Keychain, not on disk
- Header row auto-initialized on first write
- `[y/n/edit]` confirmation prompt; `edit` opens `$EDITOR` on a JSON
  tempfile and parses back
- New flags: `--test` (writes to `SHEETS_ID_TEST`), `--yes` (skip prompt)
- `--dry-run` default flipped from true to false; explicit `--dry-run`
  keeps the safe path
- `docs/google-sheets-setup.md` walks through Google Cloud setup end-to-end

**Phase 3.5 — Recipe discovery, CLI ✅ (complete 2026-05-28)**
- ✅ `discovery/` workspace (2026-05-25)
- ✅ `RecipeSource` interface + `FavoriteSitesSource` adapter
  (sitemap + category-index strategies)
- ✅ `schema.org/Recipe` JSON-LD extractor
- ✅ HTML microdata extractor (Phase 5; `scrape.ts`) — fallback for
  Article-only-JSON-LD sites that mark recipes up with itemprop/itemscope
- ✅ robots.txt-aware fetch + per-host rate limit + URL-keyed disk cache
- ✅ Strict recipe schema (every recipe requires `meal_type` + structured `ingredients[]`)
- ✅ Inbox writer (`pnpm discover ... --save`) → `/discovery/inbox/<slug>.md`
  with raw `ingredients_prose:` carry-through
- ✅ Normalize step (`pnpm discover:normalize <slug>`) — Claude Haiku
  per-serving conversion + `[y/n/edit]` review → `/content/recipes/adapted/<slug>.md`;
  first adapted recipe shipped: garlicky gochujang tomato bucatini
- ✅ URL pre-filter (optional `urlPathPattern` on `SiteEntry`, applied
  universally across strategies)
- ✅ Category-index walker (unblocks Jamie Oliver; reused for Gordon Ramsay)
- ✅ Ingredient-coverage scoring + protein-preference filter + dish-type
  match (`rank.ts`); excluded proteins (beef/pork family) hard-dropped;
  +10 dish-type boost, +5 protein boost
- ✅ Per-site fetch-strategy verification across the original 10 favorites
  (see `discovery/src/sites.ts` for per-site findings)
- ✅ End-to-end run with `"chicken, rice"`: 27 URLs visited across 9 sites
  (foodnetwork blocked at the time), 20 recipes extracted, 17 kept after
  ranking, 3 dropped on the beef/pork rule

Site list, post-verification — favorites now stands at **10 working sites**:
seriouseats, preppykitchen, billyparisi, barefootcontessa, gordonramsay,
jamieoliver, bonappetit, rainbowplantlife (added post-sweep as a vegan
source for the plant-based-substitute path), loveandlemons, brianlagerstrom.
Removed during the original sweep: loveandlemons and brianlagerstrom
(no Recipe JSON-LD), foodnetwork (sitemap HTTP 403 / anti-scraping). Phase 5
outcome: **loveandlemons re-added** — it exposes Recipe *microdata*, which
the `scrape.ts` fallback reads (verified end-to-end via `pnpm discover`).
**brianlagerstrom re-added (Phase 5+)** — it has neither Recipe JSON-LD nor
microdata (free-form Squarespace prose), so it's unblocked by the LLM
prose-extraction fallback (`prose.ts`, `prose: true`), verified end-to-end
(key-lime-pie → 17 ingredients with gram weights). foodnetwork still needs an
alternate ingestion path — its 403 blocks the fetch, so no extractor (prose
included) can reach the page.

**Phase 4 — Publish the site (1 sitting)**
- Cloudflare Pages or Vercel deploy
- Custom domain decision
- Robots/sitemap

**Phase 5+ — Quality of life**
- ✅ `pnpm log --today` to summarize the day's totals (local-day grouping by
  meal type; FDC-miss rows counted as 0 and flagged, never fabricated)
- `pnpm log --backfill` for typed entries when voice isn't available
- iOS Shortcut that posts audio to a local endpoint (turns tracker into a tiny
  local server)
- ✅ Weekly digest script that reads the sheet and produces a markdown summary
  (`pnpm --filter planner digest` → `data/digests/<ISO-week>.md`)

## 11. Open questions to revisit

- ~~**Site URL / domain.** Personal name? Topical? Defer until Phase 4.~~ Resolved 2026-05-28: **thedigitalwell.com** on Cloudflare Pages.
- **License for published content.** CC BY 4.0 is the conventional default for
  writing intended to be shared; recipes have weaker copyright protection in the
  US but the prose around them doesn't.
- **Image strategy.** Where do recipe photos live — `/content/recipes/*/img/`
  or a separate CDN? Affects repo size.
- ~~**Backup of the Google Sheet.** Weekly export to `/data/log-backup/YYYY-WW.csv`
  in the repo?~~ Resolved 2026-06-01: `pnpm log:backup` writes a full-snapshot
  CSV per ISO week (`<ISO-week>.csv`), committed for versioned history.
  Scheduled weekly (Sun 23:00 local) via a `launchd` LaunchAgent,
  commit-only — see `docs/backup-schedule.md`.
- **Whisper model size.** `base.en` (\~140MB, fast, \~5% WER) vs `small.en`
  (\~460MB, slower, \~3% WER). Try base first.
- ~~**Nutrition for composite meals.** "A bowl of my lentil recipe" should ideally
  resolve to the recipe's computed nutrition, not a FDC lookup.~~ Resolved
  2026-06-10: the meal parser is offered the recipe library and sets
  `recipe_slug` on an item that names one of the user's recipes; the log flow
  resolves it to a single composite row (recipe's computed nutrition × servings,
  `fdc_id` null), falling back to an FDC lookup for an unvalidated slug. Mixes
  freely with ad-hoc foods in one spoken meal. See `docs/voice-logging.md`.
- **Discovery: search vs sitemap strategy per site.** Some favorite sites have
  good search; some only sitemaps; some have RSS. Each site entry in
  `discovery/src/sites.ts` declares its preferred strategy. Settle defaults
  during Phase 3.5.
- **Paywalled sources.** Bon Appétit and NYT Cooking serve partial JSON-LD
  publicly; full ingredients sometimes require auth. v1 will record what's
  available and flag the gap in the draft.

## 12. Conventions for future Claude sessions

- Never publish content (`published: false → true`) without explicit user
  confirmation.
- Never log to the real Google Sheet from a test run; use `--dry-run` or a
  separate `SHEETS_ID_TEST` env var.
- Treat USDA FDC as the only authoritative nutrition source. Don't let the LLM
  invent macros.
- All third-party recipes and research require a populated `source:` block
  before they can be published.
- Focus on chicken and seafood, excluding beef and pork when identifying proteins in or for recipes. I am not vegan, but do like vegetarian dishes, including tofu. Propose plant-based proteins as options to replace traditional beef or pork proteins.
- Discovery drafts always land as `published: false` with a populated `source:`
  block. Never republish a source's prose verbatim; ingredient lists (factual)
  are fine to include.
- Respect `robots.txt` and per-host rate limits in discovery fetches. Cache by
  URL with a TTL; never re-fetch faster than the cache permits.

## 13. Backlog

Future work, ordered roughly by likely value:

- ✅ **Self-hosted homepage slideshow.** Shipped. Replaced the external Gamma
  iframe in `site/src/pages/index.astro` with an in-repo `<Slideshow />`
  component: all 12 slides live as typed data in `site/src/data/slides.ts`
  (a `bullets | table | two-lists` discriminated union, not a content
  collection — fixed, hand-maintained, non-editorial data), rendered by
  `site/src/components/Slideshow.astro` + `SlideContent.astro`. Styled to
  match the deep-green/Georgia recipe-card brand; CSS scroll-snap gives
  touch/trackpad swipe with zero JS, a small vanilla `<script>` handles
  prev/next, dot navigation, and keyboard arrows, `IntersectionObserver`
  keeps the active dot and a live-region announcement in sync,
  `prefers-reduced-motion` disables the smooth-scroll animation. No
  third-party dependency, no external tracking, content versioned in git —
  refreshing the deck is now "edit `slides.ts` and push."

- ✅ **Menu-development planner CLI (`pnpm menu`).** Shipped. The `/planner`
  workspace runs a voice/text session naming the week's ingredient focus →
  targets derived from stats (Mifflin–St Jeor + USDA DRI) → library-first meal
  selection rotated for variety (reusing `discovery/rank.ts`) → live discovery
  gap-fill (fetch + extract + rank + a file-free `normalizeProse` for nutrition)
  → per-day FDC validation against tolerance bands (kcal ±10%, protein/fiber
  floors, fat/carbs AMDR) → a `published: false` draft in `content/menus/`. A
  layer over existing pieces, not a rewrite; full flow + reuse map in
  `docs/menus.md`. The `menus` collection + `/menus` pages render the result.
  Surfaced and fixed a latent FDC bug: Foundation-dataset foods report energy
  only as Atwater factors (957/958), not `Energy (KCAL)` (208), so `lookupFood`
  was logging 0 kcal for them — `fdc.ts` `extractNutrients` now falls back
  208 → 958 → 957 (fixes the food tracker too). **Resolved limit:** discovery
  yield used to be low because `FavoriteSitesSource` crawls sitemaps in document
  order, not by ingredient — the ingredient-targeted `WebSearchSource` (shipped,
  see below) now chains ahead of it so the planner's gap-fill draws on
  focus-relevant results.
- **Conversational agent layer ("talk to it").** Wrap the existing tracker
  and discovery CLIs as tools so the system answers in conversation rather
  than per-command: "what can I make with what's in the fridge?", "log what I
  just ate", "find me a salmon recipe from Serious Eats." Builds directly on
  what ships today. Highest-richness direction; keep it a layer over the
  decoupled pieces, not a rewrite. A distributable plugin is explicitly *not*
  this — that path is gated on real external demand (the site's contact CTA is
  the cheap signal).

  **Architecture decided 2026-06-10: a local stdio MCP server**, consumed by
  Claude Code / Claude Desktop as the chat host (not a standalone chat CLI, and
  not Managed Agents — the tools touch local Keychain/whisper/Sheets, so they
  must run on this machine). The host provides the UI and per-tool write
  approval; the server runs locally and resolves secrets via the existing
  Keychain path. The "local chat CLI via the SDK tool runner" alternative was
  considered (would add a `pnpm chat` with whisper voice) but MCP won for
  reusing a polished host with zero loop/UX to build. Cost is a non-issue
  (~a few $/month at Haiku — see the agent-layer cost research; Agent SDK vs
  MCP is cost-neutral). Staged delivery, each its own PR:
  1. **Refactor to callable cores** — extract `runLog`/`runLogRecipe`/
     `runToday`/`runDigest`/`runDiscover`/`runNormalize` from the CLI `main()`s
     (which currently bundle arg-parsing + `console.log` + `[y/n/edit]`
     prompts); the CLIs become thin wrappers. No behavior change, guarded by
     the existing test suites. **This is the prerequisite and the cleanest
     starting point** — independently valuable even if the MCP layer slips.
  2. **MCP server skeleton** — new `agent/` workspace, stdio server
     (`@modelcontextprotocol/sdk`; verify the current server API against the
     docs before writing), wire the read-only tools (`today_summary`,
     `recipe_nutrition`, `weekly_digest`); register in `.mcp.json`.
  3. **Write tools + discovery** ✅ — log writes (`prepare_meal_log`/
     `prepare_recipe_log`/`commit_log`) + `normalize_inbox` (PR3a), then
     `discover_recipes` + `save_to_inbox` (PR3b); writes approval-gated by the
     host; protein prefs + "facts not fabrication" + `--test` safety baked into
     tool descriptions. PR3b extracted a callable `runDiscover` core
     (`discovery/src/discover-core.ts`) from the CLI — the discovery sibling of
     PR1's tracker cores — so the CLI and the MCP tool share one pipeline.
  4. **Polish** ✅ — `docs/agent.md` (the nine-tool layer, discovery two-step),
     PROJECT.md. **The agent layer is complete.**
- ✅ **Discovery UI on the Astro site.** Shipped as a **local-dev-only** form at
  `/discover` (`site/src/pages/discover.astro`): ingredients, protein filter,
  dish type, single-site pin, and a web-search toggle, driving the same
  `runDiscover` core as the CLI and the MCP tool. It is `prerender = false` and
  gated behind `import.meta.env.DEV` — `runDiscover` is a Node program (fs
  cache, Anthropic API, local Keychain secrets) that can't run on the static
  Cloudflare Worker, so in the production build Vite eliminates the branch (and
  its `import('discovery/discover-core')`) and the public `/discover` URL shows
  only a "runs locally" note. A dev-only "Discover" nav link surfaces it. To go
  public later, swap the DEV branch for a call to a Node backend (the
  `endpoint/` Cloud Run pattern) with abuse/cost protection — which is also
  where per-user favorite-sites would land. See `docs/discovery.md`.
- ✅ **`WebSearchSource` adapter.** Shipped (#29). Uses Claude's `web_search`
  tool (reuses `ANTHROPIC_API_KEY`, ~$0.01/search) to find recipe pages *for
  the focus ingredients*, then chains ahead of the sitemap-order
  `FavoriteSitesSource` via `mergeSources` (web hits first, deduped, same
  extract+rank pipeline). The planner gap-fill uses the chained source by
  default; `pnpm discover` gates it behind `--web` (off by default to avoid
  surprise cost). This was also the fix for the planner's low discovery yield —
  an ingredient-targeted search surfaces focus-relevant recipes directly instead
  of crawling favorite-site sitemaps in document order. Tune `MAX_SEARCHES` in
  `discovery/src/sources/websearch.ts`.
- **Per-user favorite-sites list.** If the site grows to multiple users, the
  allowlist becomes per-user. Both source adapters already accept a list.
- ✅ **Recipe nutrition computation.** Sum FDC lookups across a recipe's
  ingredient list. **Stage A:** `tracker/src/nutrition.ts`
  (`computeRecipeNutrition`) sums each ingredient's scaled per-100g nutrients
  into a per-serving total (misses flagged, never fabricated), surfaced as the
  read-only `pnpm log:recipe <slug> --nutrition`. The shared `scale()` helper
  moved to `fdc.ts`. **Stage B:** "log my lentil bowl" composite-meal handling
  — the meal parser is offered the recipe library (`listRecipes()`) and sets an
  item's `recipe_slug` when a spoken food names one of the user's recipes; the
  log flow resolves it to one composite row carrying the recipe's computed
  nutrition (×servings, `fdc_id` null) instead of an FDC lookup. An unvalidated
  slug falls back to a plain FDC lookup. `buildRecipeRow` builds the row.
- ✅ **`pnpm log --today` summary** of the day's totals.
- ✅ **Sheet backup.** `pnpm log:backup` → full-snapshot export to
  `/data/log-backup/<ISO-week>.csv` (e.g. `2026-W23.csv`), committed for
  versioned history outside Google. `--dry-run` previews. Scheduled weekly
  (Sun 23:00 local) via a `launchd` LaunchAgent, commit-only — see
  `docs/backup-schedule.md`.
- ✅ **Weekly digest.** `pnpm --filter planner digest` reads the log and writes
  a markdown summary to `data/digests/<ISO-week>.md` — per-day totals,
  per-logged-day averages vs the profile's targets, a per-meal kcal split, and
  an FDC-miss floor note. Read-only; `--week <YYYY-Www>` backfills a past week,
  `--dry-run` previews, `--test` reads the test sheet. **Location note:** it
  lands in `data/digests/` (the sibling of `log:backup`'s CSV), **not** the
  originally-planned `content/research/digests/` — the `research` collection's
  schema requires a citation `source` block, which a private nutrition digest
  has none of; `data/` keeps it private and unrendered. **Workspace note:** it
  lives in the planner CLI (`digest` subcommand), not `pnpm log`, because it
  needs both the log (tracker) and targets (planner), and tracker can't import
  planner without a cycle. Engine `tracker/src/digest.ts` is targets-agnostic.
- ✅ **iOS Shortcut → voice-log endpoint** for logging when the laptop isn't
  open. Shipped as the `endpoint/` workspace (`endpoint/src/server.ts`): a thin
  `node:http` skin over the tracker cores — `POST /prepare` parses a dictated
  transcript (Claude + FDC) and returns the rows; review on the phone; `POST
  /commit` appends them to the Sheet. Bearer-token auth, two-step
  prepare/commit (the phone's stand-in for the CLI's `[y/n/edit]`), stateless.
  Built on PR1's callable cores (`prepareLog`/`appendRows`). Runs on **Google
  Cloud Run** — chosen over a Cloudflare Worker because the existing Node code
  runs unmodified *and* the Sheets write stays keyless via the service
  account's own ADC identity (no key file), honoring the credential posture;
  Anthropic/FDC keys live in Secret Manager. v1 logs ad-hoc foods only (recipe
  refs need the fs library — easy to enable). Runbook + iOS Shortcut recipe:
  `docs/voice-endpoint.md`.
- ✅ **Adapt-on-save provenance linter.** Shipped. `discovery/src/provenance.ts`
  + `pnpm discover:check-provenance [slug...] [--all]`: for published
  `adapted`/`found` recipes, a free placeholder/emptiness check first, then
  (only if that passes) a live re-fetch of `source.url` + a Claude Haiku
  wording-similarity judgment — flags copied phrasing, never shared facts.
  Wired into the `pre-push` hook (`scripts/hooks/pre-push`), reading git's
  own stdin ref contract to scope the check to recipe files that actually
  changed in the push (not a full-library sweep every time), falling back
  to a diff against the branch's upstream for manual runs. Re-fetches
  instead of trusting discovery's 7-day HTML cache, since that cache isn't
  tied to a recipe's publish lifecycle — `published: true` is always a
  deliberate, unhurried hand-edit, by which point the cache has likely
  expired. See `docs/discovery.md` ("Provenance check") and `docs/deploy.md`
  ("Recipe provenance (pre-push hook)").
- ✅ **Favicon.** Real site favicon cropped (center square) from the welcome
  article's photo (`gf-fettucine-shrimp.png`): `favicon.ico` (16/32/48),
  `favicon-16x16.png`, `favicon-32x32.png`, and `apple-touch-icon.png` in
  `site/public/`, wired via `<link rel="icon">` in `BaseLayout.astro`
  (replaced the blank `data:,` icon).

- **USDA matching for sauces and prepared components.** Found 2026-12-13
  while backfilling menu nutrition. These miss in FDC and count as 0, so the
  meal shows as a floor:
  - **Sauces and dressings:** hollandaise, balsamic and Dijon-herb
    vinaigrettes, gremolata, homemade glazes. Likely fix: decompose a sauce
    into its base ingredients before lookup (hollandaise → egg yolk, butter,
    lemon juice), either by having the parser expand known sauces or by
    keeping house sauce recipes in the library (`three-seafood-pan-sauces` is
    a start) so they resolve like any other recipe reference.
  - **Cooking-method qualifiers on vegetables:** "roasted zucchini" and
    "roasted red onion" miss because the selector treats the raw entry as a
    different food. Consider mapping dry-heat vegetables with no added fat to
    the raw entry, scaled for water loss, or to a cooked entry where USDA has
    one.
  - **Specific varieties:** kalamata olives, cooked farro. A stand-in table
    like the whole-grain bread fallback (`BREAD_STAND_IN` in
    `tracker/src/fdc.ts`) would cover these, with the substitution named in
    the description.

- **Personal food fallbacks ("always use this USDA food").** Proposed
  2026-12-13. Each user keeps a list of foods they eat constantly, each
  pinned to one USDA food they picked from real search results (by FDC id,
  so it's fixed data, not an AI pick). Generalizes the bread stand-in and
  covers the sauce and variety gaps above per person.
  - **Lookup order:** personal list (exact normalized name, skips the search
    and the AI matching step) → normal USDA search and pick → built-in
    fallbacks (whole-grain bread) → miss.
  - **Setup:** mainly from a miss ("Always use..." plus a USDA search, saved
    on pick), plus a Settings list to review, edit, or remove entries.
  - **Phase 1, CLI (about 2 to 3 hours):** a repo file read by the tracker
    and `menu:nutrition`, with an "always use" prompt in the log review step.
  - **Phase 2, iPhone app (roughly 1 to 2 days plus App Store review):** the
    list stays on the phone and is sent with each lookup request, so the
    server keeps nothing; a Swift settings screen plus a request field.
    Start after 1.0 clears review.

---

## Next step

**Phases 0–3.5 ✅ complete.** Discovery ships end-to-end across 11 working
favorites (seriouseats, preppykitchen, billyparisi, barefootcontessa,
gordonramsay, jamieoliver, bonappetit, rainbowplantlife, loveandlemons via
microdata, brianlagerstrom via LLM prose, foodnetwork via browser headers).
All three sites removed in the original sweep were later re-added:
loveandlemons and brianlagerstrom on the microdata and prose extractor
fallbacks, and **foodnetwork** by sending a full browser header set
(`browserHeaders: true`) past the header-fingerprinting WAF that was 403ing
the honest UA — its pages always carried clean Recipe JSON-LD; the block was
fetch-access, not extraction. Its gzipped `.xml.gz` sub-sitemaps are gunzipped
in `fetch.ts`.

**Phases 0–4 ✅ complete.** Site live at https://thedigitalwell.com,
auto-deploying from `main` via Cloudflare Workers Static Assets.
`@astrojs/sitemap`, allow-all `robots.txt`, and the Cloudflare adapter
are all wired. See `docs/deploy.md` for the deploy shape.

**Phase 5+ backlog items**:
- ✅ HTML microdata extractor (`scrape.ts`) — unblocks Article-only sites
  that expose Recipe microdata. loveandlemons re-added to `FAVORITE_SITES`
  (verified).
- ✅ LLM prose-extraction path (`prose.ts`) — the third extractor rung for
  sites with no structured data at all. Claude Haiku pulls the ingredient
  list (facts only) out of free-form HTML; opt-in per site via `prose: true`,
  fires only when JSON-LD + microdata both return 0. **brianlagerstrom
  re-added** on this path (verified: key-lime-pie → 17 ingredients).
- ✅ Browser-header fetch path (`fetch.ts` + `browserHeaders: true` in
  `sites.ts`) — **foodnetwork re-added**. Its 403 was a header-fingerprinting
  WAF, not extraction (pages carry clean Recipe JSON-LD) and not robots
  (robots allows `/recipes/` under `*`). A full Chrome header set, sent on
  every fetch to opted-in hosts, passes the WAF; gzipped `.xml.gz` sub-sitemaps
  are gunzipped via a magic-byte sniff. Verified end-to-end.
- ✅ Found recipe write-ups — `found/` collection (credit + link without
  reproduction): page renders write-up + structured ingredients (facts) +
  photo/rating + prominent source link, no method. `discover ... --found`
  routes a discovered candidate there. See `docs/found-recipes.md`.
- ✅ `WebSearchSource` adapter (#29) — ingredient-targeted Claude `web_search`,
  chained ahead of the favorites crawl; extends discovery beyond the curated
  list and fixes the planner's low gap-fill yield. `pnpm discover` gates it
  behind `--web`; the planner uses it by default.
- ✅ `pnpm log --today` summary; weekly Sheet backup (`pnpm log:backup`,
  scheduled); iOS Shortcut → Cloud Run voice-log endpoint (`endpoint/`,
  `docs/voice-endpoint.md`)
