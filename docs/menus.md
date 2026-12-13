# Weekly menus & the menu-development planner

A **menu** is a published plan for one week of eating, built around a
key-ingredient focus and balanced against daily nutrition targets. Menus live
in `content/menus/`, render at `/menus`, and are written about afterward in
`articles/`.

This doc covers two things: the **menu content type** and the **planner CLI**
(`pnpm menu`) that builds menus from a spoken/typed session. Both are live. The
planner is deliberately a *layer over the pieces that already exist* — the
tracker's voice + parse stack, discovery's ranking, and FDC nutrition — not a
rewrite.

Read [docs/household-profile.md](./household-profile.md) first for household
composition, dietary constraints, and the 5-day prep-day framework — the
planner's `targets.config.ts` only covers Blane's solo biometric/calorie
targets, not who's eating what.

## The menu content type (live now)

Each menu is a markdown file validated by the `menus` collection schema in
`site/src/content.config.ts`. Start from `content/_templates/menu.md`.

Frontmatter shape:

- `title`, `summary`, `date`, `tags` — as elsewhere.
- `week_start` — the Monday of the week (UTC date); the page renders the
  inclusive 7-day range.
- `focus_ingredients: string[]` — the ingredients you named for the week (≥1).
- `targets` — daily `{kcal, protein_g, carbs_g, fat_g, fiber_g}` the week is
  judged against (optional; omit to render without a comparison). **Derived
  from your stats, never invented** — see "Targets" below.
- `days[]` — each `{label, meals[]}`. A meal is **either** a library recipe
  (`recipe:` slug → `/content/recipes/<slug>`, e.g. `original/breakfastsmoothie`)
  **or** a discovered dish (`source:` external URL). Per-meal nutrition
  (`kcal`/`protein_g`/…) is FDC-derived per serving; `null` marks an FDC miss
  (counted as 0, surfaced — never fabricated, same rule as the tracker).
- `article` — optional slug of the post-week write-up; renders a link.

The page (`site/src/pages/menus/[...slug].astro`) renders the prose body as a
headnote, then each day as a table of meals with per-day totals and, when
`targets` is set, a "vs target" delta. Library meals link to their recipe page;
discovered meals link out. `published: false` keeps drafts off the public site
until you flip them (never flipped without your explicit say-so).

## The planner CLI (`pnpm menu`) — live

The `/planner` workspace, sibling to `tracker` and `discovery`, exposes
`pnpm menu`. Run it with `--text` or by voice:

```
pnpm menu --text "this week: salmon, lentils, kale, tofu — weeknight dinners"
pnpm menu                        # records + transcribes via whisper.cpp
pnpm menu --text "…" --dry-run   # full run, prints the plan, writes nothing
pnpm menu --text "…" --days 5    # plan fewer days (default 7, Mon-first)
pnpm menu --text "…" --yes       # skip the [y/n] write confirmation
pnpm menu --text "…" --slug foo  # override the filename slug
```

It runs the five stages below and writes a `published: false` draft to
`content/menus/<iso-week>-<slug>.md` for you to review, fill any **TODO** slots,
and publish explicitly. End-to-end flow:

### 1. Input — name the week's focus

Voice or text, mirroring the tracker:

```
pnpm menu --text "this week: salmon, lentils, kale, tofu — mostly weeknight dinners"
pnpm menu                      # records, transcribes via whisper.cpp
```

Reuse `tracker/src/record.ts` + `tracker/src/transcribe.ts` for voice, and the
`messages.parse()` + `zodOutputFormat` pattern from `tracker/src/parse.ts`
(Claude Haiku) to extract `{ focus_ingredients[], constraints }` (dish types,
meals/day, notes).

### 2. Targets — derive daily allowances from your stats ✅ shipped

**Built.** `planner/src/targets.ts` `computeTargets(profile)` derives the daily
targets from `planner/src/targets.config.ts`; `pnpm menu:targets` prints them
with the work shown. Targets are **computed, cited, never LLM-invented** (the
same posture the repo takes toward FDC nutrition). The derivation:

- **Calories** — Mifflin–St Jeor BMR × activity factor − deficit:
  `BMR = 10·kg + 6.25·cm − 5·age + s` (s = +5 male / −161 female), ×1.2
  (sedentary) … ×1.9 (very active), then subtract the goal's daily deficit;
  rounded to 50. Source: Mifflin MD, St Jeor ST, et al., *Am J Clin Nutr* 1990.
- **Protein** — `dailyProteinTargetG` from the config, treated as a floor.
  (The 0.8–1.6 g/kg RDA band is the reference; Blane's 100 g target sits right
  at the 0.8 g/kg floor for his current weight.) Source: USDA/NASEM DRI.
- **Fiber** — 14 g per 1,000 kcal. Source: USDA Dietary Guidelines / DRI.
- **Fat** — `fatPercentOfKcal` of target kcal (within the 20–35% AMDR).
- **Carbs** — the remaining calories (lands within the 45–65% AMDR).

Blane's resolved profile (in the config): 57 / male / 6′3″ / 275 lb / lightly
active. An **explicit 2,400 kcal target** (`targetKcalOverride`) is set for now,
which implies a ~−567 kcal/day deficit (≈1.1 lb/week); with a 100 g protein
floor and 30% fat that gives **2,400 kcal, 100 g P, 320 g C, 80 g F, 34 g
fiber**. Leaving `targetKcalOverride` undefined instead derives the target from
`dailyDeficitKcal`. `planner/src/targets.test.ts` pins these so the formula
can't silently drift. Edit the config and rerun `pnpm menu:targets` to retune.

### 3. Select meals — library first, then discover ✅ shipped

- **Library first.** `planner/src/library.ts` loads every loggable recipe
  across `content/recipes/{original,adapted,found}`; `planner/src/select.ts`
  ranks them per slot by focus-ingredient coverage (reusing
  `discovery/src/rank.ts` `detectWords`) and rotates matches across days for
  variety. Library recipes carry exact per-serving `ingredients[]` grams, so
  their nutrition is precise — `planner/src/nutrition.ts` `computeMealNutrition`
  sums them via `tracker/src/fdc.ts` `lookupFood`.
- **Fill gaps via discovery.** `planner/src/discover.ts` covers slots the
  library can't: it enumerates favorite-site URLs (`FavoriteSitesSource`),
  fetches + extracts JSON-LD recipes, ranks by focus coverage, and estimates
  nutrition by running the candidate's ingredient prose through
  `normalizeProse` (a file-free core factored out of `discovery/src/normalize.ts`)
  → `lookupFood`. These become `source:` meals.
- **Honest gaps.** A slot neither the library nor discovery can fill emits a
  clearly-marked `TODO:` stub with null macros. Null nutrition is never a
  fabricated 0 — the day validator surfaces it.

Honor the protein convention (CLAUDE.md): focus chicken/seafood, propose
plant-based (tofu/tempeh/legumes), **exclude beef and pork** — `rankCandidates`
drops beef/pork via its `EXCLUDED_PROTEINS` list. This is the *suggestion* path,
so the convention fully applies — unlike the tracker's "log what was actually
eaten" exemption.

> **Discovery yield is currently low.** `FavoriteSitesSource` enumerates site
> sitemaps in document order, not by ingredient, so an arbitrary slice of URLs
> rarely matches a given week's focus — most non-library slots stub out. This
> is the known infrastructure limitation an ingredient-targeted `WebSearchSource`
> (PROJECT.md backlog) is meant to fix; the planner already consumes whatever
> discovery surfaces, so it improves for free when that lands. Growing the
> library is the other lever.

> **FDC energy gotcha (fixed).** Foundation-dataset foods (chicken, lentils,
> oil) report energy only as Atwater factors (nutrient 957/958), not the
> `Energy (KCAL)` row (208) — so `lookupFood` was silently dropping their kcal
> (logging 0). `tracker/src/fdc.ts` `extractNutrients` now prefers 208 then
> falls back to 958/957. This fixed both the planner and the food tracker.

### 4. Validate — sum each day, compare to targets ✅ shipped

`planner/src/validate.ts` sums each day (`sumDay`; null macros count 0 and are
tallied as `missing`) and judges it against the targets (`validateDay`). A day
is "on target" only with no flags. The bands:

- **kcal** within ±10% of target (2,160–2,640 for the 2,400 goal).
- **protein** ≥ target (a floor — over is fine).
- **fiber** ≥ target (a floor).
- **fat / carbs** flagged only outside their AMDR (fat 20–35%, carbs 45–65% of
  the day's energy).
- A day with **any missing meal nutrition** is always flagged — its total is an
  unreliable floor.

The CLI prints a per-day report (`✓`/`⚠` with the offending flags) before the
write step.

### 5. Write — draft to the menus collection ✅ shipped

`planner/src/emit.ts` `buildMenu` renders schema-valid frontmatter (upcoming
Monday `week_start`, `published: false`, derived `targets`, `days[]`) plus a
prose body scaffold; `writeMenu` writes `content/menus/<iso-week>-<slug>.md`
(refusing to overwrite). A `[y/n]` confirmation gates the write (skip with
`--yes`; preview with `--dry-run`). Publishing stays a separate, manual,
explicit step. Afterward you cook the week, then write an article and set the
menu's `article:` slug to cross-link.

## Weekly digest (`pnpm --filter planner digest`) — live

The same targets, looking **backward** at what you actually logged. A read-only
summary of an ISO week's food log:

```
pnpm --filter planner digest                 # current week → data/digests/<iso-week>.md
pnpm --filter planner digest --dry-run       # print it, write nothing
pnpm --filter planner digest --week 2026-W23 # backfill a past week
pnpm --filter planner digest --test          # read SHEETS_ID_TEST
```

It renders per-day totals, **per-logged-day averages vs your targets** (so an
unlogged day doesn't drag the average down), a per-meal calorie split, and a
floor note if any row missed FDC. Output lands in `data/digests/<ISO-week>.md`
— the digest sibling of `log:backup`'s CSV, committed for history and **not**
rendered on the site (it's private; the `research` collection's required
citation `source` doesn't fit a personal log).

It lives in the planner CLI rather than `pnpm log` because it's the one command
that needs both the log (tracker) and the targets (planner): `planner` already
depends on `tracker`, so siting it here avoids a dependency cycle. The engine
(`tracker/src/digest.ts`, `weeklyDigest` + `formatDigestMarkdown`) is
targets-agnostic; the `digest` subcommand supplies `computeTargets(profile)`.
Like `log:backup`, it's a candidate for a weekly `launchd` schedule (Sunday
night, after the week closes) — see `docs/backup-schedule.md` for that pattern.

## Reuse map (so the next sitting is assembly, not a rewrite)

| Need | Reuse |
| --- | --- |
| Voice capture + transcription | `tracker/src/record.ts`, `transcribe.ts` |
| Structured parse (Claude Haiku) | `tracker/src/parse.ts` pattern (`messages.parse` + `zodOutputFormat`) |
| Nutrition lookup | `tracker/src/fdc.ts` `lookupFood` (+ its disk cache) |
| Day totals / formatting | `tracker/src/summary.ts` `sumTotals`, `formatTotals` |
| Recipe ranking / protein filter | `discovery/src/rank.ts` |
| Gap-fill recipe sources | `discovery/src/sources/*`, `fetch.ts`, `extract.ts` |
| `[y/n/edit]` review | `tracker/src/prompt.ts` / `discovery/src/prompt.ts` |
| Secrets (Anthropic/FDC) | `tracker/src/config.ts` env→Keychain resolution |

## Open items to settle when building the CLI

- ✅ **Your stats** — captured in `planner/src/targets.config.ts`.
- ✅ **Calorie target** — explicit 2,400 kcal/day (implies ~−567/day,
  ≈1.1 lb/week). `dailyDeficitKcal` 750 kept as the fallback derivation.
- ✅ **Protein target** — 100 g/day floor (≈0.8 g/kg RDA reference at current
  weight).
- ✅ **Eating windows per day** — 3 meals + 2 snack windows (5 slots). Protein
  spreads across them toward the 75 g/day floor; the per-meal ~25 g is a
  guide, not a hard split.
- ✅ **Tolerance bands** — settled: kcal ±10%, protein & fiber as floors, fat &
  carbs against their AMDR (see step 4). Encoded in `planner/src/validate.ts`.

## Decision note

The original PROJECT.md §2 listed "no calorie targets / coaching" as a v1
non-goal. Menus deliberately revisit that: targets here are a *nutritional
accuracy check on a menu*, computed from your own stats against published DRI
references — not generalized coaching advice. Recorded in PROJECT.md's
decisions log.

## Backfilling nutrition (`pnpm menu:nutrition`)

Hand-authored menus start with blank macros. `pnpm menu:nutrition <slug>`
fills them from USDA FoodData Central using the tracker's own pipeline
(`prepareLog` in `tracker/src/log-core.ts`):

- **Library meals** (`recipe:` set) use the recipe's exact ingredient grams.
- **Planned dishes** go through the meal parser as one adult serving of the
  title, split into ingredients with estimated portions (the "count only my own
  plate" framing handles split plates). Claude estimates grams; every nutrient
  comes from USDA.
- **Misses** count as 0 and are written to `nutrition_misses:` on the meal.
  The menu page then shows that meal as a floor (`≥ N kcal`, misses on hover)
  and flags the day total. Never guessed.

```
pnpm menu:nutrition 2026-w51-dash-week --dry-run   # show the work, write nothing
pnpm menu:nutrition 2026-w51-dash-week             # review, then [y/n]
pnpm menu:nutrition 2026-w51-dash-week --yes       # skip the prompt
pnpm menu:nutrition 2026-w51-dash-week --force     # recompute filled meals too
```

Meals already carrying `kcal` are skipped unless `--force`. Meals resolve one
at a time: resolving a whole week concurrently bursts USDA into 503s. Each run
re-parses the titles, so portions (and totals) can shift slightly between runs.
Code: `planner/src/menu-nutrition.ts`.
