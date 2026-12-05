# Discovering recipe ideas from your favorite sites

`pnpm discover` crawls a curated list of favorite cooking sites, pulls the
structured recipe data off each page, and prints a ranked shortlist of ideas —
scored against ingredients you have on hand and filtered to your protein
preferences. It's the front door to the recipe library: the candidates you
like become drafts, which you normalize into `adapted/` or `found/` recipes.

This doc is the end-to-end how-to. For what happens *after* you save a
candidate, see [recipe-logging.md](./recipe-logging.md) and
[found-recipes.md](./found-recipes.md).

## TL;DR

```sh
# Browse ideas across all favorite sites, ranked by what you have:
pnpm discover "chicken, lemon, kale"

# Focus one site and keep it quick:
pnpm discover "tofu, soba" --site=loveandlemons.com --limit=5

# Save the ones you like, then turn a draft into a real recipe:
pnpm discover "salmon, dill" --site=seriouseats.com --save
pnpm discover:normalize <slug>        # → content/recipes/adapted/<slug>.md

# Skip the prompt — auto-save strong matches (score >= 70) straight to the inbox:
pnpm discover "salmon, dill, lemon" --auto-save=70
```

Weak matches are dropped by default (score floor `35`); raise the bar with
`--min-score` or keep everything with `--min-score 0`.

No API key is needed to discover — the crawl, extraction, and ranking are
pure HTTP + parsing. (Anthropic is only used later, by `discover:normalize`
and `recipe:draft`.)

## The two-stage flow

Discovery is deliberately split so nothing gets published by accident:

```
pnpm discover ... --save          pnpm discover:normalize <slug>
        │                                   │
   walk sites → extract →            inbox file → Claude Haiku converts
   rank → you pick                   prose ingredients → structured rows
        │                            + meal_type → [y/n/edit] review
        ▼                                   │
  discovery/inbox/<slug>.md  ───────────────┘──▶ content/recipes/adapted/<slug>.md
  (raw prose, published:false)                   (or found/ with --found)
```

1. **Discover** (`pnpm discover`) walks each favorite site, extracts recipe
   data, ranks the results, and — with `--save` — writes the ones you choose
   to `discovery/inbox/<slug>.md` as drafts (`published: false`, raw prose
   ingredients carried through). The Astro schema does **not** apply to inbox
   files.
2. **Normalize** (`pnpm discover:normalize <slug>`) reads an inbox draft, asks
   Claude Haiku to turn the prose ingredient lines into structured
   `{name, qty, unit, grams}` rows scaled to a single serving plus a
   `meal_type`, shows you a `[y/n/edit]` review, then writes the real recipe
   to `content/recipes/adapted/<slug>.md` (or `found/` with `--found`) and
   deletes the inbox file.

## `pnpm discover` — arguments and options

```
pnpm discover "<ingredients>" [options]
```

| Argument / option   | Meaning |
| ------------------- | ------- |
| `"<ingredients>"`   | Comma-separated list of ingredients you have or want to use. **Ranking signal, not a crawl filter** — see below. |
| `--web`             | Run an ingredient-targeted **web search** ahead of the favorite-site crawl, so the pool isn't limited to what a sitemap happens to list first. Uses Claude's `web_search` tool — reuses `ANTHROPIC_API_KEY` (no new secret), ~$0.01 per search. Ignored when combined with `--site` (which is a favorite-crawl restriction). See below. |
| `--site <host>`     | Restrict to one favorite site, e.g. `seriouseats.com`. Without it, all sites are walked. |
| `--limit <n>`       | Stop after fetching `n` candidate URLs **per site** (default `10`). With `--web`, the web-search stage yields up to `n` URLs total before the crawl begins. |
| `--type <kind>`     | `main` or `side` — boosts/filters by the recipe's category. |
| `--proteins <list>` | Comma-separated proteins you want, e.g. `chicken,shrimp`. Candidates with none of them are dropped. |
| `--min-score <n>`   | Drop candidates scoring below `n` (**default `35`**). Score ≈ ingredient-coverage % (+10 dish-type match, +5 protein), so `35` ≈ a third of your ingredients. Only applies when you pass ingredients; `--min-score 0` keeps everything. |
| `--auto-save <n>`   | Save candidates scoring `>= n` straight to the inbox — **no `--save`, no prompt**. Routes to `adapted/` (or `found/` with `--found`). Combine with `--save` to also pick from the rest interactively (auto-saved ones are skipped if re-picked). |
| `--save`            | After listing, prompt to save selected candidates to the inbox (destined for `adapted/`). |
| `--found`           | With `--save` or `--auto-save`, mark drafts `subtype: found` so normalize routes them to `content/recipes/found/` (credit + link, no adaptation). See [found-recipes.md](./found-recipes.md). |
| `--help`            | Show usage. |

### Ingredients steer the *ranking*, not the *crawl*

The favorite-sites crawler walks each site's sitemap (or recipe index) in its
own order — it does **not** search by keyword. So `"chicken, lemon"` doesn't
make it fetch chicken recipes; it makes it **score** whatever it extracts by
how many of those ingredients each recipe contains. `--type` and `--proteins`
work the same way: they rank and filter the extracted candidates, they don't
narrow what gets fetched. To bias *what's* crawled, use `--site` and re-run.

A practical consequence: to surface good matches you sometimes need a larger
`--limit` (more pages extracted = more chances to match), at the cost of time.

### `--web` *does* steer the crawl by ingredient

`--web` is the exception to the rule above. It adds a `WebSearchSource` that
asks Claude's `web_search` tool to find recipe pages **for the ingredients you
typed**, then prepends those URLs ahead of the favorite-site crawl. The two are
deduped into one list (web hits first), and everything still flows through the
same extract → rank pipeline, so the protein convention (no beef/pork) and
coverage scoring apply unchanged.

Use it when the favorite sites don't cover a focus ingredient well — the search
is targeted by construction, so a single `--web` run usually returns a handful
of on-topic recipe URLs instead of whatever a sitemap lists first. Cost is the
metered web-search fee (~$0.01/search, capped at 5 searches per run) plus a
small Claude Haiku token charge; in practice a few cents per `--web` run. On
any search/API failure the stage yields nothing and the favorite-site crawl
still runs, so `--web` never makes discovery worse than the default.

### `--limit` is per site

`--limit` counts candidate URLs **per site**, and it resets for each site. So
a bare `pnpm discover "..."` (all 9 sites) at the default limit can fetch up
to ~90 pages, one host at a time, with a 1-second per-host pause between
requests — easily a couple of minutes on a cold cache. Use `--site` to keep a
session fast and focused; the disk cache (below) makes re-runs nearly instant.

## How candidates are found

Each favorite site declares a discovery **strategy** (see
[`discovery/src/sites.ts`](../discovery/src/sites.ts)):

- **`sitemap`** — walk the site's sitemap (from `robots.txt`, an explicit
  sub-sitemap, or `/sitemap.xml`), following sitemap-index nesting up to a few
  levels. Most sites use this.
- **`category-index`** — for sites whose sitemap isn't recipe-friendly
  (Gordon Ramsay, Jamie Oliver): scrape recipe links off a browsable index
  page instead.
- **`rss`** — declared but not yet implemented; such a site warns and skips.

Every discovered URL is then run through that site's `urlPathPattern` (a
regex on the path) to keep recipe pages and drop listicles, category indexes,
and editorial posts before anything is fetched.

For each kept URL, the page is fetched and the recipe is extracted:

1. **schema.org `Recipe` JSON-LD** first (the clean, structured path).
2. **HTML microdata fallback** ([`scrape.ts`](../discovery/src/scrape.ts)) for
   "Article-only" sites that carry no Recipe JSON-LD — e.g. Love and Lemons,
   whose pages expose a `schema.org/Recipe` microdata card. Output marks these
   `via microdata`.
3. **LLM prose fallback** ([`prose.ts`](../discovery/src/prose.ts)) for sites
   with *no* structured data at all — just free-form prose (e.g. Brian
   Lagerstrom's Squarespace). Claude Haiku reads the page text and pulls out the
   ingredient list (facts only — never the method; `RecipeCandidate` has no
   instructions field). Output marks these `via prose (LLM)`.

   This rung costs money (one Haiku call per page), so it is **opt-in per site**:
   only sites with `prose: true` in [`sites.ts`](../discovery/src/sites.ts)
   attempt it, and only when rungs 1–2 came up empty.

   These three rungs are about *parsing* a page you've already fetched. A site
   that 403s the fetch is a separate problem — see **Getting past a WAF** below.

A page that yields none of the three is harmlessly skipped (`→ 0 recipe(s)`).

### Getting past a WAF (browser headers)

Some hosts front their content with a WAF that fingerprints request headers and
returns 403 to anything that doesn't look like a browser, even on paths their
own `robots.txt` allows. Food Network is one: its recipe pages carry clean
Recipe JSON-LD, but the honest discovery UA gets a 403 on every fetch (robots,
sitemap, page). No single header flips it — the WAF scores the completeness of a
browser-like set.

Setting `browserHeaders: true` on a site in [`sites.ts`](../discovery/src/sites.ts)
makes [`fetch.ts`](../discovery/src/fetch.ts) send a full Chrome header set to
that host. `robots.txt` is still fetched and honored — this changes the request
headers, not which paths we crawl (our UA token stays in robots' allow-all `*`
group). It's opt-in so the honest UA remains the default everywhere else.

Food Network's sub-sitemaps add a second wrinkle: they're `.xml.gz` served as
`application/gzip` with no `Content-Encoding`, so `fetch.ts` gunzips any body
whose first bytes are the gzip magic `1f 8b`.

## How candidates are ranked and filtered

[`rank.ts`](../discovery/src/rank.ts) scores every extracted recipe and splits
them into **kept** and **dropped**:

- **Excluded proteins are dropped automatically.** Per the project's protein
  preference (chicken/seafood focus; no beef/pork), any recipe whose ingredients
  trip `beef`, `pork`, `bacon`, `sausage`, `prosciutto`, etc. is dropped with a
  reason — regardless of `--proteins`.
- **`--proteins`** — if set, a recipe with none of the requested proteins is
  dropped.
- **`--type main|side`** — a clear category mismatch is dropped.
- **Score** = ingredient coverage × 100, `+10` if the dish type matches, `+5`
  if any allowed protein is detected. Coverage is the fraction of *your*
  listed ingredients found in the recipe (whole-word, simple plural-aware).
- **Below-floor candidates are dropped.** By default anything scoring below
  `35` (≈ a third of your ingredients) is dropped with a `score N below floor 35`
  reason. Tune with `--min-score`; `--min-score 0` keeps everything.
- Kept candidates sort by score (ties broken alphabetically). Dropped ones are
  listed at the end with their reasons, so nothing disappears silently.

With no `"<ingredients>"`, coverage is 0 for everything — the list is still
useful for browsing a site, just unranked by ingredient. The score floor only
applies when you pass ingredients (otherwise it would drop everything), so
browsing a site bare still works.

## Reading the output

```
[1] 30-Minute Harissa-Honey Salmon Rice Bowl  (score=55, coverage=50%, protein=salmon)
    source:      https://www.seriouseats.com/harissa-honey-salmon-rice-bowl-recipe-11989431
    host:        seriouseats.com
    category:    Entree, Dinner
    cuisine:     American
    matched:     lemon
    ingredients: 14
      - 6 tablespoons (90 ml) harissa paste (see notes)
      ... and 9 more
```

- `score` / `coverage` / `protein` / `matched` — the ranking signals above.
- `source` — the URL (this is what gets credited and linked).
- `ingredients: N` with the first five lines previewed — the raw prose that
  normalize will later structure.

## Saving and the next step

Add `--save` and, after the list prints, you'll be prompted:

```
Save to inbox as adapted? (comma-separated indexes, 'all', or empty to skip):
```

Enter `1,3`, `all`, or nothing. Picks are written to
`discovery/inbox/<slug>.md`. Then, for each:

```sh
pnpm discover:normalize <slug>     # convert → content/recipes/adapted/<slug>.md
pnpm discover:normalize            # (no slug) list what's in the inbox
```

To skip the prompt entirely, `--auto-save <n>` writes every candidate scoring
`>= n` to the inbox automatically (no `--save` needed). Those entries are tagged
`auto-save` in the printed list. You can still add `--save` alongside it to pick
from the remaining (sub-threshold) candidates interactively — anything already
auto-saved is skipped if you re-select it.

`--found` instead routes the draft to a [found write-up](./found-recipes.md)
(`content/recipes/found/`, credit + link, no method). New recipes stay
`published: false` until you deliberately flip them.

> A discovered/normalized recipe is loggable like any other:
> `pnpm log:recipe <slug>` — see [recipe-logging.md](./recipe-logging.md).

## The favorite sites

Curated in [`discovery/src/sites.ts`](../discovery/src/sites.ts) (use the
`host` value with `--site`):

| Site | `--site` host | Strategy | Notes |
| ---- | ------------- | -------- | ----- |
| Serious Eats | `seriouseats.com` | sitemap | Best-in-class JSON-LD. |
| Preppy Kitchen | `preppykitchen.com` | sitemap | Baking + dinners. |
| Billy Parisi | `billyparisi.com` | sitemap | Italian-leaning. |
| Barefoot Contessa | `barefootcontessa.com` | sitemap (recipes sub-sitemap) | Classic. |
| Gordon Ramsay | `gordonramsay.com` | category-index | Meat-heavy; protein filter earns its keep. |
| Jamie Oliver | `jamieoliver.com` | category-index | Broad. |
| Bon Appétit | `bonappetit.com` | sitemap | Some paywalled pages → partial JSON-LD. |
| Rainbow Plant Life | `rainbowplantlife.com` | sitemap (`post-sitemap.xml`) | Vegan; great for plant-based swaps. |
| Love and Lemons | `loveandlemons.com` | sitemap | Vegetarian-leaning; extracted via microdata fallback. |
| Brian Lagerstrom | `brianlagerstrom.com` | sitemap | No structured data; extracted via LLM prose fallback (`prose: true`). Ingredient lines include gram weights. |
| Food Network | `foodnetwork.com` | sitemap (gzipped sub-sitemaps) | Clean JSON-LD; fetched via `browserHeaders: true` past a 403 WAF. Meat-heavy; protein filter earns its keep. |

To add or change a site, edit `FAVORITE_SITES` (each entry needs a `strategy`
and a `urlPathPattern`; verify the pattern against a few real URLs).

## Good manners (built in)

The fetcher ([`fetch.ts`](../discovery/src/fetch.ts)) is polite by default:

- **Respects `robots.txt`** per host (disallowed URLs are skipped, shown as
  `robots-blocked`).
- **Rate-limits** to at least 1 second between requests to the same host.
- **Caches** every response on disk by URL in `discovery/.cache/` with a
  **7-day TTL**, so re-running a query is fast and doesn't re-hit the sites
  (cached rows are flagged `(cached)`).
- Identifies itself with a descriptive `User-Agent` by default. Hosts with
  `browserHeaders: true` (see **Getting past a WAF** above) instead receive a
  browser header set, but `robots.txt` is still honored for them — the change is
  the request headers, not which paths we'll crawl.

## Secrets

- **`pnpm discover`** — none. Pure crawl + parse.
- **`pnpm discover:normalize`**, **`pnpm recipe:draft`**,
  **`pnpm discover:check-provenance`**, and **`pnpm import:paprika`** —
  require `ANTHROPIC_API_KEY` (env var or Keychain
  `healthy-cooking/anthropic`); they call Claude Haiku. See the secrets
  notes in [CLAUDE.md](../CLAUDE.md).

## Importing from Paprika

`pnpm import:paprika <export.paprikarecipes> [--dry-run] [--yes] [--limit <n>]`
bulk-imports a Paprika 3 library export straight into `content/recipes/`,
reusing the same Claude Haiku ingredient-normalizer that backs
`pnpm discover:normalize` — one call per recipe converts its prose
ingredient lines into the structured `{name, qty, unit, grams}` rows the
tracker needs, plus a `meal_type` guess.

Export from Paprika 3 (Mac) as **Paprika Recipe Format**
(`.paprikarecipes`) — a zip of gzip-compressed JSON, one file per recipe.
The HTML export isn't supported; it'd mean scraping formatted markup
instead of reading structured fields.

Each recipe is classified by whether Paprika recorded a source URL:

- **Has a source URL** → imported as `found` in
  `content/recipes/found/<slug>.md`: a `source` block (author/url, license
  left blank for you to fill in), structured ingredients, and a body seeded
  with your Paprika notes if you had any (otherwise a placeholder). The
  source's directions are **never** carried over — same no-reproduction
  rule as `discover:normalize`'s `found` path; the page links out for the
  method instead.
- **No source URL** → imported as `original` in
  `content/recipes/original/<slug>.md`: since there's no one else's IP to
  respect, Paprika's own directions and notes are carried straight into the
  body's `## Method` / `## Notes` sections.

A recipe with no ingredient lines at all is skipped (nothing for the
tracker to log, and the site schema requires at least one ingredient) and
listed in the summary with a reason — nothing is silently dropped. Slugs
are deduped against the whole library (`original`/`adapted`/`found`
together, since a slug must be unique across all three for
`pnpm log:recipe <slug>` to resolve it).

Everything lands `published: false` — importing 86 recipes doesn't publish
86 pages; review and flip `published: true` by hand per the standing
"never auto-publish" rule.

Flow:

1. Parses the export and normalizes every recipe's ingredients (progress
   printed to stderr — with dozens of recipes this takes a few minutes,
   one Haiku call per recipe).
2. Prints a one-line-per-recipe summary (subtype, meal type, ingredient/skip
   counts) plus anything that failed to normalize or had no ingredients.
3. Asks a single "write N files?" confirmation (not one per recipe) — `-y`/
   `--yes` skips it for a trusted rerun.
4. `--dry-run` stops after the summary; nothing is ever written.
5. `--limit <n>` caps how many recipes are processed — use it to sanity-check
   a handful before committing to a full library import.

Paprika-saved photos are **not** imported (most are copies of the source
site's own photo — the same copyright concern the no-reproduction rule
exists for); recipes keep whatever `image` the `found`/`adapted` convention
already supports (none, by default, from this path).

Reclassify individual imports afterward if the `found` vs `original`
default guessed wrong for a specific recipe (e.g. you know you meaningfully
reworked a clipped recipe — change `subtype` to `adapted` and move the file
to `content/recipes/adapted/`), or fill in a blank `summary`/write-up
before publishing.

## Provenance check

`pnpm discover:check-provenance [slug...] [--all]` confirms an
`adapted`/`found` recipe's write-up is the owner's own words, not a
near-copy of its source. Drafts are checked too, because every committed
file is public: an unwritten draft (empty or still the template) passes,
but a draft carrying the source's prose fails just as a published one does. It's also the check the `pre-push` hook runs
automatically (`docs/deploy.md`) — the hook scopes it to files that changed
in the push; a manual run with no args scopes to files changed since the
branch's upstream (or `origin/main`), falling back to every
recipe if that can't be resolved. `--all` forces the full sweep; specific
slugs check just those files.

Two tiers, cheapest first:

1. **Placeholder/emptiness check** (no network). `normalize.ts`'s generated
   scaffold leaves a placeholder — `## Notes` for `adapted/`, the whole body
   for `found/` — that's meant to be replaced with real commentary. An
   unedited placeholder, or a checkable section that's empty/near-empty,
   is flagged immediately.
2. **Live wording-similarity check.** Only if tier 1 passes: re-fetches
   `source.url` (the same `fetchUrl` used by discovery itself, so
   robots.txt and rate-limiting still apply) and asks Claude Haiku whether
   the write-up's *wording* — not its facts, which naturally overlap for
   the same dish — substantially reproduces the source's own phrasing.

It re-fetches rather than trusting discovery's own HTML cache
(`discovery/.cache/`, 7-day TTL, keyed by URL) because that cache isn't
tied to a recipe's publish lifecycle — `published: true` is always a
deliberate, unhurried hand-edit (see CLAUDE.md), so by the time it happens
the cached copy has almost certainly expired.

Exit codes: `0` clean (including "nothing to check" and a gracefully
skipped run, e.g. no `ANTHROPIC_API_KEY`), `1` at least one file confirmed
flagged, `2` the check couldn't complete (network/API failure, etc.) — the
pre-push hook only blocks on `1`; anything else prints a warning and lets
the push through, same "tool failure is non-blocking, confirmed problem
blocks" posture as the changelog-freshness check.

## Browser UI (local dev only)

`pnpm dev` (in `site/`) exposes a friendly form at
**http://localhost:4321/discover** — a "Discover" nav link shows in dev only.
Enter ingredients (comma-separated), optionally require proteins, pick a dish
type, pin a single site, toggle the targeted web search, and submit; results
render as ranked source links with coverage, matched ingredients, and detected
proteins. It drives the same [`runDiscover`](../discovery/src/discover-core.ts)
pipeline as the CLI and the MCP tool.

It is **local-dev-only by design.** The page
([`site/src/pages/discover.astro`](../site/src/pages/discover.astro)) is
`prerender = false` and gates the whole pipeline behind `import.meta.env.DEV`:
`runDiscover` is a Node program (fs cache, Anthropic API, local Keychain
secrets), none of which exists on the static Cloudflare Worker that serves the
live site. In the production build Vite replaces `DEV` with `false`, the branch
(and its `import('discovery/discover-core')`) is dead-code-eliminated, so the
discovery deps never enter the Worker bundle and the public `/discover` URL
shows only a short "runs locally" note. Promote it to the public site later by
swapping that branch for a call to a Node backend (the `endpoint/` Cloud Run
pattern), with abuse/cost protection.

## See also

- [recipe-logging.md](./recipe-logging.md) — logging recipes by slug.
- [found-recipes.md](./found-recipes.md) — the credit-and-link subtype.
- [PROJECT.md](../PROJECT.md) §8 — discovery design and reuse-safety rules.
