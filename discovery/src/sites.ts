import type { SiteEntry } from '@healthy-cooking/shared';

// Curated favorite-sites list (PROJECT.md §8). Strategies are starting
// guesses — verify each against the real site when wiring up the source
// adapter, and adjust here. `host` omits `www.` so users type
// `--site=seriouseats.com`.
export const FAVORITE_SITES: SiteEntry[] = [
  {
    name: 'Serious Eats',
    host: 'seriouseats.com',
    baseUrl: 'https://www.seriouseats.com',
    strategy: { kind: 'sitemap' },
    // Modern Serious Eats recipe URLs end in `-recipe-<digits>`; listicles,
    // tips, and how-to articles end in just `-<digits>`. Older recipes
    // (pre-2020-ish) also end in `-<digits>` and will be filtered out —
    // acceptable trade-off since fresh sitemap entries skew modern.
    urlPathPattern: /-recipe-\d+$/,
    notes: 'Best-in-class technique notes; very reliable JSON-LD.',
  },
  {
    name: 'Love and Lemons',
    host: 'loveandlemons.com',
    baseUrl: 'https://www.loveandlemons.com',
    strategy: { kind: 'sitemap' },
    notes: 'Vegetable-forward; strong JSON-LD coverage.',
  },
  {
    name: 'Preppy Kitchen',
    host: 'preppykitchen.com',
    baseUrl: 'https://preppykitchen.com',
    strategy: { kind: 'sitemap' },
    notes: 'Strong baking + dinners; clean JSON-LD.',
  },
  {
    name: 'Brian Lagerstrom',
    host: 'brianlagerstrom.com',
    baseUrl: 'https://www.brianlagerstrom.com',
    strategy: { kind: 'sitemap' },
    notes: 'Technique-driven; useful for adaptation candidates.',
  },
  {
    name: 'Billy Parisi',
    host: 'billyparisi.com',
    baseUrl: 'https://www.billyparisi.com',
    strategy: { kind: 'sitemap' },
    notes: 'Italian-leaning; strong ingredient detail.',
  },
  {
    name: 'Barefoot Contessa',
    host: 'barefootcontessa.com',
    baseUrl: 'https://www.barefootcontessa.com',
    strategy: { kind: 'sitemap' },
    notes: 'Classic; some recipes are blog posts rather than structured.',
  },
  {
    name: 'Gordon Ramsay',
    host: 'gordonramsay.com',
    baseUrl: 'https://www.gordonramsay.com',
    strategy: { kind: 'sitemap' },
    notes: 'Mostly meat-heavy; protein filter does real work here.',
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
    notes: 'PROJECT.md calls out the inspiration/recipes section as the entry path.',
  },
  {
    name: 'Food Network',
    host: 'foodnetwork.com',
    baseUrl: 'https://www.foodnetwork.com',
    strategy: { kind: 'sitemap' },
    notes: 'Aggregator; JSON-LD is consistent across contributors.',
  },
  {
    name: 'Bon Appétit',
    host: 'bonappetit.com',
    baseUrl: 'https://www.bonappetit.com',
    strategy: { kind: 'sitemap' },
    notes: 'Strong editorial; paywall on some content — flag partial JSON-LD in drafts.',
  },
];
