#!/usr/bin/env node
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { parseArgs } from 'node:util';
import type { RecipeCandidate } from '@healthy-cooking/shared';
import { extractRecipes } from './extract.js';
import { fetchUrl, RobotsBlockedError } from './fetch.js';
import { proseExtractRecipe } from './prose.js';
import { scrapeRecipes } from './scrape.js';
import { saveToInbox } from './inbox.js';
import { listInbox, normalizeInbox } from './normalize.js';
import { draftRecipe } from './draft.js';
import { rankCandidates } from './rank.js';
import { FAVORITE_SITES } from './sites.js';
import { mergeSources } from './sources/chain.js';
import { FavoriteSitesSource } from './sources/favorites.js';
import { WebSearchSource } from './sources/websearch.js';

const HELP = `Usage: pnpm discover "<ingredients>" [options]
       pnpm discover:normalize <slug> [--yes]
       pnpm discover:normalize           # list available inbox slugs
       pnpm recipe:draft <slug> [--yes]  # draft a body for a frontmatter-only original recipe

Two-stage flow:
  1. Discover: walks favorite sites (sitemap or recipe index), extracts
     schema.org Recipe data (JSON-LD, or HTML microdata as a fallback),
     ranks the results, and prints candidates. With --save, prompts to
     write selected ones to discovery/inbox/<slug>.md (prose carry-through).
  2. Normalize: --normalize <slug> reads an inbox file, asks Claude
     Haiku to convert prose ingredients into structured rows (per
     serving) + meal_type, [y/n/edit] review, then writes
     content/recipes/adapted/<slug>.md and deletes the inbox file.

Discover arguments:
  "<ingredients>"   Comma-separated ingredient list. Ranks results by how
                    many you have (coverage); does not steer the crawl.

Discover options:
  --web             Add an ingredient-targeted web search ahead of the
                    favorite-site crawl (Claude's web_search tool; reuses
                    ANTHROPIC_API_KEY, ~$0.01/search). Fills the gap when a
                    sitemap crawl is blind to ingredients. Ignored with --site.
  --site <host>     Restrict the search to one favorite site, e.g.
                    'seriouseats.com'. (Favorite-site crawl only.)
  --limit <n>       Stop after fetching N candidate URLs per site (default 10).
  --type <kind>     main | side — rank/filter extracted candidates by category.
  --proteins <list> Comma-separated proteins; drop candidates with none of them.
  --save            After listing candidates, prompt to save selected
                    ones to discovery/inbox/ (destined for adapted/).
  --found           With --save: mark saved drafts as 'found' so normalize
                    promotes them to content/recipes/found/ (credit + link,
                    no adaptation) instead of content/recipes/adapted/.

Normalize options:
  --normalize <slug>  Normalize one inbox file. With no slug arg
                      (\`pnpm discover:normalize\`), list available slugs.
  --yes               Skip the [y/n/edit] confirm and accept the AI
                      proposal as-is. Useful for batch normalize.

Draft options:
  --draft <slug>      For an ORIGINAL recipe saved with frontmatter only
                      (no body), draft a polished title, summary, and page
                      body (intro + ingredients prose + suggested method)
                      from its structured ingredients. Refuses if the body
                      already has content. --yes skips the [y/n/edit] review.

Common:
  --help              Show this message.

Examples:
  pnpm discover "lentils, kale" --site=seriouseats.com --save
  pnpm discover:normalize garlicky-gochujang-tomato-bucatini
  pnpm discover:normalize             # list inbox
`;

const DEFAULT_LIMIT = 10;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: {
      site: { type: 'string' },
      web: { type: 'boolean' },
      limit: { type: 'string' },
      type: { type: 'string' },
      proteins: { type: 'string' },
      save: { type: 'boolean' },
      found: { type: 'boolean' },
      normalize: { type: 'boolean' },
      draft: { type: 'boolean' },
      yes: { type: 'boolean', short: 'y' },
      help: { type: 'boolean', short: 'h' },
    },
    allowPositionals: true,
  });

  if (values.help) {
    console.log(HELP);
    return;
  }

  if (values.normalize) {
    await runNormalize(positionals[0], { yes: values.yes ?? false });
    return;
  }

  if (values.draft) {
    const slug = positionals[0];
    if (!slug) {
      console.error('Usage: pnpm recipe:draft <slug>');
      process.exitCode = 1;
      return;
    }
    const path = await draftRecipe(slug, { yes: values.yes ?? false });
    console.log(`\n✓ Drafted body + polished title/summary in ${path}`);
    console.log('  Review it (and edit if needed) before publishing.');
    return;
  }

  if (positionals.length === 0) {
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

  // --web prepends an ingredient-targeted search; --site is a favorite-crawl
  // restriction, so the two don't combine — favorites wins when both are set.
  const useWeb = Boolean(values.web) && !values.site;
  console.error(
    `Discovering recipes (limit ${limit}${values.site ? `, site=${values.site}` : ''}` +
      `${useWeb ? ', +web-search' : ''})...`,
  );
  if (ingredients.length > 0) {
    console.error(`Ingredients: ${ingredients.join(', ')}`);
  }

  const favorites = new FavoriteSitesSource(FAVORITE_SITES);
  const source = useWeb
    ? mergeSources('web+favorites', [new WebSearchSource(), favorites])
    : favorites;
  // Hosts opted into the LLM prose-extraction fallback (sites.ts `prose: true`).
  // The fallback only fires for these, and only when structured parsing finds
  // nothing — so the per-page LLM cost is bounded to sites known to need it.
  const proseHosts = new Set(FAVORITE_SITES.filter((s) => s.prose).map((s) => s.host));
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
      // JSON-LD first; fall back to HTML microdata for Article-only sites
      // that carry no Recipe JSON-LD block.
      let found = extractRecipes(res.body, discovered.url);
      let via = '';
      if (found.length === 0) {
        found = scrapeRecipes(res.body, discovered.url);
        if (found.length > 0) via = ' via microdata';
      }
      // Last resort for sites with no structured data at all: an LLM reads the
      // page text and pulls the ingredient list. Gated per-site (cost) and only
      // when both structured extractors came up empty.
      if (found.length === 0 && proseHosts.has(discovered.sourceHost)) {
        const c = await proseExtractRecipe(res.body, discovered.url);
        if (c) {
          found = [c];
          via = ' via prose (LLM)';
        }
      }
      candidates.push(...found);
      console.error(
        `  · ${discovered.url} → ${found.length} recipe(s)${via}${res.fromCache ? ' (cached)' : ''}`,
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

  const { kept, dropped } = rankCandidates(candidates, {
    ingredients,
    dishType,
    proteins,
  });

  console.log(
    `\nVisited ${urlsVisited} URL(s); ${candidates.length} extracted, ` +
      `${kept.length} kept, ${dropped.length} dropped.`,
  );

  for (const [i, r] of kept.entries()) {
    const c = r.candidate;
    const tags: string[] = [`score=${r.score.toFixed(0)}`];
    if (ingredients.length > 0) {
      tags.push(`coverage=${Math.round(r.coverage * 100)}%`);
    }
    if (r.proteinsDetected.length > 0) {
      tags.push(`protein=${r.proteinsDetected.join('/')}`);
    }
    if (r.dishTypeMatch !== 'unknown') tags.push(r.dishTypeMatch);
    console.log(`\n[${i + 1}] ${c.title}  (${tags.join(', ')})`);
    console.log(`    source:      ${c.url}`);
    console.log(`    host:        ${c.sourceHost}`);
    if (c.author) console.log(`    author:      ${c.author}`);
    if (c.category) console.log(`    category:    ${c.category}`);
    if (c.cuisine) console.log(`    cuisine:     ${c.cuisine}`);
    if (r.matchedIngredients.length > 0) {
      console.log(`    matched:     ${r.matchedIngredients.join(', ')}`);
    }
    console.log(`    ingredients: ${c.ingredients.length}`);
    for (const ing of c.ingredients.slice(0, 5)) {
      console.log(`      - ${ing}`);
    }
    if (c.ingredients.length > 5) {
      console.log(`      ... and ${c.ingredients.length - 5} more`);
    }
  }

  if (dropped.length > 0) {
    console.log(`\nDropped (${dropped.length}):`);
    for (const d of dropped) {
      console.log(`  · ${d.candidate.title} — ${d.reasons.join('; ')}`);
    }
  }

  if (values.save && kept.length > 0) {
    await promptAndSave(kept.map((r) => r.candidate), values.found ? 'found' : 'adapted');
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

async function promptAndSave(
  candidates: RecipeCandidate[],
  subtype: 'adapted' | 'found',
): Promise<void> {
  const rl = readline.createInterface({ input: stdin, output: stdout });
  let answer: string;
  try {
    answer = (
      await rl.question(
        `\nSave to inbox as ${subtype}? (comma-separated indexes, 'all', or empty to skip): `,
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
    const path = await saveToInbox(candidates[i]!, { subtype });
    console.error(`  saved → ${path}`);
  }
  console.error(
    `\n${picks.length} candidate(s) saved to inbox as ${subtype}. ` +
      `Next: pnpm discover:normalize <slug> for each.`,
  );
}

/** Handle the --normalize mode. No slug → list inbox; slug → normalize one. */
async function runNormalize(
  slug: string | undefined,
  opts: { yes: boolean },
): Promise<void> {
  if (!slug) {
    const slugs = await listInbox();
    if (slugs.length === 0) {
      console.log(
        'Inbox is empty. Run `pnpm discover ... --save` to add candidates first.',
      );
      return;
    }
    console.log(`Inbox (${slugs.length}):`);
    for (const s of slugs) console.log(`  ${s}`);
    console.log(`\nNext: pnpm discover:normalize <slug>`);
    return;
  }
  const adaptedPath = await normalizeInbox(slug, { yes: opts.yes });
  console.error(`\n✓ Wrote ${adaptedPath}`);
  console.error(`  Inbox file removed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
