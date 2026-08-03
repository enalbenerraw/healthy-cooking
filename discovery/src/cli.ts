#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { parseArgs } from 'node:util';
import type { RecipeCandidate } from '@healthy-cooking/shared';
import { runDiscover } from './discover-core.js';
import { saveToInbox } from './inbox.js';
import { listInbox, normalizeInbox } from './normalize.js';
import { draftRecipe } from './draft.js';
import { formatRunResult, runProvenanceCheck } from './provenance.js';
import { runImportPaprika } from './import-paprika.js';

const HELP = `Usage: pnpm discover "<ingredients>" [options]
       pnpm discover:normalize <slug> [--yes]
       pnpm discover:normalize           # list available inbox slugs
       pnpm recipe:draft <slug> [--yes]  # draft a body for a frontmatter-only original recipe
       pnpm discover:check-provenance [slug...] [--all]
       pnpm import:paprika <export.paprikarecipes> [--dry-run] [--yes] [--limit <n>]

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
  --min-score <n>   Drop candidates scoring below n (default 35). The score is
                    ~ingredient coverage % (+10 dish-type match, +5 protein),
                    so 35 ≈ a third of your ingredients. Only applies when you
                    pass ingredients; --min-score 0 disables the floor.
  --auto-save <n>   Save candidates scoring >= n straight to discovery/inbox/
                    (destined for adapted/, or found/ with --found) — no --save
                    and no prompt. Combine with --save to also pick from the
                    rest interactively.
  --save            After listing candidates, prompt to save selected
                    ones to discovery/inbox/ (destined for adapted/).
  --found           With --save / --auto-save: mark saved drafts as 'found' so
                    normalize promotes them to content/recipes/found/ (credit +
                    link, no adaptation) instead of content/recipes/adapted/.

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

Provenance options:
  --check-provenance [slug...]  Confirm published adapted/found recipes'
                      write-ups are the owner's own words, not a near-copy
                      of the source (re-fetches the source live and asks
                      Claude Haiku to judge wording similarity). With slugs,
                      checks just those files. With none, scopes to files
                      changed since the branch's upstream (or origin/main),
                      falling back to every published recipe if that can't
                      be resolved. Exit codes: 0 clean, 1 confirmed
                      problem(s), 2 couldn't complete the check.
  --all               With --check-provenance: check every published
                      adapted/found recipe, ignoring the diff-based scope.

Import options:
  --import-paprika <path>  Import a Paprika 3 .paprikarecipes export. Each
                      recipe's ingredients are normalized (Claude Haiku, same
                      engine as --normalize) into structured rows + a
                      meal_type. Recipes with a source URL land in
                      content/recipes/found/ (credit + link, no reproduced
                      method); recipes with none land in
                      content/recipes/original/ (method carried into the
                      body). Everything is written published: false. Prints
                      a summary and asks one confirmation before writing.
  --dry-run           With --import-paprika: parse + normalize + print the
                      summary, never write files.
  --limit <n>         With --import-paprika: only process the first n
                      recipes (useful to sanity-check before a full import).

Common:
  --help              Show this message.

Examples:
  pnpm discover "lentils, kale" --site=seriouseats.com --save
  pnpm discover "salmon, dill, lemon" --auto-save=70   # save strong matches
  pnpm discover "tofu, soba" --min-score=0             # keep everything
  pnpm discover:normalize garlicky-gochujang-tomato-bucatini
  pnpm discover:normalize             # list inbox
  pnpm discover:check-provenance garlicky-gochujang-tomato-bucatini
  pnpm import:paprika ~/Downloads/export.paprikarecipes --dry-run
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
      'min-score': { type: 'string' },
      'auto-save': { type: 'string' },
      save: { type: 'boolean' },
      found: { type: 'boolean' },
      normalize: { type: 'boolean' },
      draft: { type: 'boolean' },
      'check-provenance': { type: 'boolean' },
      'import-paprika': { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      all: { type: 'boolean' },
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

  if (values['check-provenance']) {
    process.exitCode = await runCheckProvenance(positionals, { all: values.all ?? false });
    return;
  }

  if (values['import-paprika']) {
    const path = positionals[0];
    if (!path) {
      console.error('Usage: pnpm import:paprika <export.paprikarecipes> [--dry-run] [--yes] [--limit <n>]');
      process.exitCode = 1;
      return;
    }
    const limit = values.limit ? parseInt(values.limit, 10) : undefined;
    if (limit !== undefined && (!Number.isFinite(limit) || limit <= 0)) {
      console.error(`Invalid --limit: ${values.limit}`);
      process.exit(2);
    }
    await runImportPaprika(path, { dryRun: values['dry-run'] ?? false, yes: values.yes ?? false, limit });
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

  // --min-score overrides the default relevance floor (DEFAULT_MIN_SCORE);
  // --min-score 0 disables it. --auto-save N saves candidates scoring >= N to
  // the inbox without --save or the interactive prompt. Both accept a number.
  const minScore = parseScore(values['min-score'], '--min-score');
  const autoSaveScore = parseScore(values['auto-save'], '--auto-save');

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

  // The fetch → extract → rank pipeline lives in the callable core; the CLI
  // just supplies args and prints. Progress lines go to stderr (stdout stays
  // the candidate report).
  const { kept, dropped, urlsVisited, extracted } = await runDiscover(
    { ingredients, site: values.site, web: useWeb, limit, dishType, proteins, minScore },
    (line) => console.error(line),
  );

  console.log(
    `\nVisited ${urlsVisited} URL(s); ${extracted} extracted, ` +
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
    if (autoSaveScore !== undefined && r.score >= autoSaveScore) tags.push('auto-save');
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

  const subtype = values.found ? 'found' : 'adapted';

  // --auto-save: write everything at/above the threshold straight to the inbox,
  // no prompt. Independent of --save.
  const autoSavedUrls = new Set<string>();
  if (autoSaveScore !== undefined) {
    const auto = kept.filter((r) => r.score >= autoSaveScore);
    if (auto.length === 0) {
      console.error(`\n(no kept candidate scored ≥ ${autoSaveScore} for auto-save)`);
    } else {
      console.error(
        `\nAuto-saving ${auto.length} candidate(s) scoring ≥ ${autoSaveScore} as ${subtype}:`,
      );
      for (const r of auto) {
        const path = await saveToInbox(r.candidate, { subtype });
        autoSavedUrls.add(r.candidate.url);
        console.error(`  auto-saved (score ${r.score.toFixed(0)}) → ${path}`);
      }
      console.error(`  Next: pnpm discover:normalize <slug> for each.`);
    }
  }

  // --save: interactive prompt over the full kept list (indexes match the
  // printed report); anything already auto-saved is skipped if re-picked.
  if (values.save && kept.length > 0) {
    await promptAndSave(kept.map((r) => r.candidate), subtype, autoSavedUrls);
  }
}

/** Parse a numeric score flag (--min-score / --auto-save). Returns undefined
 * when unset; exits on a non-numeric or negative value. */
export function parseScore(raw: string | undefined, flag: string): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    console.error(`Invalid ${flag}: ${raw} (expected a number ≥ 0)`);
    process.exit(2);
  }
  return n;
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
  skipUrls: Set<string> = new Set(),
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
  let saved = 0;
  for (const i of picks) {
    const candidate = candidates[i]!;
    if (skipUrls.has(candidate.url)) {
      console.error(`  [${i + 1}] already auto-saved — skipping`);
      continue;
    }
    const path = await saveToInbox(candidate, { subtype });
    console.error(`  saved → ${path}`);
    saved++;
  }
  if (saved === 0) {
    console.error('  (no new candidates saved)');
    return;
  }
  console.error(
    `\n${saved} candidate(s) saved to inbox as ${subtype}. ` +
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

const CHECKED_PATHS = ['content/recipes/adapted', 'content/recipes/found'];

function tryGit(args: string[]): string | null {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

/** Manual-run fallback only — the pre-push hook never calls this; it has
 * exact stdin-provided refs to diff against instead. Tries the current
 * branch's upstream, then a merge-base with origin/main, then gives up and
 * signals a full sweep rather than silently checking nothing forever. */
function resolveDefaultScope(): { slugs?: string[]; all: boolean } {
  const diff =
    tryGit(['diff', '--name-only', '@{u}...HEAD', '--', ...CHECKED_PATHS]) ??
    tryGit(['diff', '--name-only', 'origin/main...HEAD', '--', ...CHECKED_PATHS]);
  if (diff === null) return { all: true };
  const slugs = diff
    .split('\n')
    .filter(Boolean)
    .map((f) => f.replace(/^.*\//, '').replace(/\.md$/, ''));
  return { slugs, all: false };
}

/** Handle --check-provenance. Explicit slugs (positionals) win; otherwise
 * --all forces a full sweep; otherwise falls back to a diff-based scope for
 * manual runs. Returns the process exit code (0 clean, 1 confirmed
 * problem(s), 2 couldn't complete the check) rather than exiting directly,
 * so a thrown error here can't collide with main()'s catch-all exit(1). */
async function runCheckProvenance(slugs: string[], opts: { all: boolean }): Promise<number> {
  try {
    const scope =
      slugs.length > 0 ? { slugs, all: false } : opts.all ? { all: true } : resolveDefaultScope();
    const result = await runProvenanceCheck(scope);
    console.log(formatRunResult(result));
    return result.flagged.length > 0 ? 1 : 0;
  } catch (err) {
    console.error('Provenance check could not complete:', err);
    return 2;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
