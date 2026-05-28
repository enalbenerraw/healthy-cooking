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
    name: 'Love and Lemons',
    host: 'loveandlemons.com',
    baseUrl: 'https://www.loveandlemons.com',
    strategy: { kind: 'sitemap' },
    // URL filter is correct (recipes live at root: single-segment slugs),
    // but see the deferred note below — extraction returns nothing from
    // these pages today regardless.
    urlPathPattern: /^\/[^/]+\/?$/,
    notes:
      'Phase 3.5 task 4: JSON-LD on recipe pages is @type:Article only — ' +
      'no Recipe block, no recipeIngredient. Same blocker as brianlagerstrom. ' +
      'Deferred until the extractor can scrape HTML ingredient lists or ' +
      'the site adds Recipe schema.',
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
    name: 'Brian Lagerstrom',
    host: 'brianlagerstrom.com',
    baseUrl: 'https://www.brianlagerstrom.com',
    strategy: { kind: 'sitemap' },
    notes:
      'Phase 3.5 task 4: JSON-LD on recipe pages is @type:Article only — ' +
      'no Recipe block, no ingredients exposed. v1 extractor can\'t use it. ' +
      'Deferred until either the extractor learns to scrape HTML ingredient ' +
      'lists or the site adds Recipe schema.',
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
    name: 'Food Network',
    host: 'foodnetwork.com',
    baseUrl: 'https://www.foodnetwork.com',
    strategy: { kind: 'sitemap' },
    notes:
      'Phase 3.5 task 4: sitemap.xml returns HTTP 403/Access Denied even ' +
      'with a browser UA. Anti-scraping block. Not viable for v1 via ' +
      'sitemap; would need an alternate ingestion path (e.g., RSS, search ' +
      'API, or a different sitemap path if one is documented).',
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
];
