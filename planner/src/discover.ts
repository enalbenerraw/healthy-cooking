import type { DiscoveryQuery, MealItem, MealType, RecipeCandidate } from '@healthy-cooking/shared';
import { extractRecipes } from 'discovery/extract';
import { fetchUrl, RobotsBlockedError } from 'discovery/fetch';
import { normalizeProse } from 'discovery/normalize';
import { rankCandidates } from 'discovery/rank';
import { FAVORITE_SITES } from 'discovery/sites';
import { mergeSources } from 'discovery/sources/chain';
import { FavoriteSitesSource } from 'discovery/sources/favorites';
import { WebSearchSource } from 'discovery/sources/websearch';
import { computeMealNutrition } from './nutrition.js';
import type { FocusSession, MenuMeal } from './types.js';

const NO_MACROS = { kcal: null, protein_g: null, carbs_g: null, fat_g: null, fiber_g: null } as const;

export interface GapFillerOptions {
  /** Cap on recipe URLs fetched to build the candidate pool (network-bounded;
   * fetches are cached 7 days, so re-runs are cheap). */
  maxFetch?: number;
}

/**
 * Build a slot-filler that discovers focus-relevant recipes from the favorite
 * sites to cover menu slots the library can't. The pool is enumerated, fetched,
 * extracted, and ranked once (lazily, on first use); each call hands out the
 * next-best unused candidate. A discovered meal's `meal_type` is set to the
 * slot it fills (the sitemaps aren't meal-typed) — a suggestion the user
 * reviews. Returns null when the pool is exhausted, so the slot stubs out.
 */
export function createGapFiller(opts: GapFillerOptions = {}) {
  const maxFetch = opts.maxFetch ?? 24;
  let pool: RecipeCandidate[] | null = null;
  let cursor = 0;
  const usedUrls = new Set<string>();

  async function buildPool(focus: FocusSession): Promise<RecipeCandidate[]> {
    // Rank by focus-ingredient coverage; don't hard-gate on `proteins`
    // (that allowlist drops any recipe missing the exact focus protein, which
    // is too aggressive against an untargeted sitemap pool). The protein
    // convention still holds — rankCandidates drops beef/pork via its
    // EXCLUDED_PROTEINS list regardless. dishType is left off so snack/
    // breakfast slots aren't starved by a "main" bias.
    const query: DiscoveryQuery = {
      ingredients: focus.focus_ingredients,
      limit: maxFetch,
    };
    // Web search first (targeted by the focus ingredients), favorite-site
    // crawl second (broad, cached, free) as fallback. Both feed the same
    // extract+rank pool below, so ordering only sets priority within the
    // maxFetch budget — the ingredient-targeted hits get first claim.
    const source = mergeSources('web+favorites', [
      new WebSearchSource(),
      new FavoriteSitesSource(FAVORITE_SITES),
    ]);
    const candidates: RecipeCandidate[] = [];
    let fetched = 0;
    let skipped = 0;

    for await (const disc of source.discover(query)) {
      if (fetched >= maxFetch) break;
      fetched += 1;
      try {
        const res = await fetchUrl(disc.url);
        if (res.status >= 400) {
          skipped += 1;
          continue;
        }
        candidates.push(...extractRecipes(res.body, disc.url));
      } catch (err) {
        skipped += 1;
        if (!(err instanceof RobotsBlockedError)) {
          // network/parse failure on one URL — skip it, keep building the pool
        }
      }
    }

    // rankCandidates applies the protein convention (drops beef/pork) and
    // scores by focus coverage; kept is sorted best-first. Keep only candidates
    // that actually touch a focus ingredient (coverage > 0) — a zero-coverage
    // recipe is just noise we don't want standing in for a planned meal.
    const ranked = rankCandidates(candidates, query);
    const relevant = ranked.kept.filter((k) => k.coverage > 0).map((k) => k.candidate);
    console.log(
      `   discovery: fetched ${fetched} url(s)` +
        (fetched >= maxFetch ? ` (capped at ${maxFetch})` : '') +
        `, ${skipped} skipped, ${relevant.length} focus-relevant candidate(s) pooled`,
    );
    return relevant;
  }

  /** Convert a ranked candidate into a menu meal, estimating nutrition from its
   * prose ingredients (Haiku prose→grams → FDC). Any failure leaves macros
   * null — an honest gap, never a fabricated number. */
  async function toMeal(cand: RecipeCandidate, slot: MealType): Promise<MenuMeal> {
    let macros: {
      kcal: number | null;
      protein_g: number | null;
      carbs_g: number | null;
      fat_g: number | null;
      fiber_g: number | null;
    } = { ...NO_MACROS };

    try {
      if (cand.ingredients.length > 0) {
        const norm = await normalizeProse({
          title: cand.title,
          recipe_yield: cand.recipeYield ?? undefined,
          category: cand.category ?? undefined,
          cuisine: cand.cuisine ?? undefined,
          prose: cand.ingredients,
          ref: cand.url,
        });
        const items: MealItem[] = norm.lines
          .filter((l): l is Extract<typeof l, { kind: 'row' }> => l.kind === 'row')
          .map((l) => ({ name: l.name, qty: l.qty, unit: l.unit, grams: l.grams }));
        if (items.length > 0) {
          const nut = await computeMealNutrition(items);
          if (nut.misses.length < items.length) {
            macros = {
              kcal: nut.kcal,
              protein_g: nut.protein_g,
              carbs_g: nut.carbs_g,
              fat_g: nut.fat_g,
              fiber_g: nut.fiber_g,
            };
          }
        }
      }
    } catch {
      // normalize or FDC failed — keep macros null
    }

    return { meal_type: slot, title: cand.title, source: cand.url, ...macros };
  }

  return {
    /** SelectDeps.discoverMeal: next-best unused candidate for the slot. */
    async discoverMeal(slot: MealType, focus: FocusSession): Promise<MenuMeal | null> {
      if (pool === null) pool = await buildPool(focus);
      while (cursor < pool.length) {
        const cand = pool[cursor]!;
        cursor += 1;
        if (usedUrls.has(cand.url)) continue;
        usedUrls.add(cand.url);
        return toMeal(cand, slot);
      }
      return null; // pool exhausted → slot becomes a stub
    },
  };
}
