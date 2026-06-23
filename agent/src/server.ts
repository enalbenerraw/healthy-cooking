// The MCP server: registers the read-only tools over the cores in tools.ts.
// Built as a factory taking injectable deps so a test can drive it with fakes,
// and so index.ts is just "create + connect stdio".
//
// Tool descriptions carry the project's invariants (USDA-only nutrition, misses
// never fabricated, read-only) so the host model uses them correctly without
// re-explaining each call. Writes are a later PR; nothing here mutates state.

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  commitLogText,
  discoverRecipesText,
  normalizeInboxText,
  prepareMealLogText,
  prepareRecipeLogText,
  recipeNutritionText,
  saveToInboxText,
  todaySummaryText,
  weeklyDigestText,
  type ToolDeps,
} from './tools.js';

/** Validates a row handed to commit_log. Mirrors the MealRow shape so the host
 * model can't write a malformed or fabricated row; nutrients are nullable
 * because an FDC miss is logged as null, never guessed. */
const mealRowSchema = z.object({
  timestamp: z.string(),
  meal_type: z.enum(['breakfast', 'lunch', 'dinner', 'snack']),
  item: z.string(),
  qty: z.number(),
  unit: z.string(),
  grams: z.number(),
  kcal: z.number().nullable(),
  protein_g: z.number().nullable(),
  carbs_g: z.number().nullable(),
  fat_g: z.number().nullable(),
  fiber_g: z.number().nullable(),
  fdc_id: z.number().nullable(),
  fdc_description: z.string().nullable(),
  raw_transcript: z.string(),
});

/** Validates a candidate handed to save_to_inbox. Mirrors RecipeCandidate so the
 * host passes back what discover_recipes returned, not a fabricated recipe.
 * Nullable fields stay null when the source omitted them. */
const recipeCandidateSchema = z.object({
  url: z.string(),
  sourceHost: z.string(),
  title: z.string(),
  author: z.string().nullable(),
  ingredients: z.array(z.string()),
  category: z.string().nullable(),
  cuisine: z.string().nullable(),
  recipeYield: z.string().nullable(),
  description: z.string().nullable(),
  image: z.string().nullable(),
  datePublished: z.string().nullable(),
  license: z.string().nullable(),
});

/** Run a tool core, returning its text — or a tool-level error result (so the
 * host shows the message instead of the connection dropping). */
async function asResult(run: () => Promise<string>) {
  try {
    return { content: [{ type: 'text' as const, text: await run() }] };
  } catch (err) {
    const text = err instanceof Error ? err.message : 'Tool failed';
    return { content: [{ type: 'text' as const, text }], isError: true };
  }
}

export function createAgentServer(deps: ToolDeps = {}): McpServer {
  const server = new McpServer({ name: 'healthy-cooking', version: '0.1.0' });

  server.registerTool(
    'today_summary',
    {
      title: "Today's food-log summary",
      description:
        "Read back today's logged meals: total calories and macros, grouped by " +
        'meal type. Read-only (never writes). FDC-miss rows count as 0 and are ' +
        'flagged, never fabricated. Set test=true to read the test sheet.',
      inputSchema: { test: z.boolean().optional() },
    },
    ({ test }) => asResult(() => todaySummaryText({ test }, deps)),
  );

  server.registerTool(
    'recipe_nutrition',
    {
      title: 'Recipe per-serving nutrition',
      description:
        "Compute a library recipe's per-serving nutrition by summing USDA FDC " +
        'lookups across its ingredients. `slug` is the recipe file slug (searched ' +
        'across original/adapted/found). Read-only. Ingredients with no FDC match ' +
        'are listed and counted as 0, never guessed.',
      inputSchema: { slug: z.string().min(1) },
    },
    ({ slug }) => asResult(() => recipeNutritionText(slug, deps)),
  );

  server.registerTool(
    'weekly_digest',
    {
      title: 'Weekly food-log digest',
      description:
        "Markdown digest of an ISO week's log: per-day totals, per-logged-day " +
        "averages vs the profile's targets, a per-meal kcal split, and an FDC-miss " +
        'floor note. Read-only. `week` is an ISO stamp like 2026-W25 (defaults to ' +
        'the current week); set test=true to read the test sheet.',
      inputSchema: {
        week: z
          .string()
          .regex(/^\d{4}-W\d{2}$/, 'week must look like 2026-W25')
          .optional(),
        test: z.boolean().optional(),
      },
    },
    ({ week, test }) => asResult(() => weeklyDigestText({ week, test }, deps)),
  );

  // ── Write tools: two-step prepare → commit. The prepare_* tools are
  //    read-only; commit_log and normalize_inbox are the writes, gated by the
  //    host's per-tool approval. ──

  server.registerTool(
    'prepare_meal_log',
    {
      title: 'Prepare a meal-log entry (review before writing)',
      description:
        'Parse a dictated or typed meal, look up USDA nutrition, and return the ' +
        'exact rows that WOULD be logged — writes nothing. Log what was actually ' +
        'eaten; do not filter or substitute foods. A food that names one of the ' +
        "user's library recipes logs as one composite row. FDC misses are logged " +
        'as null, never guessed. Then call commit_log with the returned rows. ' +
        '`date` (YYYY-MM-DD) backdates the entry.',
      inputSchema: {
        transcript: z.string().min(1),
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD')
          .optional(),
      },
    },
    ({ transcript, date }) => asResult(() => prepareMealLogText({ transcript, date }, deps)),
  );

  server.registerTool(
    'prepare_recipe_log',
    {
      title: 'Prepare a recipe-log entry (review before writing)',
      description:
        "Prepare a log entry for a library recipe by slug, using the recipe's " +
        'exact ingredient grams (no AI estimation). Writes nothing — returns the ' +
        'rows to review, then call commit_log. `date` (YYYY-MM-DD) backdates it.',
      inputSchema: {
        slug: z.string().min(1),
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD')
          .optional(),
      },
    },
    ({ slug, date }) => asResult(() => prepareRecipeLogText({ slug, date }, deps)),
  );

  server.registerTool(
    'commit_log',
    {
      title: 'Commit prepared rows to the food log (writes the Sheet)',
      description:
        'Append rows from prepare_meal_log / prepare_recipe_log to the Google ' +
        'Sheet. This WRITES — pass the rows exactly as prepared, do not invent or ' +
        'edit nutrient values. `test=true` routes to the test sheet (SHEETS_ID_TEST); ' +
        'omit it to write the live log.',
      inputSchema: {
        rows: z.array(mealRowSchema).min(1),
        test: z.boolean().optional(),
      },
    },
    ({ rows, test }) => asResult(() => commitLogText(rows, { test }, deps)),
  );

  server.registerTool(
    'normalize_inbox',
    {
      title: 'Normalize a discovery inbox draft into a recipe (writes a file)',
      description:
        'Convert a discovery inbox draft\'s prose ingredients into structured rows ' +
        '(via Claude) and write it to content/recipes/. This WRITES a file and ' +
        'deletes the inbox draft. The recipe lands published: false — never ' +
        'auto-publish. `slug` is the inbox draft slug.',
      inputSchema: { slug: z.string().min(1) },
    },
    ({ slug }) => asResult(() => normalizeInboxText(slug, deps)),
  );

  // ── Discovery: read-only discover_recipes → host-approval-gated save_to_inbox. ──

  server.registerTool(
    'discover_recipes',
    {
      title: 'Discover recipes from favorite sites (read-only)',
      description:
        'Crawl the curated favorite recipe sites for recipes matching ' +
        '`ingredients` (ranked by how many you have), and return candidates with ' +
        'links. Read-only — writes nothing. Honor the user\'s protein preferences: ' +
        'focus on chicken and seafood, exclude beef and pork, and offer ' +
        'plant-based options (tofu, tempeh, legumes) — pass `proteins` as an ' +
        'allowlist to filter (e.g. ["chicken","salmon","tofu"]). `site` restricts ' +
        "to one host (e.g. 'seriouseats.com'); `dishType` is main|side; `web=true` " +
        'adds an ingredient-targeted web search (~$0.01/search) ahead of the crawl. ' +
        'Facts only (ingredient lists) — never reproduce the source method or prose. ' +
        'To capture a result, pass its candidate object to save_to_inbox.',
      inputSchema: {
        ingredients: z.array(z.string()).default([]),
        site: z.string().optional(),
        web: z.boolean().optional(),
        limit: z.number().int().positive().optional(),
        dishType: z.enum(['main', 'side']).optional(),
        proteins: z.array(z.string()).optional(),
      },
    },
    (input) => asResult(() => discoverRecipesText(input, deps)),
  );

  server.registerTool(
    'save_to_inbox',
    {
      title: 'Save a discovered recipe to the inbox (writes a file)',
      description:
        'Stage a candidate from discover_recipes as a published: false inbox draft, ' +
        'destined for normalize_inbox. This WRITES a file — pass the candidate object ' +
        'exactly as discover_recipes returned it; do not invent ingredients. ' +
        "`subtype` 'found' credits + links the source without adaptation; 'adapted' " +
        "(default) is for a recipe you'll rework. Lands published: false — never " +
        'auto-publish. Source prose is never reproduced; ingredient lists (facts) are fine.',
      inputSchema: {
        candidate: recipeCandidateSchema,
        subtype: z.enum(['adapted', 'found']).optional(),
      },
    },
    ({ candidate, subtype }) => asResult(() => saveToInboxText(candidate, { subtype }, deps)),
  );

  return server;
}
