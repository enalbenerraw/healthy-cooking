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
 * Look up a food by free-text query. Returns the top match (Foundation +
 * SR Legacy preferred, since those are USDA's most reliable datasets), or
 * null if FDC has nothing. Cached by query to keep repeated lookups free.
 *
 * Note: nutrients are per 100g unless otherwise specified by USDA. Portion
 * math (qty + unit → grams) is intentionally out of scope for Phase 2.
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
  url.searchParams.set('pageSize', '5');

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

  const top = data.foods[0];
  const nutrients: FdcNutrients = {};
  for (const n of top.foodNutrients ?? []) {
    if (n.nutrientNumber === NUTRIENT_NUMBERS.kcal) nutrients.kcal = n.value;
    else if (n.nutrientNumber === NUTRIENT_NUMBERS.protein_g) nutrients.protein_g = n.value;
    else if (n.nutrientNumber === NUTRIENT_NUMBERS.fat_g) nutrients.fat_g = n.value;
    else if (n.nutrientNumber === NUTRIENT_NUMBERS.carbs_g) nutrients.carbs_g = n.value;
    else if (n.nutrientNumber === NUTRIENT_NUMBERS.fiber_g) nutrients.fiber_g = n.value;
  }

  const result: FdcFood = {
    fdc_id: top.fdcId,
    description: top.description,
    data_type: top.dataType,
    nutrients,
  };
  cache[cacheKey] = result;
  await saveCache('fdc', cache);
  return result;
}
