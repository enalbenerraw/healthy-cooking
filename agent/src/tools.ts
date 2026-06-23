// Tool cores for the MCP server. Each function is a thin, I/O-free wrapper over
// an existing tracker/planner core: it gathers the data and returns the text a
// host would show. No MCP types here and no console output (stdio MCP owns
// stdout for the protocol) — so these are unit-testable with injected deps,
// exactly like the tracker's log-core and the endpoint's handlers.
//
// All three tools are READ-ONLY: they never write to the Sheet or the
// filesystem. Writes (log_meal, log_recipe, …) are PR3.

import { isoWeekStamp } from 'tracker/backup';
import { formatDigestMarkdown, weeklyDigest } from 'tracker/digest';
import { summarizeDay } from 'tracker/log-core';
import { computeRecipeNutrition } from 'tracker/nutrition';
import { loadRecipe } from 'tracker/recipe';
import { readRows } from 'tracker/sheets';
import { profile } from 'planner/targets.config';
import { computeTargets } from 'planner/targets';

/** Injectable backends, defaulting to the real network/API/filesystem cores.
 * Tests pass fakes; production passes nothing. */
export interface ToolDeps {
  summarizeDay?: typeof summarizeDay;
  loadRecipe?: typeof loadRecipe;
  computeRecipeNutrition?: typeof computeRecipeNutrition;
  readRows?: typeof readRows;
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
