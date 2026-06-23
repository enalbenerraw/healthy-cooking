// The MCP server: registers the read-only tools over the cores in tools.ts.
// Built as a factory taking injectable deps so a test can drive it with fakes,
// and so index.ts is just "create + connect stdio".
//
// Tool descriptions carry the project's invariants (USDA-only nutrition, misses
// never fabricated, read-only) so the host model uses them correctly without
// re-explaining each call. Writes are a later PR; nothing here mutates state.

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { recipeNutritionText, todaySummaryText, weeklyDigestText, type ToolDeps } from './tools.js';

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

  return server;
}
