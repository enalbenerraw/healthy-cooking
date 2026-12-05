// Callable cores for the tracker's logging commands. These functions do the
// actual work — parse → FDC lookup → build rows, and read-back summaries — with
// NO console output, NO interactive prompts, and NO mic/whisper capture. Those
// belong to the caller: the CLI (cli.ts) owns arg-parsing, narration, and the
// [y/n/edit] confirm loop; an MCP tool or an HTTP endpoint (e.g. iPhone voice
// logging) wraps the same cores with host-side approval instead.
//
// The split is deliberate: prepareLog() builds the rows but never writes, and
// committing is a separate appendRows() call. Approval lives with whoever owns
// the UI, so every consumer can preview the rows, then commit — the CLI via the
// [y/n/edit] loop, an MCP host via per-tool write approval, the iPhone endpoint
// implicitly.
//
// Dependencies (Claude parse, FDC lookup, recipe loading) are injectable with
// real defaults, mirroring computeRecipeNutrition's `lookup` parameter, so the
// orchestration is unit-testable without network or API keys.

import type { FdcFood, MealRow, ParsedMeal } from '@healthy-cooking/shared';
import { parseDateArg } from './date.js';
import { lookupFood, scale } from './fdc.js';
import { buildRecipeRow, computeRecipeNutrition, recipeServingGrams } from './nutrition.js';
import { parseMeal } from './parse.js';
import {
  listRecipes,
  loadRecipe,
  recipeToParsedMeal,
  type LoadedRecipe,
  type RecipeRef,
} from './recipe.js';
import { readRows } from './sheets.js';
import { formatDaySummary, rowsForLocalDay, sumTotals, type DayTotals } from './summary.js';

type LookupFn = (query: string) => Promise<FdcFood | null>;

/** How a single parsed item resolved, in the order the CLI prints it. A
 * recipe reference that fails to load emits a `recipe-missing` note and is
 * then followed by the ordinary `fdc`/`fdc-miss` resolution for the same item,
 * mirroring the fall-through to a plain FDC lookup. */
export type ItemResolution =
  | { kind: 'recipe'; name: string; slug: string; servings: number; kcal: number; misses: string[] }
  | { kind: 'recipe-missing'; name: string; slug: string }
  | { kind: 'fdc'; name: string; food: FdcFood }
  | { kind: 'fdc-miss'; name: string };

/** Input to prepareLog: either a transcript (voice/text, parsed by Claude) or a
 * library recipe slug (exact grams, no estimation). `date` backdates the row. */
export type LogInput =
  | { kind: 'text'; transcript: string; date?: string }
  | { kind: 'recipe'; recipeSlug: string; date?: string };

/** Injectable dependencies, defaulting to the real network/API-backed ones. */
export interface LogDeps {
  parse?: (transcript: string, recipes: RecipeRef[]) => Promise<ParsedMeal>;
  listRecipes?: () => Promise<RecipeRef[]>;
  loadRecipe?: (slug: string) => Promise<LoadedRecipe>;
  lookup?: LookupFn;
}

/** Result of prepareLog: the rows to write plus everything a caller needs to
 * narrate the outcome. Nothing has been written yet — commit with appendRows. */
export interface PreparedLog {
  parsed: ParsedMeal;
  transcript: string;
  /** ISO timestamp stamped on every row (now, or noon-local of `date`). */
  timestamp: string;
  rows: MealRow[];
  resolutions: ItemResolution[];
  /** Names of items that hit no FDC match (rows have null nutrients). */
  misses: string[];
  /** Set only on the recipe path, for the CLI's `📖 Recipe:` header. */
  recipe?: { title: string; slug: string };
}

/** Units that measure an amount of food rather than count servings. */
const MEASURE_UNITS = new Set([
  'g', 'gram', 'grams', 'kg', 'oz', 'ounce', 'ounces', 'lb', 'lbs', 'pound', 'pounds',
  'cup', 'cups', 'tbsp', 'tablespoon', 'tablespoons', 'tsp', 'teaspoon', 'teaspoons',
  'ml', 'l', 'liter', 'liters', 'fl oz',
]);

/**
 * Servings eaten of a referenced library recipe. A recipe named with a weight
 * or volume ("four ounces of my egg salad") is that amount, so servings come
 * from its grams over one serving's grams; reading the 4 as servings logged
 * 1,920 g. A count ("my lentil bowl", "2 servings") is servings as said.
 */
export function recipeServings(
  item: { qty: number; unit: string; grams: number },
  servingGrams: number,
): number {
  if (MEASURE_UNITS.has(item.unit.trim().toLowerCase()) && item.grams > 0 && servingGrams > 0) {
    return Math.round((item.grams / servingGrams) * 100) / 100;
  }
  return item.qty > 0 ? item.qty : 1;
}

/** Build one FDC-backed log row, scaling per-100g nutrients to the portion. A
 * food of null (FDC miss) yields null nutrients — never fabricated. */
export function buildRow(
  item: { name: string; qty: number; unit: string; grams: number },
  mealType: MealRow['meal_type'],
  food: FdcFood | null,
  timestamp: string,
  transcript: string,
): MealRow {
  return {
    timestamp,
    meal_type: mealType,
    item: item.name,
    qty: item.qty,
    unit: item.unit,
    grams: item.grams,
    kcal: scale(food?.nutrients.kcal, item.grams),
    protein_g: scale(food?.nutrients.protein_g, item.grams),
    carbs_g: scale(food?.nutrients.carbs_g, item.grams),
    fat_g: scale(food?.nutrients.fat_g, item.grams),
    fiber_g: scale(food?.nutrients.fiber_g, item.grams),
    fdc_id: food?.fdc_id ?? null,
    fdc_description: food?.description ?? null,
    raw_transcript: transcript,
  };
}

/**
 * Parse a meal (from a transcript or a recipe slug), resolve each item's
 * nutrition via FDC (or, for a referenced library recipe, its computed
 * composite nutrition), and build the rows to log. Does not write.
 *
 * A `recipe_slug` on a parsed item that fails to load falls back to a plain
 * FDC lookup — an unvalidated slug is never trusted — so a parser slip degrades
 * gracefully instead of erroring.
 */
export async function prepareLog(input: LogInput, deps: LogDeps = {}): Promise<PreparedLog> {
  const parse = deps.parse ?? parseMeal;
  const list = deps.listRecipes ?? listRecipes;
  const load = deps.loadRecipe ?? loadRecipe;
  const lookup = deps.lookup ?? lookupFood;

  // Resolve the timestamp up front so a bad --date fails before any API call.
  const timestamp = (input.date ? parseDateArg(input.date) : new Date()).toISOString();

  // 1. Produce a ParsedMeal — from the recipe file, or from the transcript.
  let parsed: ParsedMeal;
  let transcript: string;
  let recipeHeader: PreparedLog['recipe'];
  if (input.kind === 'recipe') {
    const recipe = await load(input.recipeSlug);
    parsed = recipeToParsedMeal(recipe);
    transcript = `[recipe:${recipe.slug}]`;
    recipeHeader = { title: recipe.title, slug: recipe.slug };
  } else {
    transcript = input.transcript;
    // Offer the parser the recipe library so a spoken food naming one of the
    // user's own recipes is flagged for composite logging, not an FDC guess.
    parsed = await parse(transcript, await list());
  }

  // 2. Resolve each item to a row. Recipe references resolve to one composite
  //    row from computeRecipeNutrition; everything else is an FDC lookup.
  //    Items resolve concurrently (each lookup is a USDA search plus a
  //    selection call), then are assembled in the order they were said.
  // A missing recipe records a resolution but no row of its own; the item
  // then falls through to a plain FDC lookup, which adds the row.
  type Resolved = { resolution: ItemResolution; row?: MealRow; miss?: string };
  const resolveItem = async (item: (typeof parsed.items)[number]): Promise<Resolved[]> => {
    const out: Resolved[] = [];
    if (item.recipe_slug) {
      let recipe: LoadedRecipe | undefined;
      try {
        recipe = await load(item.recipe_slug);
      } catch {
        out.push({ resolution: { kind: 'recipe-missing', name: item.name, slug: item.recipe_slug } });
      }
      if (recipe) {
        const nutrition = await computeRecipeNutrition(recipe, lookup);
        const servings = recipeServings(item, recipeServingGrams(recipe));
        out.push({
          resolution: {
            kind: 'recipe',
            name: item.name,
            slug: recipe.slug,
            servings,
            kcal: Math.round(nutrition.kcal * servings),
            misses: nutrition.misses,
          },
          row: buildRecipeRow(recipe, nutrition, servings, parsed.meal_type, timestamp, transcript),
        });
        return out;
      }
    }
    const food = await lookup(item.name);
    out.push({
      resolution: food ? { kind: 'fdc', name: item.name, food } : { kind: 'fdc-miss', name: item.name },
      row: buildRow(item, parsed.meal_type, food, timestamp, transcript),
      miss: food ? undefined : item.name,
    });
    return out;
  };

  const rows: MealRow[] = [];
  const resolutions: ItemResolution[] = [];
  const misses: string[] = [];
  for (const resolved of (await Promise.all(parsed.items.map(resolveItem))).flat()) {
    resolutions.push(resolved.resolution);
    if (resolved.row) rows.push(resolved.row);
    if (resolved.miss) misses.push(resolved.miss);
  }

  return { parsed, transcript, timestamp, rows, resolutions, misses, recipe: recipeHeader };
}

/** A local calendar day as YYYY-MM-DD (the same local day `rowsForLocalDay`
 * selects, so the label always matches the rows). */
function localDateStamp(d: Date): string {
  const pad2 = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export interface DaySummary {
  /** The local day summarized, YYYY-MM-DD. */
  date: string;
  /** Only that day's rows, not the whole log. */
  rows: MealRow[];
  totals: DayTotals;
  text: string;
}

/**
 * Read back a day's logged rows and format the totals summary. Read-only — no
 * recording, parsing, or writing. `ref` defaults to now (today's local day).
 */
export async function summarizeDay(
  opts: { test?: boolean; ref?: Date } = {},
  deps: { readRows?: typeof readRows } = {},
): Promise<DaySummary> {
  const read = deps.readRows ?? readRows;
  const ref = opts.ref ?? new Date();
  const rows = rowsForLocalDay(await read({ test: opts.test }), ref);
  return { date: localDateStamp(ref), rows, totals: sumTotals(rows), text: formatDaySummary(rows, ref) };
}
