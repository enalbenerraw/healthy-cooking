# Weekly menus & the menu-development planner

A **menu** is a published plan for one week of eating, built around a
key-ingredient focus and balanced against daily nutrition targets. Menus live
in `content/menus/`, render at `/menus`, and are written about afterward in
`articles/`.

This doc covers two things: the **menu content type** (shipping now) and the
**planner CLI** that will build menus from a spoken/typed session (next
sitting). The planner is deliberately a *layer over the pieces that already
exist* — the tracker's voice + parse stack, discovery's ranking, and FDC
nutrition — not a rewrite.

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

## The planner CLI (next sitting)

A new `/planner` workspace, sibling to `tracker` and `discovery`, exposing
`pnpm menu`. End-to-end flow:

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

### 3. Select meals — library first, then discover

- **Library first.** Rank `/content/recipes` (`original`/`adapted`/`found`) by
  focus-ingredient coverage and protein preference, reusing
  `discovery/src/rank.ts`. Library recipes carry exact per-serving
  `ingredients[]` grams, so their nutrition is precise — sum the grams and look
  each up once via `tracker/src/fdc.ts` `lookupFood`.
- **Fill gaps via discovery.** For meals the library can't cover, call the
  existing `discovery` `RecipeSource` adapters + `rank.ts` against the favorite
  sites, then estimate nutrition from the extracted ingredient prose through
  `lookupFood`. These become `source:` meals in the menu.

Honor the protein convention (CLAUDE.md): focus chicken/seafood, propose
plant-based (tofu/tempeh/legumes), **exclude beef and pork**. This is the
*suggestion* path, so the convention fully applies — unlike the tracker's "log
what was actually eaten" exemption.

### 4. Validate — sum each day, compare to targets

Sum each day's meals (reuse the `sumTotals`/`DayTotals` shape from
`tracker/src/summary.ts`), compare to the targets, and flag days outside a
tolerance band. Iterate (swap a meal, adjust portions) until the week sits
within tolerance.

### 5. Write — draft to the menus collection

Emit `content/menus/<iso-week>-<slug>.md` (`published: false`) with the
`days[]`, computed per-meal nutrition, and the derived `targets`, then a
`[y/n/edit]` review (reuse the `ask`/`editJson` helpers — tracker
`prompt.ts` / discovery `prompt.ts`). Publishing stays a separate, manual,
explicit step. Afterward you cook the week, then write an article and set the
menu's `article:` slug to cross-link.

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
- **Tolerance bands** — what counts as "accurate" (e.g. ±10% kcal, protein ≥
  target, fiber ≥ target). Needed for the validation loop in step 4.

## Decision note

The original PROJECT.md §2 listed "no calorie targets / coaching" as a v1
non-goal. Menus deliberately revisit that: targets here are a *nutritional
accuracy check on a menu*, computed from your own stats against published DRI
references — not generalized coaching advice. Recorded in PROJECT.md's
decisions log.
