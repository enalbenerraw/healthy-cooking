# Healthy Cooking — Project Plan

**Status:** Planning, no code yet.
**Last updated:** 2026-05-21 (Phase 3 complete)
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
  ── DISCOVERY (ingredients → drafts) ──────────────────┤
  query + filters ──► RecipeSource (interface)          │
                          │                             │
                          ├─► FavoriteSitesSource ──► fetch + JSON-LD extract
                          │   (v1, 10 curated sites)         │
                          │                                  ▼
                          └─► WebSearchSource          rank.ts (ingredient
                              (v2, backlog)             coverage + protein
                                                        filter + dish type)
                                                              │
                                                              ▼
                                                        confirm in terminal
                                                              │
                                                              ▼
                                                        draft.ts ─────────────┘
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
│   │   └── adapted/               # found recipes I've adapted (cite source)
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
├── discovery/                     # CLI recipe discovery (ingredients → drafts)
│   ├── src/
│   │   ├── cli.ts                 # entry — `pnpm discover`
│   │   ├── sources/
│   │   │   ├── index.ts           # RecipeSource interface
│   │   │   └── favorites.ts       # FavoriteSitesSource (v1)
│   │   ├── sites.ts               # the curated favorite-sites list
│   │   ├── fetch.ts               # robots.txt-aware fetch + per-host rate limit + cache
│   │   ├── extract.ts             # schema.org/Recipe JSON-LD extractor
│   │   ├── rank.ts                # ingredient-coverage + protein + dish-type scoring
│   │   └── draft.ts               # write candidate → /content/recipes/adapted/*.md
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

## 8. Recipe discovery flow (ingredients → drafts)

1. `pnpm discover "lentils, kale, lemon" --type=main --proteins=chicken,tofu`
   (renamed from `pnpm find` — `find` collides with pnpm's built-in `search` alias)
2. Discovery CLI loads the favorite-sites list from `discovery/src/sites.ts`.
3. For each site, fetch its sitemap (or RSS / category index, per the site
   entry's strategy), respecting `robots.txt` and a per-host rate limit. All
   fetches are cached on disk by URL with a TTL.
4. Extract `schema.org/Recipe` JSON-LD blocks from each candidate page. One
   extractor covers nearly all reputable recipe sites; no per-site parsers
   needed in v1.
5. Score each recipe by:
   - **Ingredient coverage** (primary) — fraction of the user's listed
     ingredients that appear in the recipe's ingredient list
   - **Dish-type match** — `main` vs `side` (from JSON-LD `recipeCategory`
     when present, heuristics otherwise)
   - **Protein filter** — drop recipes whose primary protein violates the
     user's protein-preference convention (no beef/pork); flag adaptation
     candidates where a plant-based or chicken/seafood substitute is viable
6. Print top N candidates with title, source, score, and matched ingredients.
7. Prompt: `draft which? [numbers, "all", or "none"]`
8. On confirm, write one markdown draft per selected recipe to
   `/content/recipes/adapted/<slug>.md`:
   - `published: false` (always — opt-in publishing is non-negotiable)
   - `subtype: adapted`
   - prefilled `source: { author, url, license }` from JSON-LD
   - ingredients list copied from JSON-LD (facts; not the source's prose)
   - sections for *my* adaptation notes and observations left empty

### Pluggable source architecture

`RecipeSource` is an interface, not a concrete class. v1 ships
`FavoriteSitesSource`. A future `WebSearchSource` (Tavily / Brave / Serper)
can plug into the same interface without touching the extractor, ranker, or
draft writer. The per-user favorites list works with either backend (as the
allowlist in v1; as a domain-ranking boost in v2).

### Reuse-safety rules

Drafts store title, ingredient list (factual), source URL, license note, and
my own observations — **never** the source's verbatim prose. The
`published: false` default ensures I make the republish/adapt call
case-by-case before anything ships to the public site. Anything moving to
`published: true` needs my own ingredient list edits and my own narrative;
the original `source:` block stays for attribution.

### Initial favorite sites (v1)

| Site | Notes |
|---|---|
| loveandlemons.com | Vegetable-forward; strong JSON-LD coverage |
| jamieoliver.com/inspiration | Inspiration section as the entry path |
| gordonramsay.com | Mostly meat-heavy; protein filter does real work here |
| brianlagerstrom.com | Technique-driven; useful for adaptation candidates |
| barefootcontessa.com | Classic; some recipes are blog posts vs structured |
| preppykitchen.com | Strong baking + dinners; clean JSON-LD |
| billyparisi.com | Italian-leaning; strong ingredient detail |
| foodnetwork.com | Aggregator; JSON-LD is consistent across contributors |
| bonappetit.com | Strong editorial; paywall on some content |
| seriouseats.com | Best-in-class technique notes; very reliable JSON-LD |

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

**Phase 3.5 — Recipe discovery, CLI (2 sittings)**
- `discovery/` workspace
- `RecipeSource` interface + `FavoriteSitesSource` adapter
- `schema.org/Recipe` JSON-LD extractor
- robots.txt-aware fetch + per-host rate limit + URL-keyed disk cache
- Ingredient-coverage scoring + protein-preference filter + dish-type match
- Draft writer → `/content/recipes/adapted/*.md` (`published: false`)
- Run against the 10 favorite sites end-to-end with a real ingredient query

**Phase 4 — Publish the site (1 sitting)**
- Cloudflare Pages or Vercel deploy
- Custom domain decision
- Robots/sitemap

**Phase 5+ — Quality of life**
- `pnpm log --today` to summarize the day's totals
- `pnpm log --backfill` for typed entries when voice isn't available
- iOS Shortcut that posts audio to a local endpoint (turns tracker into a tiny
  local server)
- Weekly digest script that reads the sheet and produces a markdown summary

## 11. Open questions to revisit

- **Site URL / domain.** Personal name? Topical? Defer until Phase 4.
- **License for published content.** CC BY 4.0 is the conventional default for
  writing intended to be shared; recipes have weaker copyright protection in the
  US but the prose around them doesn't.
- **Image strategy.** Where do recipe photos live — `/content/recipes/*/img/`
  or a separate CDN? Affects repo size.
- **Backup of the Google Sheet.** Weekly export to `/data/log-backup/YYYY-WW.csv`
  in the repo? Keeps a versioned history outside Google.
- **Whisper model size.** `base.en` (\~140MB, fast, \~5% WER) vs `small.en`
  (\~460MB, slower, \~3% WER). Try base first.
- **Nutrition for composite meals.** "A bowl of my lentil recipe" should ideally
  resolve to the recipe's computed nutrition, not a FDC lookup. Out of scope
  for v1, but worth designing the parser to flag `type: "recipe-reference"`
  items so we can revisit.
- **Discovery: search vs sitemap strategy per site.** Some favorite sites have
  good search; some only sitemaps; some have RSS. Each site entry in
  `discovery/src/sites.ts` declares its preferred strategy. Settle defaults
  during Phase 3.5.
- **Paywalled sources.** Bon Appétit and NYT Cooking serve partial JSON-LD
  publicly; full ingredients sometimes require auth. v1 will record what's
  available and flag the gap in the draft.

## 12. Conventions for future Claude sessions

(These will be lifted into `CLAUDE.md` at scaffold time.)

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

- **Discovery UI on the Astro site.** Friendly form (ingredients, protein
  filter, dish type) calling the same `RecipeSource` adapters. Naturally
  extends to per-user favorite-sites lists if/when the site grows beyond me.
- **`WebSearchSource` adapter.** Tavily, Brave, or Serper plugged into the
  `RecipeSource` interface — when discovery beyond the 10 favorites earns
  its keep.
- **Per-user favorite-sites list.** If the site grows to multiple users, the
  allowlist becomes per-user. Both source adapters already accept a list.
- **Recipe nutrition computation.** Sum FDC lookups across a recipe's
  ingredient list; enables "log my lentil bowl" composite-meal handling in
  the tracker.
- **`pnpm log --today` summary** of the day's totals.
- **Sheet backup.** Weekly export to `/data/log-backup/YYYY-WW.csv` in the
  repo. Versioned history outside Google.
- **Weekly digest.** Read the sheet, produce a markdown summary in
  `/content/research/digests/`.
- **iOS Shortcut → local endpoint** for voice logging when the laptop isn't
  open.
- **Adapt-on-save.** When I mark a discovery draft as `published: true`, run a
  linter that confirms the prose is mine (not a verbatim copy of the source).

---

## Next step

**Phases 0-3 ✅ complete.** Next is **Phase 3.5 — Recipe discovery, CLI**:
scaffold `/discovery` as a pnpm workspace, build a `RecipeSource` interface
with a `FavoriteSitesSource` v1 adapter, a robots.txt-aware fetcher with
per-host rate limit + URL-keyed disk cache, a `schema.org/Recipe` JSON-LD
extractor, ingredient-coverage + protein + dish-type ranking, and a draft
writer that emits `published: false` markdown into
`/content/recipes/adapted/`. Run end-to-end against the 10 favorite sites
with a real ingredient query before declaring the phase complete. Phase 4
(deploy the Astro site) is also unblocked and can run in parallel or after.
