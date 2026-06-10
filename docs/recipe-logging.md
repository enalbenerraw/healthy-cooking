# Logging your go-to meals by name

If you eat the same handful of meals over and over, you don't need to dictate
their ingredients every time. Save each one as a **recipe file** once, then
log it with a single command using its **slug**:

```sh
pnpm log:recipe lemon-herb-chicken-with-kale-and-white-beans
```

This loads the recipe's `ingredients` and logs them with the **exact grams**
you measured — no microphone, no transcript, **no AI estimation of
portions**. The only thing that leaves your laptop is the FDC nutrition
lookup (same as voice logging). It's the fastest, most accurate path for
repeating meals.

> The flag is `--recipe <slug>`; `pnpm log:recipe <slug>` is just the alias.
> Both do the same thing.

## How it works

A "slug" is simply the recipe's **filename without `.md`**, in any of the
recipe subcollections — `content/recipes/{original,adapted,found}/`. So
`content/recipes/original/tofu-stir-fry.md` is logged with
`pnpm log:recipe tofu-stir-fry`, and an adapted recipe from discovery logs
the same way by its slug. Slugs must be unique across the three collections
(a duplicate slug fails with an "ambiguous" error rather than guessing).

```
content/recipes/{original,adapted,found}/<slug>.md
                                    ──►  read ingredients (exact grams)
                                    ──►  USDA FDC lookup per ingredient
                                    ──►  [y/n/edit] confirm  ──►  Sheet
```

Everything after the read is identical to voice logging — same nutrition
lookup, same confirm step, same row shape. The difference is the portions
come from your file, not from a spoken estimate.

## Prerequisites

The tracker only needs to be set up once (it's the same setup as voice
logging — you can skip `sox` and whisper.cpp, since this path uses neither):

- Google Sheets auth — see
  [docs/google-sheets-setup.md](./google-sheets-setup.md).
- Sheet IDs in `.env` at the repo root (`SHEETS_ID`, optionally
  `SHEETS_ID_TEST`). See the one-time setup in
  [docs/voice-logging.md](./voice-logging.md#one-time-setup).

## Step 1 — Create a recipe file

Copy the template and give it a slug-friendly filename (lowercase,
hyphen-separated — that name *is* the command you'll type):

```sh
cp content/_templates/recipe.md content/recipes/original/tofu-stir-fry.md
```

Fill in the frontmatter. The tracker only reads three things — `title`,
`meal_type`, and `ingredients` — but the file also lives in the site's
content collection, so keep the rest of the template intact (set
`published: false` to keep it off the public site; it still logs fine):

```yaml
---
title: Crispy tofu stir-fry with broccoli
type: recipe
subtype: original
published: false           # false = private, used only for logging
date: 2026-06-01
tags: [tofu, weeknight]
summary: Weeknight tofu and broccoli over rice.
meal_type: dinner          # the default the tracker logs it under
ingredients:
  - name: firm tofu        # keep names generic so USDA FDC matches
    qty: 0.5
    unit: block
    grams: 200             # exact grams for ONE serving
  - name: broccoli
    qty: 1
    unit: cup
    grams: 90
  - name: jasmine rice
    qty: 0.75
    unit: cup
    grams: 140
  - name: soy sauce
    qty: 1
    unit: tbsp
    grams: 16
---
```

### Frontmatter logs; the body renders

A recipe file has two parts, and they serve different consumers:

- **Frontmatter** (between the `---` fences) — including the structured
  `ingredients:` block — is read by the **tracker** for logging. It does
  **not** appear on the website.
- **Body** (everything *below* the closing `---`) is the markdown the
  **website page** renders.

So for a **logging-only** recipe, frontmatter alone is enough — leave
`published: false` and the body can stay empty. But if you **publish**
(`published: true`), add body content too, or the page is just a title. The
template ships a body scaffold; restate the ingredients there as readable
prose and add the method:

```markdown
A quick weeknight stir-fry — crispy tofu, broccoli, jasmine rice.

**Serves 2.**

## Ingredients

- ½ block firm tofu
- 1 cup broccoli
- ¾ cup jasmine rice
- 1 tbsp soy sauce

## Method

1. Press and cube the tofu; crisp in a hot pan.
2. Add broccoli and a splash of water; steam-fry until tender.
3. Toss with soy sauce; serve over rice.
```

(The body ingredients are prose for readers; the frontmatter `ingredients:`
are the exact grams for logging. Keep them consistent.)

**Shortcut — auto-draft the body.** If you saved an `original` recipe with
frontmatter only and don't want to hand-write the body, run:

```sh
pnpm recipe:draft <slug>
```

Claude drafts a polished title, a summary, and a body (intro + readable
ingredients + a *suggested* method) from your structured ingredients, with a
`[y/n/edit]` review. It only fills an empty body (won't overwrite your prose)
and only works on `original` recipes. The method is a suggestion — review and
fix the steps before publishing; it's your recipe.

Three rules that make recipes log cleanly:

1. **`grams` is per single serving.** `log:recipe` logs the recipe as **one
   meal**. If you ate two servings, bump the rows at the `[y/n/edit]` step
   (see [Servings](#servings) below). Weigh once, reuse forever.
2. **Name ingredients generically** — `"egg"`, `"broccoli"`, `"chicken
   thigh"` — so the USDA search lands on the canonical whole-food entry.
   `"Trader Joe's organic broccoli florets"` will miss.
3. **Every ingredient needs `name`, `qty`, `unit`, and a positive
   `grams`.** `qty`/`unit` are for human readability in the sheet; `grams`
   is what actually scales the nutrition. At least one ingredient is
   required.

## Step 2 — Preview with `--dry-run` (recommended the first time)

Before trusting a new recipe, dry-run it. This does the full FDC lookup and
prints the rows it *would* write, but never touches Sheets — so you can
confirm each ingredient matched a sensible FDC entry:

```sh
pnpm log:recipe tofu-stir-fry --dry-run
```

## Step 3 — Log it

```sh
pnpm log:recipe tofu-stir-fry
```

You'll get the same `[y/n/edit]` confirmation as voice logging before
anything is written to the live sheet.

## Finding your slugs

Your recipes are just files — list them anytime, across all collections:

```sh
ls content/recipes/{original,adapted,found}/
```

Each filename (minus `.md`) is a slug you can pass to `log:recipe`.

## A worked example

Logging the bundled example recipe, in `--dry-run`:

```text
$ pnpm log:recipe lemon-herb-chicken-with-kale-and-white-beans --dry-run
📖 Recipe: Sheet-pan lemon-herb chicken thighs with kale and white beans (lemon-herb-chicken-with-kale-and-white-beans)
   meal_type: dinner
     - 1 piece chicken thigh (225g exact)
     - 0.25 can cannellini beans (106g exact)
     - 1 cup kale (35g exact)
     - 1 clove garlic (4g exact)
     - 0.5 tbsp olive oil (7g exact)
🍎 Looking up nutrition (USDA FoodData Central)...
   chicken thigh    → fdc:2646171 "Chicken, thigh, boneless, skinless, raw"
   kale             → fdc:168421  "Kale, raw"
   garlic           → fdc:1104647 "Garlic, raw"
   olive oil        → fdc:1750351 "Oil, olive, extra light"
📊 DRY RUN — would write 5 row(s):
   ...
```

Notice the portions print as `(… exact)` — that's the tell-tale sign you're
on the exact-grams path, not the voice estimator.

## Servings

The convention is **`grams` = one serving**, and `log:recipe` logs **one
serving**. Ate more?

- At the `[y/n/edit]` prompt, type `edit` (or `e`) to open the rows as JSON
  in your `$EDITOR`. Double the `grams` (and `qty`) on each row, save, close.
- Or log it once now and a second time later — two single-serving entries.

## Variants

| Command | What it does |
|---|---|
| `pnpm log:recipe <slug>` | Log the recipe to the **live** sheet (with confirm). |
| `pnpm log:recipe <slug> --dry-run` | Full lookup + preview, **never** writes. |
| `pnpm log:recipe <slug> --test` | Write to `SHEETS_ID_TEST` instead of live. |
| `pnpm log:recipe <slug> --yes` | Skip the `[y/n/edit]` confirm. Safe here — the input is your own measured file. |
| `pnpm log:recipe <slug> --nutrition` | Print the recipe's **per-serving** macros (sum of FDC lookups across its ingredients). Read-only — never records, parses, or writes. Ingredients with no FDC match are flagged, never guessed. |

## Building your top 10

The payoff is turning your rotation into a menu of one-liners:

1. List the ~10 meals you cook on repeat.
2. For each, weigh the ingredients **once** at a single serving and copy
   the template into `content/recipes/original/<slug>.md`.
3. Use short, memorable slugs you'll actually type —
   `salmon-rice-bowl`, `chicken-caesar`, `chickpea-curry`.
4. `--dry-run` each one to confirm the FDC matches look right.

From then on, logging dinner is `pnpm log:recipe salmon-rice-bowl` instead
of a paragraph of dictation.

## Troubleshooting

- **`Recipe not found: …`** — the slug doesn't match a file in any of
  `content/recipes/{original,adapted,found}/`. The error lists every folder
  it checked; run `ls content/recipes/{original,adapted,found}/` for the
  exact filename (minus `.md`).
- **`slug … is ambiguous`** — the same slug exists in more than one
  collection. Rename one so each slug is unique; the loader refuses to guess.
- **`invalid frontmatter`** — the YAML is missing a required field or has a
  bad value (e.g. `grams: 0`, an empty `name`, or a `meal_type` outside
  `breakfast`/`lunch`/`dinner`/`snack`). The error lists each problem;
  compare against `content/_templates/recipe.md`.
- **An ingredient shows `null` macros** — USDA FDC either didn't match or
  matched an entry with incomplete data (some Foundation entries omit
  kcal/fiber — extra-light olive oil is a common one). The row is written
  with `null` rather than a fabricated number. Fix by renaming the
  ingredient to something FDC indexes well, or `edit` the row at the confirm
  step. The tracker never guesses macros.
- **Portions look doubled/halved** — remember `grams` is per single
  serving; adjust at the `[y/n/edit]` step for the amount you actually ate.

## See also

- [docs/voice-logging.md](./voice-logging.md) — the voice/`--text` path for
  one-off meals.
- [docs/google-sheets-setup.md](./google-sheets-setup.md) — Sheets auth.
