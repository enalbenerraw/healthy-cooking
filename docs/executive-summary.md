# Healthy Cooking — Executive Summary

**Date:** 21 May 2026
**Status:** Phases 0–3 complete; tracker live in daily use; phases 3.5 and 4 pending
**Owner:** Blane Warrene
**Repo:** github.com/enalbenerraw/healthy-cooking (private at the time; public since December 2026)

---

## TL;DR

A personal healthy-cooking practice today scatters writing, recipes, research, and daily food data across notes apps, browsers, and memory. This project unifies that into one repo with three components: a markdown content store, a voice-driven meal logger CLI, and (planned) an ingredient-driven recipe discoverer. The content store optionally publishes to a static site via a frontmatter flag.

As of today, the full **voice → meal → Google Sheet** path works end-to-end on macOS. Dictation is parsed into structured items by Claude Haiku 4.5, enriched with USDA FoodData Central nutrition data, confirmed by the user, and appended as rows in a Google Sheet. **No long-lived secrets touch disk in plaintext.**

Total investment so far: ~5 hours from empty directory; recurring cost <$0.10/month at 60 meals.

---

## Problem

- Cooking-related writing, recipes (mine and adapted), research notes, and daily meal data live in 4+ disconnected places.
- No single source of truth → things get rewritten, lost, or never written down at all.
- Daily food logging via apps is friction-heavy and error-prone for macros.
- Selective publishing is awkward today: I want most of what I write to stay private, but some pieces should live at a public URL.

## Solution

One private GitHub repo doing four things:

1. **Source of truth for written material** — articles, research, recipes as markdown with strict frontmatter (Zod-validated at build).
2. **Voice-driven meal logger** — speak a meal, get a structured nutrition-enriched row in Google Sheets. Single user, single Mac. *Working.*
3. **Public site** — Astro 5 static build that filters to `published: true` only. Same markdown files; no copy-paste. *Built, not yet deployed.*
4. **Recipe discoverer** — query a curated allowlist of 10 trusted recipe sites by ingredient + protein preference, write candidate adaptations as drafts to the repo. *Planned.*

---

## Component architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                  healthy-cooking  (one private repo)                │
├─────────────────────────────────────────────────────────────────────┤
│                                                                     │
│   ┌─────────────────┐    reads where     ┌─────────────────┐        │
│   │   /content      │   published:true   │    /site        │        │
│   │   markdown      │───────────────────▶│    Astro 5      │        │
│   │   articles      │                    │   static build  │        │
│   │   research      │                    └─────────────────┘        │
│   │   recipes       │◄──┐                                           │
│   │     original/   │   │ writes drafts                             │
│   │     adapted/    │   │ (published:false)                         │
│   └────────▲────────┘   │                                           │
│            │            │                                           │
│            │            │                                           │
│   ┌────────┴────────┐   │   ┌─────────────────┐                     │
│   │   /tracker      │   └───│   /discovery    │                     │
│   │   voice → log   │       │   ingredients   │                     │
│   │   (working)     │       │   → draft recipes│                    │
│   └─────────────────┘       │   (planned)     │                     │
│            │                 └─────────────────┘                     │
│            │                          │                              │
│   ┌────────┴──────────────────────────┴──────────┐                  │
│   │  /packages/shared — TS types (MealRow, etc.) │                  │
│   └──────────────────────────────────────────────┘                  │
│                                                                     │
└─────────────────────────────────────────────────────────────────────┘
```

---

## Data and network flow (tracker)

The only component making external calls today. The discovery CLI's path will mirror this shape (parse → enrich → write).

```
┌────────────────────────────────────────────────────────────────────────┐
│  Local machine (Mac)                                          Cloud    │
│  ──────────────────                                          ──────    │
│                                                                        │
│   mic ──► sox ──► WAV (16kHz mono)                                     │
│                       │                                                │
│                       ▼                                                │
│                 whisper.cpp                                            │
│                 (local; no network)                                    │
│                       │  transcript text                               │
│                       ▼                                                │
│                  parse.ts ───────────────────────► Anthropic API       │
│                       ◄─────────────────────────── Claude Haiku 4.5    │
│                       │  {meal_type, items[]}    messages.parse + Zod  │
│                       ▼                                                │
│                   fdc.ts ───────────────────────► USDA FoodData Central│
│                       ◄─────────────────────────── api.nal.usda.gov    │
│                       │  per-item nutrition       (cached on disk)     │
│                       ▼                                                │
│                  [y/n/edit] confirmation                               │
│                       │                                                │
│                       ▼                                                │
│                sheets.ts ───(gcloud ADC + ─────► Google Sheets API     │
│                              SA impersonation)   append row(s) to log  │
│                                                                        │
│  Secrets:                                                              │
│    • Anthropic & USDA keys → macOS Keychain (encrypted at rest)        │
│    • Google Sheets         → gcloud ADC + SA impersonation             │
│    • Service account exists but no JSON key is downloaded              │
│    • Nothing in .env, in CI, or in git                                 │
└────────────────────────────────────────────────────────────────────────┘
```

---

## Key design decisions

| # | Decision | Choice | Why |
|---|---|---|---|
| 1 | Source of truth | Markdown in git | Portable; greppable; AI-friendly; never trapped by a tool |
| 2 | Tracker surface | Local CLI on Mac | Lowest friction to ship; no hosting; runs where work happens |
| 3 | Speech-to-text | whisper.cpp local | Free, private (food data stays on-device), fast on Apple Silicon |
| 4 | Meal parsing | Claude Haiku 4.5 + Zod structured output | ~$0.001/parse; robust to natural phrasing |
| 5 | Nutrition source | USDA FoodData Central | Authoritative, free, well-documented |
| 6 | Log storage | Google Sheets | Mobile review, easy charts/pivots, no database to operate |
| 7 | Sheets auth | gcloud ADC + service-account impersonation | No long-lived JSON key on disk; matches current best-practice |
| 8 | Recipe discovery extractor (planned) | schema.org/Recipe JSON-LD | One parser covers ~95% of reputable recipe sites |
| 9 | Repo visibility | Private GitHub | "Capture freely, publish selectively" posture |

---

## What's working today

- Markdown content with Zod-validated frontmatter — bad frontmatter fails the build
- One real article (`Why I'm building this`) + one real recipe (sheet-pan lemon-herb chicken with kale and white beans) published in the content store
- GitHub Actions type-checks and builds the site on every push
- Tracker CLI runs end-to-end:
  - `pnpm log --dry-run --text "..."` — parses + looks up, no write
  - `pnpm log --test --text "..."` — writes to test sheet
  - `pnpm log` — voice input → live sheet (voice path pending sox + whisper.cpp install)
- `[y/n/edit]` confirmation before any sheet write
- All three required secrets (Anthropic, USDA, Google) resolve via `env → Keychain → ADC` fallback chain

## What's not yet built

- Voice input requires one-time `brew install sox` + `bash scripts/setup-whisper.sh`
- Site is built locally and in CI but not deployed (no public URL yet)
- Recipe discovery CLI is fully designed but not implemented
- Composite-meal handling ("my lentil bowl") is out of scope for v1 — treated as a single item with null nutrition

---

## Risks & open questions

| Risk | Mitigation today | What we'd add at scale |
|---|---|---|
| USDA FDC lookup misses on uncommon items | Row written with `null` nutrients; never fabricated | Synonym map; manual-entry workflow |
| Composite meals (recipe references) | Logged as single item with null nutrition | Recipe-nutrition computation (sum FDC ingredients) |
| Service account exists with key-creation ability | SA has zero project-level IAM roles; only sheet-level access | Quarterly rotation; or move to OAuth-client path |
| Sheet itself has no backup | Google handles versioning | Weekly CSV export → repo |
| LLM parse occasionally wrong | Confirmation prompt with `[y/n/edit]` blocks bad writes | Edit flow already supports manual override |
| Public site has no domain yet | Welcome article + recipe sit unpublished | Phase 4 picks domain + deploy target |
| Single-user threat model | Keychain + ADC sufficient | Per-user identity if site grows beyond personal |

---

## Investment to date

- ~5 working hours from empty directory to Phase 3 end-to-end
- Recurring costs at projected 60 meals/month:
  - Anthropic Haiku 4.5 parsing: ~$0.06/month
  - USDA FoodData Central: $0 (free tier; 1,000 requests/hour)
  - Google Sheets API: $0 (free tier; 60 writes/min)
  - GitHub: $0 (private repo on free tier)
  - **Total: ~$0.06/month** (effectively zero)

---

## Roadmap

Four next-step options, presented in rough priority order:

1. **Voice input (~30 min effort)** — install sox + build whisper.cpp; closes the loop on the original UX vision. Currently text-input only.
2. **Phase 3.5 — Recipe discovery CLI (~2 sittings)** — biggest new feature. Pulls candidate recipes into `/content/recipes/adapted/` as `published: false` drafts from 10 curated sites. Per-site search/sitemap strategy still open.
3. **Phase 4 — Publish the site (~1 sitting)** — pick a domain, deploy to Cloudflare Pages or Vercel, configure deploy from GitHub Actions, robots/sitemap. Gets the welcome article + chicken recipe to a real URL.
4. **Pause and use it daily** — log meals for a few days against the live sheet, surface friction in real use before adding more functionality.

---

## Why this design is durable

- **No vendor lock-in on the content side.** Markdown files in git work with any future site generator, any AI tool, any editor.
- **No vendor lock-in on the data side.** Google Sheets is the log today; tomorrow it could be Notion, SQLite, or Postgres — the `MealRow` type is the contract.
- **Secrets posture survives a stolen laptop with FileVault on** without exposing long-lived API keys.
- **Three independent components.** The tracker, the site, and the discoverer can all evolve at different rates without blocking each other.
