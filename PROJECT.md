# Healthy Cooking — Project Plan

**Status:** Planning, no code yet.
**Last updated:** 2026-05-20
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
| 7   | Sheets auth      | Service account                              | No browser flow, no token refresh, ideal for CLI                                               |
| 8   | Meal parsing     | LLM-only (Claude Haiku, structured output)   | \~$0.001/meal, robust to natural phrasing                                                      |
| 9   | Repo visibility  | Private on GitHub                            | Matches "private first" posture                                                                |
| 10  | Nutrition source | USDA FoodData Central (api.nal.usda.gov/fdc) | Authoritative, free, well-documented (note: FDA does *not* publish a nutrition API; USDA does) |

## 4. Architecture

```
                   ┌────────────────────────────────┐
                   │         /content (md)          │
                   │  articles · research · recipes │
                   └──────────────┬─────────────────┘
                                  │ reads
                                  ▼
                   ┌────────────────────────────────┐
                   │       /site  (Astro)           │
                   │  builds → static HTML          │
                   │  filters where published:true  │
                   └────────────────────────────────┘

  mic ──► record.ts ──► whisper.cpp ──► transcribe.ts
                                              │
                                              ▼
                                         parse.ts (Claude Haiku, structured)
                                              │
                                              ▼
                                         fdc.ts (USDA FoodData Central)
                                              │
                                              ▼
                                       confirm in terminal
                                              │
                                              ▼
                                         sheets.ts ──► Google Sheet (the log)
```

Two halves of one repo, sharing types in `/packages/shared`.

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
├── packages/
│   └── shared/                    # MealEntry, FdcFood, frontmatter types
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

## 8. External dependencies & accounts needed

- [ ] USDA FoodData Central API key — free at https://fdc.nal.usda.gov/api-key-signup.html
- [ ] Google Cloud project + service account with Sheets API enabled; JSON key
	  downloaded; sheet shared with the service account email
- [ ] Anthropic API key for Claude Haiku (parsing)
- [ ] whisper.cpp built locally + a model downloaded (likely `ggml-base.en.bin`
	  or `ggml-small.en.bin` — pick on accuracy/speed tradeoff)
- [ ] GitHub repo created (private)
- [ ] (Later) Hosting for the Astro site — Cloudflare Pages or Vercel

## 9. Phased build plan

**Phase 0 — Repo skeleton (1 sitting)**
- pnpm workspace, .gitignore, CLAUDE.md, README, .env.example
- `git init`, create private GitHub repo, push

**Phase 1 — Content + site (1–2 sittings)**
- Astro scaffold under `/site`
- Content collections with Zod schemas for article/research/recipe
- Frontmatter templates in `/content/_templates`
- Site filters `published: true`
- One real article, one real recipe to prove the pipeline
- GitHub Action: build site on push (don't deploy yet)

**Phase 2 — Tracker, dry-run mode (2 sittings)**
- `pnpm log --dry-run` records, transcribes, parses, looks up nutrition, prints
  the row it *would* write. No Sheets call yet.
- whisper.cpp setup script
- USDA FDC client + caching of common lookups

**Phase 3 — Tracker, live mode (1 sitting)**
- Service-account Sheets client
- Confirm prompt + edit affordance
- First real meal logged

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

## 10. Open questions to revisit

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

## 11. Conventions for future Claude sessions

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

---

## Next step

When ready, the suggested next action is **Phase 0 scaffold**: pnpm workspace,
`.gitignore`, `CLAUDE.md`, `README.md`, `.env.example`, `git init`, and a private
GitHub repo. Say the word and I'll run it.
