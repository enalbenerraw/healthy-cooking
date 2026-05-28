#!/usr/bin/env node
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { parseArgs } from 'node:util';
import type { RecipeCandidate } from '@healthy-cooking/shared';
import { extractRecipes } from './extract.js';
import { fetchUrl, RobotsBlockedError } from './fetch.js';
import { saveToInbox } from './inbox.js';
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
  --save            After listing candidates, prompt to save selected
                    ones to discovery/inbox/. Run 'pnpm discover:normalize'
                    on each to convert prose ingredients into the
                    structured block the tracker needs.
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
      save: { type: 'boolean' },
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

  if (values.save && candidates.length > 0) {
    await promptAndSave(candidates);
  }
}

/** Parse a save-selection answer like "1,3,5" or "all" into zero-based indexes
 * into the candidates array. Out-of-range and non-numeric entries are skipped. */
export function parsePicks(answer: string, n: number): number[] {
  const lower = answer.trim().toLowerCase();
  if (!lower) return [];
  if (lower === 'all') return Array.from({ length: n }, (_, i) => i);
  const ids = new Set<number>();
  for (const part of lower.split(',').map((p) => p.trim()).filter(Boolean)) {
    const i = Number.parseInt(part, 10);
    if (Number.isInteger(i) && i >= 1 && i <= n) ids.add(i - 1);
  }
  return [...ids].sort((a, b) => a - b);
}

async function promptAndSave(candidates: RecipeCandidate[]): Promise<void> {
  const rl = readline.createInterface({ input: stdin, output: stdout });
  let answer: string;
  try {
    answer = (
      await rl.question(
        `\nSave to inbox? (comma-separated indexes, 'all', or empty to skip): `,
      )
    ).trim();
  } finally {
    rl.close();
  }

  const picks = parsePicks(answer, candidates.length);
  if (picks.length === 0) {
    console.error('  (no candidates saved)');
    return;
  }
  for (const i of picks) {
    const path = await saveToInbox(candidates[i]!);
    console.error(`  saved → ${path}`);
  }
  console.error(
    `\n${picks.length} candidate(s) saved to inbox. ` +
      `Next: pnpm discover:normalize <slug> for each.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
