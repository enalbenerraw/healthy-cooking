import type { FdcFood, FdcNutrients } from '@healthy-cooking/shared';
import { loadCache, saveCache } from './cache.js';
import { requireEnv } from './config.js';

const BASE = 'https://api.nal.usda.gov/fdc/v1';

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

/**
 * Look up a food by free-text query. Returns the top match (Foundation +
 * SR Legacy preferred, since those are USDA's most reliable datasets), or
 * null if FDC has nothing. Cached by query to keep repeated lookups free.
 *
 * Note: nutrients are per 100g unless otherwise specified by USDA. Scale to a
 * portion with `scale()` above (qty + unit → grams is the caller's job).
 */
export async function lookupFood(query: string): Promise<FdcFood | null> {
  const apiKey = requireEnv('FDC_API_KEY');
  const cacheKey = query.toLowerCase().trim();

  const cache = await loadCache<FdcFood | null>('fdc');
  if (cacheKey in cache) {
    return cache[cacheKey];
  }

  const url = new URL(`${BASE}/foods/search`);
  url.searchParams.set('api_key', apiKey);
  url.searchParams.set('query', query);
  url.searchParams.set('dataType', 'Foundation,SR Legacy');
  url.searchParams.set('pageSize', '10');

  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`FDC ${res.status}: ${await res.text()}`);
  }
  const data = (await res.json()) as FdcSearchResponse;

  if (!data.foods || data.foods.length === 0) {
    cache[cacheKey] = null;
    await saveCache('fdc', cache);
    return null;
  }

  const top = pickBestMatch(query, data.foods);
  const result: FdcFood = {
    fdc_id: top.fdcId,
    description: top.description,
    data_type: top.dataType,
    nutrients: extractNutrients(top.foodNutrients ?? []),
  };
  cache[cacheKey] = result;
  await saveCache('fdc', cache);
  return result;
}
