import type { FdcFood, FdcNutrients } from '@healthy-cooking/shared';
import { loadCache, setCacheEntry } from './cache.js';
import { requireEnv } from './config.js';
import { haikuSelect, type SelectFn } from './fdc-select.js';

const BASE = 'https://api.nal.usda.gov/fdc/v1';
const CACHE_NAME = 'fdc-v2';

// USDA NDB (Nutrient Database) numbers — the keys we care about.
const NUTRIENT_NUMBERS: Record<keyof FdcNutrients, string> = {
  kcal: '208',
  protein_g: '203',
  fat_g: '204',
  carbs_g: '205',
  fiber_g: '291',
};

interface FdcSearchResponse {
  foods?: Array<{
    fdcId: number;
    description: string;
    dataType: string;
    foodNutrients?: Array<{
      nutrientNumber: string;
      value: number;
    }>;
  }>;
}

/**
 * Crude singular-form stemmer so query "egg" matches description "Eggs, ..."
 * and "banana" matches "Bananas, ...". Handles regular -s and -ies plurals;
 * avoids stripping "ss" (cress, glass), "us" (asparagus), and short words.
 */
function stem(t: string): string {
  if (t.length > 4 && t.endsWith('ies')) return t.slice(0, -3) + 'y';
  if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss') && !t.endsWith('us')) {
    return t.slice(0, -1);
  }
  return t;
}

function tokenize(s: string): string[] {
  return s
    .toLowerCase()
    .split(/[\s,()/\-]+/)
    .filter((t) => t.length >= 2)
    .map(stem);
}

// Sub-part qualifiers that, when present in the description but not the query,
// signal a different food than what the user asked for ("egg white" vs "egg",
// "banana powder" vs "banana"). Each such mismatch adds a -3 to the score.
const SUBPART_WORDS = new Set([
  'white', 'yolk', 'shell',
  'powder', 'dried', 'dehydrated',
  'concentrate', 'extract', 'syrup', 'paste',
  'flour',
]);

/**
 * Score a candidate description against the query.
 *
 *   +10 if the description's head noun (first token, stemmed) matches the
 *       query's head noun (last token, stemmed). This captures "egg" → "Egg,
 *       whole, raw" vs "Bagels, egg" — USDA descriptions are "<head>, <mods>"
 *       and English noun compounds put the head last ("sourdough bread").
 *   +5 per shared token (heavily weighted so a 2-token match wins over a
 *       1-token match even with a few extras).
 *   -1 per extra token the user didn't say.
 *   -3 per sub-part qualifier the user didn't say (egg-WHITE, banana-POWDER).
 */
function scoreMatch(query: string, description: string): number {
  const qTokens = tokenize(query);
  const dTokens = tokenize(description);
  if (qTokens.length === 0 || dTokens.length === 0) return -Infinity;

  const qHead = qTokens[qTokens.length - 1];
  const dHead = dTokens[0];
  const headBonus = qHead === dHead ? 10 : 0;

  const qSet = new Set(qTokens);
  const dSet = new Set(dTokens);
  let matches = 0;
  let extras = 0;
  let subpartPenalty = 0;
  for (const t of dSet) {
    if (qSet.has(t)) {
      matches++;
    } else {
      extras++;
      if (SUBPART_WORDS.has(t)) subpartPenalty += 3;
    }
  }

  return headBonus + matches * 5 - extras - subpartPenalty;
}

/**
 * Map a food's raw FDC nutrient rows to our nutrient subset. Energy is the
 * subtle one: SR Legacy and Branded foods report "Energy (KCAL)" under nutrient
 * 208, but Foundation foods frequently OMIT 208 and report only Atwater energy
 * — 958 (specific factors) or 957 (general factors), both already in kcal. We
 * prefer 208, then 958, then 957, so a Foundation food (chicken, lentils, oil)
 * doesn't silently contribute 0 kcal. Exported for testing.
 */
export function extractNutrients(
  foodNutrients: Array<{ nutrientNumber: string; value: number }>,
): FdcNutrients {
  const nutrients: FdcNutrients = {};
  const energy = new Map<string, number>();
  for (const n of foodNutrients) {
    switch (n.nutrientNumber) {
      case '208':
      case '957':
      case '958':
        energy.set(n.nutrientNumber, n.value);
        break;
      case NUTRIENT_NUMBERS.protein_g:
        nutrients.protein_g = n.value;
        break;
      case NUTRIENT_NUMBERS.fat_g:
        nutrients.fat_g = n.value;
        break;
      case NUTRIENT_NUMBERS.carbs_g:
        nutrients.carbs_g = n.value;
        break;
      case NUTRIENT_NUMBERS.fiber_g:
        nutrients.fiber_g = n.value;
        break;
    }
  }
  const kcal = energy.get('208') ?? energy.get('958') ?? energy.get('957');
  if (kcal !== undefined) nutrients.kcal = kcal;
  return nutrients;
}

/**
 * FDC nutrients come back per 100g. Scale to an actual portion in grams so a
 * value reflects what was eaten — `value_portion = value_per_100g * grams / 100`.
 * Returns null for any nutrient the FDC entry didn't report (never fabricated).
 * Shared by the per-row builder (tracker log) and recipe nutrition summing.
 */
export function scale(value: number | undefined, grams: number): number | null {
  if (value === undefined) return null;
  return Math.round((value * grams) / 100 * 10) / 10;
}

/**
 * Sum of the positions at which the query's tokens appear in the description.
 * Lower means the matched terms sit closer to the head noun, i.e. they're more
 * central to the food's identity. Used only to break exact score ties:
 * "Oil, olive, salad or cooking" (olive at index 1) beats "Oil, corn, peanut,
 * and olive" (olive at index 4) for the query "olive oil".
 */
function matchPosition(query: string, description: string): number {
  const qSet = new Set(tokenize(query));
  let sum = 0;
  tokenize(description).forEach((t, i) => {
    if (qSet.has(t)) sum += i;
  });
  return sum;
}

/**
 * Pick the best description match for the query, with two refinements over a
 * plain top-score:
 *   1. Tie-break by `matchPosition` so the food whose matched terms are most
 *      central wins (pure "olive oil" over a "corn, peanut, and olive" blend).
 *   2. Skip a top candidate that yields NO calories when a lower-scoring one
 *      does. Some Foundation entries (pure oils, for instance) ship a full
 *      fatty-acid breakdown but no energy (208/957/958) and no total fat (204),
 *      so they would silently log 0 kcal. Prefer the best-scoring sibling that
 *      actually has energy; fall back to the top score when none has any, so a
 *      real FDC miss still surfaces rather than being hidden.
 */
export function pickBestMatch<
  T extends { description: string; foodNutrients?: Array<{ nutrientNumber: string; value: number }> },
>(query: string, foods: T[]): T {
  const ranked = [...foods]
    .map((f, i) => ({
      f,
      i,
      score: scoreMatch(query, f.description),
      pos: matchPosition(query, f.description),
    }))
    .sort((a, b) => b.score - a.score || a.pos - b.pos || a.i - b.i);
  const withEnergy = ranked.find(
    (r) => extractNutrients(r.f.foodNutrients ?? []).kcal !== undefined,
  );
  return (withEnergy ?? ranked[0]!).f;
}

/** Which step chose: the selector, or the word-overlap scorer after the
 * selector failed. Only selector decisions are worth caching. */
export interface FoodChoice<T> {
  food: T | null;
  decidedBy: 'selector' | 'fallback';
  /** With a selector "none": the USDA name to retry as an exact phrase. */
  usdaName?: string;
}

/**
 * Choose the USDA entry for what was said. Claude Haiku picks from the search
 * results (constrained to their ids), because USDA naming is too irregular
 * for word overlap alone: "Potato salad, home-prepared" vs "Salad dressing,
 * coleslaw", "Tomatoes, grape" vs "Cherries, sweet". `food` is null when no
 * candidate is that food, so the row logs as a miss instead of borrowing a
 * different food's calories. Candidates without energy are dropped first when
 * any have it (see pickBestMatch). If the selector fails, the word-overlap
 * scorer decides, so logging never stops on a selection outage.
 */
export async function chooseFood<
  T extends {
    fdcId: number;
    description: string;
    foodNutrients?: Array<{ nutrientNumber: string; value: number }>;
  },
>(query: string, foods: T[], select: SelectFn = haikuSelect): Promise<FoodChoice<T>> {
  if (foods.length === 0) return { food: null, decidedBy: 'selector' };
  const withEnergy = foods.filter((f) => extractNutrients(f.foodNutrients ?? []).kcal !== undefined);
  const pool = withEnergy.length > 0 ? withEnergy : foods;
  try {
    const { fdcId: id, usdaName } = await select(
      query,
      pool.map((f) => ({ fdcId: f.fdcId, description: f.description })),
    );
    if (id === null) {
      return usdaName ? { food: null, decidedBy: 'selector', usdaName } : { food: null, decidedBy: 'selector' };
    }
    const chosen = pool.find((f) => f.fdcId === id);
    if (!chosen) throw new Error(`selector returned id ${id}, which is not a candidate`);
    return { food: chosen, decidedBy: 'selector' };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`USDA match selection failed for "${query}"; using the word-overlap scorer. ${msg}`);
    return { food: pickBestMatch(query, foods), decidedBy: 'fallback' };
  }
}

/**
 * Look up a food by free-text query. Returns the chosen match (Foundation +
 * SR Legacy, USDA's most reliable datasets), or null if FDC has nothing or
 * none of the results is that food.
 *
 * Cached by query, but only for answers that won't change on a retry: a
 * selector pick, or FDC having no results. A fallback pick (selector outage)
 * and a selector "none" are not cached, so a transient failure or a one-off
 * "none" can't become permanent.
 *
 * Note: nutrients are per 100g unless otherwise specified by USDA. Scale to a
 * portion with `scale()` above (qty + unit → grams is the caller's job).
 */
async function searchFoods(apiKey: string, query: string): Promise<NonNullable<FdcSearchResponse['foods']>> {
  const url = new URL(`${BASE}/foods/search`);
  url.searchParams.set('api_key', apiKey);
  // POST, not GET: USDA's front end rejects about half of GET searches whose
  // query contains a double quote (a bare nginx 400), which the exact-phrase
  // retry below relies on. The same search as a JSON body has not failed.
  // Bounded like the selection call: a stalled USDA request otherwise waits on
  // Node's multi-minute socket defaults.
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query,
      dataType: ['Foundation', 'SR Legacy'],
      // 25, not 10: USDA's relevance ranking often leaves the plain food
      // ("Bread, whole-wheat") outside the first 10 results.
      pageSize: 25,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new Error(`FDC ${res.status}: ${await res.text()}`);
  }
  const data = (await res.json()) as FdcSearchResponse;
  return data.foods ?? [];
}

export interface LookupOptions {
  /** Who picks among the USDA results. Defaults to Claude Haiku. */
  select?: SelectFn;
  /** Read and write the pick cache. Off when comparing selectors, since the
   * cache holds Claude's picks. Defaults to true. */
  useCache?: boolean;
}

/** The stand-in for a bread USDA has no entry for (user decision 2026-12-13):
 * whole-grain bread, the closest default for how this household eats bread. */
export const BREAD_STAND_IN = 'whole-wheat bread';

const BREAD_WORDS =
  /\b(breads?|sourdough|toast|pita|bagels?|baguettes?|boule|ciabatta|focaccia|flatbreads?|naan|brioche|buns?)\b|\b(dinner|bread|wheat|grain|kaiser|sandwich) rolls?\b/i;
const NOT_A_BREAD = /crumb|pudding|stuffing|french toast|flour|bread ?fruit/i;

/** Whether a food name is a bread (and not bread crumbs, flour, pudding...). */
export function isBreadQuery(query: string): boolean {
  return BREAD_WORDS.test(query) && !NOT_A_BREAD.test(query);
}

export async function lookupFood(query: string, opts: LookupOptions = {}): Promise<FdcFood | null> {
  const apiKey = requireEnv('FDC_API_KEY');
  const select = opts.select ?? haikuSelect;
  const useCache = opts.useCache ?? true;
  // Required up front so a missing key fails loudly instead of quietly
  // degrading every lookup to the word-overlap fallback.
  if (!opts.select) requireEnv('ANTHROPIC_API_KEY');
  const cacheKey = query.toLowerCase().trim();

  // v2: choices made by chooseFood. The v1 cache holds word-overlap picks
  // (potato salad → coleslaw dressing) that must not be reused.
  if (useCache) {
    const cache = await loadCache<FdcFood | null>(CACHE_NAME);
    if (cacheKey in cache) {
      return cache[cacheKey];
    }
  }

  let foods = await searchFoods(apiKey, query);
  let { food: top, decidedBy, usdaName } = await chooseFood(query, foods, select);

  // One retry when the selector says none of the results is the food but
  // names what USDA calls it. The relevance search buries some plain foods:
  // "whole milk" returns 25 cheeses, yogurts, and baby cereals "with whole
  // milk", while "\"Milk, whole\"" returns the milk itself first.
  // The selector still judges the new results against what was said.
  if (top === null && decidedBy === 'selector' && usdaName) {
    // Both forms, in parallel: the quoted phrase finds contiguous names
    // ("Milk, whole"), plain words find names split by qualifiers ("Cereals,
    // oats, regular and quick, ..., cooked with water"). Phrase hits first.
    const name = usdaName.replaceAll('"', '');
    const [phrase, words] = await Promise.all([searchFoods(apiKey, `"${name}"`), searchFoods(apiKey, name)]);
    const seen = new Set<number>();
    const retried = [...phrase, ...words].filter((f) => !seen.has(f.fdcId) && seen.add(f.fdcId));
    if (retried.length > 0) {
      foods = retried;
      ({ food: top, decidedBy } = await chooseFood(query, retried, select));
    }
  }

  const result: FdcFood | null = top
    ? {
        fdc_id: top.fdcId,
        description: top.description,
        data_type: top.dataType,
        nutrients: extractNutrients(top.foodNutrients ?? []),
      }
    : null;
  const settled = foods.length === 0 || (decidedBy === 'selector' && result !== null);
  if (settled && useCache) await setCacheEntry(CACHE_NAME, cacheKey, result);

  // A bread USDA doesn't carry ("whole-grain sourdough") logs as whole-grain
  // bread rather than a miss. The description names the stand-in, so the
  // substitution is visible in every row; it is not cached under the original
  // query, so a later direct USDA match still wins.
  if (result === null && isBreadQuery(query) && cacheKey !== BREAD_STAND_IN) {
    const standIn = await lookupFood(BREAD_STAND_IN, opts);
    if (standIn) return { ...standIn, description: `${standIn.description} (stand-in for "${query}")` };
  }
  return result;
}
