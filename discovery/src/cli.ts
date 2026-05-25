#!/usr/bin/env node
import { parseArgs } from 'node:util';
import type { RecipeCandidate } from '@healthy-cooking/shared';
import { extractRecipes } from './extract.js';
import { fetchUrl, RobotsBlockedError } from './fetch.js';
import { FAVORITE_SITES } from './sites.js';
import { FavoriteSitesSource } from './sources/favorites.js';

const HELP = `Usage: pnpm discover "<ingredients>" [options]

Discover recipes from the curated favorite-sites list. Sitting 1 walks
each site's sitemap, fetches candidate URLs, and prints any schema.org
Recipe blocks found. Ranking, protein filtering, and draft writing land
in sitting 2.

Arguments:
  "<ingredients>"   Comma-separated ingredient list (carried through to
                    sitting 2; currently informational only).

Options:
  --site <host>     Restrict the search to one favorite site, e.g.
                    'seriouseats.com'.
  --limit <n>       Stop after fetching N candidate URLs (default 10).
  --type <kind>     main | side (sitting 2).
  --proteins <list> Comma-separated allowed proteins (sitting 2).
  --help            Show this message.

Examples:
  pnpm discover "lentils, kale, lemon" --site=seriouseats.com
  pnpm discover "salmon, asparagus" --site=loveandlemons.com --limit=20
`;

const DEFAULT_LIMIT = 10;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: {
      site: { type: 'string' },
      limit: { type: 'string' },
      type: { type: 'string' },
      proteins: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
    allowPositionals: true,
  });

  if (values.help || positionals.length === 0) {
    console.log(HELP);
    return;
  }

  const ingredients = positionals[0]!
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const limit = values.limit ? parseInt(values.limit, 10) : DEFAULT_LIMIT;
  if (!Number.isFinite(limit) || limit <= 0) {
    console.error(`Invalid --limit: ${values.limit}`);
    process.exit(2);
  }

  const dishType =
    values.type === 'main' || values.type === 'side' ? values.type : undefined;
  const proteins = values.proteins
    ?.split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  console.error(
    `Discovering recipes (limit ${limit}${values.site ? `, site=${values.site}` : ''})...`,
  );
  if (ingredients.length > 0) {
    console.error(`Ingredients: ${ingredients.join(', ')}`);
  }

  const source = new FavoriteSitesSource(FAVORITE_SITES);
  const candidates: RecipeCandidate[] = [];
  let urlsVisited = 0;

  for await (const discovered of source.discover({
    ingredients,
    siteHost: values.site,
    dishType,
    proteins,
    limit,
  })) {
    urlsVisited++;
    try {
      const res = await fetchUrl(discovered.url);
      if (res.status !== 200) {
        console.error(`  · ${discovered.url} → HTTP ${res.status}`);
        continue;
      }
      const found = extractRecipes(res.body, discovered.url);
      candidates.push(...found);
      console.error(
        `  · ${discovered.url} → ${found.length} recipe(s)${res.fromCache ? ' (cached)' : ''}`,
      );
    } catch (err) {
      if (err instanceof RobotsBlockedError) {
        console.error(`  · ${discovered.url} → robots-blocked`);
      } else {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`  · ${discovered.url} → error: ${message}`);
      }
    }
  }

  console.log(
    `\nVisited ${urlsVisited} URL(s); found ${candidates.length} recipe candidate(s).`,
  );
  for (const [i, c] of candidates.entries()) {
    console.log(`\n[${i + 1}] ${c.title}`);
    console.log(`    source:      ${c.url}`);
    console.log(`    host:        ${c.sourceHost}`);
    if (c.author) console.log(`    author:      ${c.author}`);
    if (c.category) console.log(`    category:    ${c.category}`);
    if (c.cuisine) console.log(`    cuisine:     ${c.cuisine}`);
    console.log(`    ingredients: ${c.ingredients.length}`);
    for (const ing of c.ingredients.slice(0, 5)) {
      console.log(`      - ${ing}`);
    }
    if (c.ingredients.length > 5) {
      console.log(`      ... and ${c.ingredients.length - 5} more`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
