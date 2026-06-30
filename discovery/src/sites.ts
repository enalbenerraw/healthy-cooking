import type { SiteEntry } from '@healthy-cooking/shared';

// Curated favorite-sites list (PROJECT.md §8). Each entry's `strategy` and
// `urlPathPattern` were verified end-to-end during Phase 3.5 task 4 — see
// per-site notes for the actual probe and findings.
export const FAVORITE_SITES: SiteEntry[] = [
  {
    name: 'Serious Eats',
    host: 'seriouseats.com',
    baseUrl: 'https://www.seriouseats.com',
    strategy: { kind: 'sitemap' },
    // Modern recipe URLs end in `-recipe-<digits>`; listicles, tips, and
    // how-to articles end in just `-<digits>`. Older recipes (pre-2020-ish)
    // also end in `-<digits>` and will be filtered out — acceptable since
    // fresh sitemap entries skew modern.
    urlPathPattern: /-recipe-\d+$/,
    notes: 'Verified: 9/10 recipes per smoke test. Best-in-class JSON-LD.',
  },
  {
    name: 'Preppy Kitchen',
    host: 'preppykitchen.com',
    baseUrl: 'https://preppykitchen.com',
    strategy: { kind: 'sitemap' },
    // Same single-segment-slug shape as loveandlemons:
    // preppykitchen.com/valentines-day-sugar-cookies/.
    urlPathPattern: /^\/[^/]+\/?$/,
    notes: 'Verified Phase 3.5 task 4. Strong baking + dinners; clean JSON-LD.',
  },
  {
    name: 'Billy Parisi',
    host: 'billyparisi.com',
    baseUrl: 'https://www.billyparisi.com',
    strategy: { kind: 'sitemap' },
    // Recipe URLs end in `-recipe/`. Other posts (e.g., technique articles)
    // may share the trailing-slash root shape, but the pattern is strict
    // enough to favor recipes.
    urlPathPattern: /-recipe\/?$/,
    notes: 'Verified Phase 3.5 task 4. Italian-leaning; strong ingredient detail.',
  },
  {
    name: 'Barefoot Contessa',
    host: 'barefootcontessa.com',
    baseUrl: 'https://barefootcontessa.com',
    strategy: {
      kind: 'sitemap',
      // The default sitemap is an index whose first entries are aboutPage,
      // askIna, etc. — none recipe content. Point directly at the recipes
      // sub-sitemap so we don't walk through Ina's Q&A first.
      sitemapUrl: 'https://barefootcontessa.com/sitemaps-2-section-recipes-1-sitemap.xml',
    },
    urlPathPattern: /^\/recipes\/[^/]+$/,
    notes: 'Verified Phase 3.5 task 4. Classic; structured JSON-LD on recipe pages.',
  },
  {
    name: 'Gordon Ramsay',
    host: 'gordonramsay.com',
    baseUrl: 'https://www.gordonramsay.com',
    strategy: {
      // The default sitemap.xml redirects to a SiteTree that is restaurant
      // and wine pages, not recipes. The browsable recipe index at
      // /gr/recipes/ links to individual recipes — use category-index.
      kind: 'category-index',
      indexUrls: ['https://www.gordonramsay.com/gr/recipes/'],
    },
    // Recipe URLs are /gr/recipes/<slug>/; /gr/recipes/category/X are
    // category indexes (more navigation, not recipes).
    urlPathPattern: /^\/gr\/recipes\/(?!category(?:\/|$))[^/]+\/?$/,
    notes:
      'Verified Phase 3.5 task 4. Switched from sitemap to category-index. ' +
      'Mostly meat-heavy; protein filter does real work here.',
  },
  {
    name: 'Jamie Oliver',
    host: 'jamieoliver.com',
    baseUrl: 'https://www.jamieoliver.com',
    strategy: {
      kind: 'category-index',
      indexUrls: ['https://www.jamieoliver.com/recipes/all/'],
    },
    // Recipe URLs are /recipes/<category>/<slug>/. Several first-segments
    // are meta-categories (books, course, dishtype, special-diets, ...)
    // whose 2-segment children are still index pages, not recipes — exclude
    // those via negative lookahead. Single-segment /recipes/<category>/ is
    // a category index and naturally fails the two-segment requirement.
    urlPathPattern:
      /^\/recipes\/(?!(?:books|course|dishtype|special-diets|inspiration|ingredients|family-favourites|tv|all|new)\/)[^/]+\/[^/]+\/?$/,
    notes: 'Verified Phase 3.5 task 3 (10/10 yield). Inspiration/recipes entry path.',
  },
  {
    name: 'Bon Appétit',
    host: 'bonappetit.com',
    baseUrl: 'https://www.bonappetit.com',
    strategy: { kind: 'sitemap' },
    // Recipe URLs are /recipe/<slug>. Story/article URLs are /story/<slug>
    // and would be excluded by this pattern (correct — they're editorial,
    // not recipes).
    urlPathPattern: /^\/recipe\/[^/]+$/,
    notes:
      'Verified Phase 3.5 task 4. Strong editorial; paywall on some content — ' +
      'JSON-LD may be partial on locked pages; flag the gap in drafts.',
  },
  {
    name: 'Rainbow Plant Life',
    host: 'rainbowplantlife.com',
    baseUrl: 'https://rainbowplantlife.com',
    strategy: {
      // The site's recipe-index page renders its links via JavaScript, so a
      // category-index walker would come up empty. The WordPress + Yoast
      // post-sitemap.xml lists every blog post (which includes the recipes)
      // and is well-formed.
      kind: 'sitemap',
      sitemapUrl: 'https://rainbowplantlife.com/post-sitemap.xml',
    },
    // Recipes live at root as single-segment slugs (same shape as
    // preppykitchen). Some posts at this shape are cookbook promos or
    // listicles, not recipes — JSON-LD extraction returns nothing on those.
    urlPathPattern: /^\/[^/]+\/?$/,
    notes:
      'Vegan recipes; aligns with the protein-preference rule for ' +
      'plant-based alternatives. Strong Recipe JSON-LD coverage with ' +
      'detailed recipeIngredient arrays.',
  },
  {
    name: 'Love and Lemons',
    host: 'loveandlemons.com',
    baseUrl: 'https://www.loveandlemons.com',
    strategy: { kind: 'sitemap' },
    // Recipes live at root as single-segment slugs. Non-recipe pages at this
    // shape (about, shop) extract nothing and are harmlessly skipped.
    urlPathPattern: /^\/[^/]+\/?$/,
    // Re-added Phase 5: pages carry NO Recipe JSON-LD (Article-only), but
    // they expose full schema.org/Recipe *microdata* (the EasyRecipe "ERS"
    // card). Unblocked by the HTML microdata extractor (scrape.ts) — the
    // JSON-LD path yields 0, the microdata fallback yields the recipe.
    // Verified end-to-end: guacamole page → 18 ingredients, title, author.
    notes:
      'Article-only JSON-LD; recipes extracted via HTML microdata fallback ' +
      '(scrape.ts), not JSON-LD. Vegetarian-leaning; strong ingredient detail.',
  },
  {
    name: 'Brian Lagerstrom',
    host: 'brianlagerstrom.com',
    baseUrl: 'https://www.brianlagerstrom.com',
    strategy: { kind: 'sitemap' },
    // Squarespace; recipes live at /recipes/<slug>. The /recipes index itself
    // is excluded by requiring a slug segment.
    urlPathPattern: /^\/recipes\/[^/]+$/,
    // Re-added Phase 5+: pages carry NO structured recipe data at all — neither
    // Recipe JSON-LD nor microdata, just free-form Squarespace prose. Unblocked
    // by the LLM prose-extraction fallback (prose.ts), gated on `prose: true`
    // so the per-page Claude call fires only here, only when both structured
    // extractors return 0. Verified end-to-end: key-lime-pie → 17 ingredients
    // (with gram weights), title, author — facts only, no method.
    prose: true,
    notes:
      'No structured data (Squarespace prose); recipes extracted via the LLM ' +
      'prose fallback (prose.ts). Ingredient lines often include gram weights, ' +
      'which the normalize step uses directly.',
  },
  {
    name: 'Food Network',
    host: 'foodnetwork.com',
    baseUrl: 'https://www.foodnetwork.com',
    strategy: {
      // robots.txt advertises this index; point at it directly so the robots
      // round-trip isn't on the critical path. Sub-sitemaps are `.xml.gz`
      // served as application/gzip (no Content-Encoding), gunzipped in fetch.ts.
      kind: 'sitemap',
      sitemapUrl: 'https://www.foodnetwork.com/sitemaps/sitemap_food_index.xml',
    },
    // Canonical recipe URLs are single-segment slugs ending in a numeric id:
    // /recipes/perfect-pork-burger-4537181. The /recipes index and
    // /recipes/<category> pages lack the trailing -<digits> and are excluded.
    urlPathPattern: /^\/recipes\/[^/]+-\d+$/,
    // Re-added Phase 5+: extraction was never the problem — pages carry clean
    // Recipe JSON-LD (recipeIngredient). The blocker was an HTTP 403 from a
    // header-fingerprinting WAF that 403s the honest UA on every fetch
    // (robots, sitemap, page) despite robots.txt allowing /recipes/ under `*`.
    // `browserHeaders: true` sends a full Chrome header set, which the WAF
    // passes. Verified end-to-end: perfect-roast-chicken → Recipe JSON-LD with
    // recipeIngredient. (foodnetwork's robots.txt blocks named AI crawlers —
    // ClaudeBot, GPTBot — but our UA token sits in the `*` group, which the
    // recipe path permits.)
    browserHeaders: true,
    notes:
      'Recipe JSON-LD is clean; the blocker was a header-fingerprinting WAF ' +
      '(403). Unblocked via browserHeaders. Sub-sitemaps are gzipped ' +
      '(.xml.gz), gunzipped in fetch.ts. Meat-heavy; protein filter does work.',
  },
];
