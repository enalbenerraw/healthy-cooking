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
  normalizeInboxText,
  prepareMealLogText,
  prepareRecipeLogText,
  recipeNutritionText,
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

  return server;
}
