# CLAUDE.md — conventions for this repo

Loaded into context for every Claude Code session in this repo. Read
[PROJECT.md](./PROJECT.md) for the full plan, architecture, and phased build
sequence — this file holds only the conventions.

## Current phase

**Phase 1 complete.** Astro 5 site under `/site` reads from `/content` via the
Content Layer `glob` loader. Three collections (article, research, recipe)
with Zod schemas. First article + first recipe published. GitHub Action
type-checks and builds on every push.

Next: **Phase 2 — Tracker, dry-run mode.** `tracker/` workspace with
`pnpm log --dry-run`: record audio, whisper.cpp transcribe, Claude Haiku
parse, USDA FDC lookup, print the row it *would* write. No Sheets call yet.

## Working with the site

- `pnpm dev` — Astro dev server (HMR for content + components)
- `pnpm build` — static build into `site/dist/`
- `pnpm check` — TypeScript + Astro type-check
- Adding content: copy a file from `/content/_templates/` into the
  appropriate collection dir, fill the frontmatter, write the body.
- A bad frontmatter fails the build (Zod). That's intentional.

## Repo layout (planned — see PROJECT.md §5 for the full tree)

- `/content` — markdown source of truth (articles, research, recipes)
- `/site` — Astro static site (Phase 1)
- `/tracker` — CLI food logger (Phase 2+)
- `/discovery` — CLI recipe discovery (Phase 3.5; writes drafts to `/content/recipes/adapted/`)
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

**Discovery drafts.** Recipes pulled by the discovery CLI always land as
`published: false` in `/content/recipes/adapted/`. Never republish the source's
prose verbatim; ingredient lists (facts) are fine. Respect `robots.txt` and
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
