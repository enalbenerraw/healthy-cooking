# Found recipe write-ups

A **found** recipe is one you cook from someone else's site and want to
promote — with full credit and a link back — **without reproducing it**. The
page shows your own write-up, the ingredient list (facts), your photo and
rating, and a prominent link to the source for the full method. The method
itself never lives here.

This is the third recipe subtype, alongside `original` (yours) and `adapted`
(theirs, changed by you). Found entries live in `content/recipes/found/`.

## The no-reproduction rule, enforced by structure

US copyright treats an ingredient **list** as uncopyrightable facts, but the
**instructions and headnotes** are protected expression. So a found entry is
built so the method simply has no home:

- There is **no instructions/method field** on any recipe — never has been.
- The ingredient list renders from the structured `ingredients:` frontmatter
  (facts), not from prose.
- The body is **your write-up only**. Don't paste the source's steps or
  headnote into it.
- The source's own description is **not** carried into `summary` for found
  entries — write your own one-liner.
- `source.url` is **required** (the build fails without it) and renders as a
  prominent "Full recipe & method at <source> →" link.

## What the published page shows

- Your write-up (the markdown body)
- Your photo (`image`) and rating (`rating`, 1–5 → ★ stars), both optional
- **Ingredients** — from the structured frontmatter (facts, per serving)
- A prominent **source credit + "full recipe & method" link**

## Two ways to create one

### By hand

```sh
cp content/_templates/recipe-found.md content/recipes/found/<slug>.md
```

Fill the frontmatter — `source` (author + url, required), `meal_type`,
`ingredients` (per single serving), optional `image`/`rating` — and write a
few lines in the body. Keep `published: false` until you're ready (flipping
to `true` is a deliberate, confirmed step).

### From discovery

Discover a recipe and route it straight to a found write-up:

```sh
pnpm discover "tofu, soba, spinach" --site=loveandlemons.com --save --found
pnpm discover:normalize <slug>      # converts prose → structured, writes found/
```

`--found` marks the inbox draft `subtype: found`; `normalize` then writes it
to `content/recipes/found/` with a **write-up scaffold body** (no method) and
a blank summary for you to fill. The factual ingredient list is structured
for you; the source's prose is left behind.

## It's loggable, too

Every found entry carries `meal_type` + structured `ingredients`, so it logs
like any other recipe:

```sh
pnpm log:recipe <slug>
```

(See [docs/recipe-logging.md](./recipe-logging.md). `log:recipe` searches
`original/`, `adapted/`, and `found/`.)

## Optionally link an article to it

A longer "I made this" article can point at a found entry. Set `recipe:
<slug>` in the article's frontmatter; the article page renders a link to the
recipe (when the recipe is published).

## See also

- [docs/recipe-logging.md](./recipe-logging.md) — logging recipes by slug.
- The discovery flow and reuse-safety rules in
  [PROJECT.md](../PROJECT.md) §8.
