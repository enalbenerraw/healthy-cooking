// Tool cores for the MCP server. Each function is a thin, I/O-free wrapper over
// an existing tracker/planner core: it gathers the data and returns the text a
// host would show. No MCP types here and no console output (stdio MCP owns
// stdout for the protocol) — so these are unit-testable with injected deps,
// exactly like the tracker's log-core and the endpoint's handlers.
//
// All three tools are READ-ONLY: they never write to the Sheet or the
// filesystem. Writes (log_meal, log_recipe, …) are PR3.

import type { DishType, MealRow, RecipeCandidate } from '@healthy-cooking/shared';
import { runDiscover, type DiscoverInput } from 'discovery/discover-core';
import { saveToInbox } from 'discovery/inbox';
import { normalizeInbox } from 'discovery/normalize';
import { isoWeekStamp } from 'tracker/backup';
import { formatDigestMarkdown, weeklyDigest } from 'tracker/digest';
import { prepareLog, summarizeDay, type PreparedLog } from 'tracker/log-core';
import { computeRecipeNutrition } from 'tracker/nutrition';
import { loadRecipe } from 'tracker/recipe';
import { appendRows, readRows } from 'tracker/sheets';
import { profile } from 'planner/targets.config';
import { computeTargets } from 'planner/targets';

/** Injectable backends, defaulting to the real network/API/filesystem cores.
 * Tests pass fakes; production passes nothing. */
export interface ToolDeps {
  summarizeDay?: typeof summarizeDay;
  loadRecipe?: typeof loadRecipe;
  computeRecipeNutrition?: typeof computeRecipeNutrition;
  readRows?: typeof readRows;
  prepareLog?: typeof prepareLog;
  appendRows?: typeof appendRows;
  runDiscover?: typeof runDiscover;
  saveToInbox?: typeof saveToInbox;
  normalizeInbox?: typeof normalizeInbox;
  /** Default targets come from the profile; injectable so tests stay fixed. */
  targets?: () => ReturnType<typeof computeTargets>['targets'];
  /** Defaults to the current ISO week; injectable so tests don't depend on now. */
  currentWeek?: () => string;
}

/** today_summary — read back today's logged totals (kcal + macros by meal). */
export async function todaySummaryText(
  opts: { test?: boolean } = {},
  deps: ToolDeps = {},
): Promise<string> {
  const summarize = deps.summarizeDay ?? summarizeDay;
  const { text } = await summarize({ test: opts.test });
  return text;
}

/** recipe_nutrition — per-serving macros for a library recipe (FDC-summed).
 * FDC misses are surfaced and counted as 0, never fabricated. Mirrors the
 * CLI's `log:recipe <slug> --nutrition` output. */
export async function recipeNutritionText(slug: string, deps: ToolDeps = {}): Promise<string> {
  const load = deps.loadRecipe ?? loadRecipe;
  const compute = deps.computeRecipeNutrition ?? computeRecipeNutrition;
  const recipe = await load(slug);
  const n = await compute(recipe);
  const lines = [
    `${recipe.title} (${recipe.slug}) — per serving`,
    `${n.kcal} kcal · ${n.protein_g.toFixed(1)}g P · ${n.carbs_g.toFixed(1)}g C · ` +
      `${n.fat_g.toFixed(1)}g F · ${n.fiber_g.toFixed(1)}g Fi`,
  ];
  if (n.misses.length > 0) {
    lines.push(
      `⚠️  ${n.misses.length} ingredient(s) missing FDC match (counted as 0): ${n.misses.join(', ')}`,
    );
  }
  return lines.join('\n');
}

/** weekly_digest — markdown summary of an ISO week's log vs the profile's
 * targets. Read-only; defaults to the current week. Same engine as
 * `pnpm --filter planner digest`. */
export async function weeklyDigestText(
  opts: { week?: string; test?: boolean } = {},
  deps: ToolDeps = {},
): Promise<string> {
  const read = deps.readRows ?? readRows;
  const getTargets = deps.targets ?? (() => computeTargets(profile).targets);
  const week = opts.week ?? (deps.currentWeek ?? (() => isoWeekStamp(new Date())))();
  const rows = await read({ test: opts.test });
  return formatDigestMarkdown(weeklyDigest(rows, week, getTargets()));
}

// ── Write tools (two-step prepare → commit; commit is host-approval-gated) ──
//
// prepare_* are read-only: they parse + look up nutrition and hand back the
// exact rows. commit_log writes them. This mirrors the CLI's [y/n/edit] and the
// iPhone endpoint's /prepare→/commit: nothing is written until the rows are
// approved. The rows ride back through the host between the two calls.

/** One-line, human-readable summary of what a prepared log would write, plus the
 * rows JSON the host passes verbatim to commit_log. Misses are surfaced, never
 * hidden. */
function formatPrepared(p: PreparedLog): string {
  const kcal = Math.round(p.rows.reduce((s, r) => s + (r.kcal ?? 0), 0));
  const protein = Math.round(p.rows.reduce((s, r) => s + (r.protein_g ?? 0), 0));
  const items = p.rows.map((r) => `${r.qty} ${r.unit} ${r.item}`).join(', ');
  const miss = p.misses.length
    ? `\n⚠️  ${p.misses.length} item(s) with no FDC match (logged as null, never guessed): ${p.misses.join(', ')}`
    : '';
  return (
    `${p.parsed.meal_type} — ${items} · ${kcal} kcal, ${protein}g protein${miss}\n\n` +
    `Nothing is written yet. To log this, call commit_log with this rows array:\n` +
    `\`\`\`json\n${JSON.stringify(p.rows, null, 2)}\n\`\`\``
  );
}

/** prepare_meal_log — parse a dictated/typed meal + look up nutrition. Read-only.
 * A spoken food naming one of your library recipes logs as one composite row. */
export async function prepareMealLogText(
  input: { transcript: string; date?: string },
  deps: ToolDeps = {},
): Promise<string> {
  const prepare = deps.prepareLog ?? prepareLog;
  const prepared = await prepare({ kind: 'text', transcript: input.transcript, date: input.date });
  return formatPrepared(prepared);
}

/** prepare_recipe_log — log a library recipe by slug using its exact ingredient
 * grams (no AI estimation). Read-only. */
export async function prepareRecipeLogText(
  input: { slug: string; date?: string },
  deps: ToolDeps = {},
): Promise<string> {
  const prepare = deps.prepareLog ?? prepareLog;
  const prepared = await prepare({ kind: 'recipe', recipeSlug: input.slug, date: input.date });
  return formatPrepared(prepared);
}

/** commit_log — append prepared rows to the Sheet. The write step; the host
 * gates it with per-tool approval. `test=true` routes to the test sheet. */
export async function commitLogText(
  rows: MealRow[],
  opts: { test?: boolean } = {},
  deps: ToolDeps = {},
): Promise<string> {
  const append = deps.appendRows ?? appendRows;
  const result = await append(rows, { test: opts.test });
  const target = opts.test ? 'TEST' : 'LIVE';
  return `Logged ${result.rowsAppended} row(s) to the ${target} sheet (tab: ${result.tab}).`;
}

/** normalize_inbox — convert a discovery inbox draft's prose ingredients into
 * structured rows (Haiku) and write it to content/recipes/. The write step; the
 * host gates it with per-tool approval. Deletes the inbox file on success. */
export async function normalizeInboxText(slug: string, deps: ToolDeps = {}): Promise<string> {
  const normalize = deps.normalizeInbox ?? normalizeInbox;
  const path = await normalize(slug, { yes: true });
  return `Normalized "${slug}" → ${path}. Inbox draft removed. Still published: false — review the body and source before publishing.`;
}

// ── Discovery (read-only discover → host-approval-gated save_to_inbox) ──
//
// discover_recipes lists ranked candidates and hands back each candidate as JSON
// the host passes verbatim to save_to_inbox — the same passthrough idiom as
// prepare_*→commit_log. Discovery is read-only; saving a draft is the write.

/** discover_recipes — crawl favorite sites (optionally an ingredient-targeted
 * web search) and return ranked candidates with the JSON to save one. Read-only;
 * facts only (ingredient lists), never the source's method or prose. */
export async function discoverRecipesText(
  input: {
    ingredients: string[];
    site?: string;
    web?: boolean;
    limit?: number;
    dishType?: DishType;
    proteins?: string[];
  },
  deps: ToolDeps = {},
): Promise<string> {
  const discover = deps.runDiscover ?? runDiscover;
  const { kept, dropped, urlsVisited, extracted, usedWeb } = await discover(
    input as DiscoverInput,
  );

  if (kept.length === 0) {
    return (
      `No recipes kept (visited ${urlsVisited} URL(s), ${extracted} extracted, ` +
      `${dropped.length} dropped${usedWeb ? '; web search ran' : ''}). ` +
      `Try different ingredients, add web=true, or widen the protein filter.`
    );
  }

  const lines = [
    `Found ${kept.length} recipe(s) (visited ${urlsVisited} URL(s), ` +
      `${extracted} extracted${usedWeb ? ', +web-search' : ''}):`,
  ];
  for (const [i, r] of kept.entries()) {
    const c = r.candidate;
    const tags = [`score=${r.score.toFixed(0)}`];
    if (input.ingredients.length > 0) tags.push(`coverage=${Math.round(r.coverage * 100)}%`);
    if (r.proteinsDetected.length > 0) tags.push(`protein=${r.proteinsDetected.join('/')}`);
    lines.push(
      `\n[${i + 1}] ${c.title}  (${tags.join(', ')})\n` +
        `    ${c.url}\n` +
        `    ${c.sourceHost}${c.author ? ` · ${c.author}` : ''} · ${c.ingredients.length} ingredients`,
    );
  }
  lines.push(
    `\nNothing is saved yet. To capture one into the inbox (a published: false ` +
      `draft, normalized later), call save_to_inbox with that candidate object:\n` +
      `\`\`\`json\n${JSON.stringify(kept.map((r) => r.candidate), null, 2)}\n\`\`\``,
  );
  return lines.join('\n');
}

/** save_to_inbox — stage a discovered candidate as a published: false inbox
 * draft (prose carry-through), destined for normalize_inbox. The write step; the
 * host gates it with per-tool approval. `subtype` 'found' credits + links without
 * adaptation; 'adapted' (default) is for recipes you'll rework. */
export async function saveToInboxText(
  candidate: RecipeCandidate,
  opts: { subtype?: 'adapted' | 'found' } = {},
  deps: ToolDeps = {},
): Promise<string> {
  const save = deps.saveToInbox ?? saveToInbox;
  const subtype = opts.subtype ?? 'adapted';
  const path = await save(candidate, { subtype });
  return (
    `Saved "${candidate.title}" → ${path} (as ${subtype}, published: false). ` +
    `Next: call normalize_inbox with its slug to structure the ingredients.`
  );
}
