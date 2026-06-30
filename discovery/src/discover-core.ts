// Callable discovery core: the fetch → extract → scrape → prose → rank pipeline
// with no console output and no arg parsing, so the CLI, the MCP `discover_recipes`
// tool, and tests all drive one implementation. This is the discovery sibling of
// the tracker's log-core: I/O is injectable, the result is structured data.
//
// The CLI keeps its own console formatting and prints progress via `onProgress`;
// the agent tool ignores progress and formats the returned RankingResult itself.

import type {
  DishType,
  RecipeCandidate,
  RecipeSource,
} from '@healthy-cooking/shared';
import { extractRecipes } from './extract.js';
import { fetchUrl as realFetchUrl, RobotsBlockedError } from './fetch.js';
import { proseExtractRecipe as realProseExtract } from './prose.js';
import { scrapeRecipes } from './scrape.js';
import { rankCandidates, type RankingResult } from './rank.js';
import { FAVORITE_SITES } from './sites.js';
import { mergeSources } from './sources/chain.js';
import { FavoriteSitesSource } from './sources/favorites.js';
import { WebSearchSource } from './sources/websearch.js';

export const DEFAULT_DISCOVER_LIMIT = 10;

/** Default score floor: drop weakly-relevant candidates (roughly <35% of the
 * query's ingredients covered). Overridable via `minScore`; 0 disables. Only
 * bites when the query has ingredients (see rankCandidates). */
export const DEFAULT_MIN_SCORE = 35;

export interface DiscoverInput {
  /** Ingredients to rank by coverage. Does not steer the crawl. */
  ingredients: string[];
  /** Restrict the favorite-site crawl to one host (e.g. 'seriouseats.com'). */
  site?: string;
  /** Prepend an ingredient-targeted web search ahead of the favorites crawl.
   * Ignored when `site` is set (favorites wins, same as the CLI). */
  web?: boolean;
  /** URLs to fetch per source. Defaults to DEFAULT_DISCOVER_LIMIT. */
  limit?: number;
  dishType?: DishType;
  proteins?: string[];
  /** Drop kept candidates scoring below this floor (only when `ingredients` is
   * non-empty). Defaults to DEFAULT_MIN_SCORE; pass 0 to disable. */
  minScore?: number;
}

/** Injectable I/O boundaries. Production passes nothing; tests pass fakes. */
export interface DiscoverDeps {
  fetchUrl?: typeof realFetchUrl;
  proseExtract?: typeof realProseExtract;
  /** Override the URL source entirely (default is built from `web`/`site`). */
  source?: RecipeSource;
}

export interface DiscoverResult extends RankingResult {
  /** Number of candidate URLs the source surfaced and we fetched. */
  urlsVisited: number;
  /** Total recipes extracted across all URLs (before ranking). */
  extracted: number;
  /** True when an ingredient-targeted web search ran ahead of favorites. */
  usedWeb: boolean;
}

/** Build the default source: web search chained ahead of the favorites crawl
 * when `web` is set and no single `site` is pinned. */
function defaultSource(web: boolean, site: string | undefined): {
  source: RecipeSource;
  usedWeb: boolean;
} {
  const favorites = new FavoriteSitesSource(FAVORITE_SITES);
  const usedWeb = web && !site;
  const source = usedWeb
    ? mergeSources('web+favorites', [new WebSearchSource(), favorites])
    : favorites;
  return { source, usedWeb };
}

/**
 * Run the full discovery pipeline and return ranked candidates. Pure of console
 * I/O; progress lines (per-URL extraction results) go to the optional
 * `onProgress` callback so the CLI can print them to stderr while the agent tool
 * stays silent.
 */
export async function runDiscover(
  input: DiscoverInput,
  onProgress: (line: string) => void = () => {},
  deps: DiscoverDeps = {},
): Promise<DiscoverResult> {
  const fetchUrl = deps.fetchUrl ?? realFetchUrl;
  const proseExtract = deps.proseExtract ?? realProseExtract;
  const limit = input.limit ?? DEFAULT_DISCOVER_LIMIT;

  const built = defaultSource(Boolean(input.web), input.site);
  const source = deps.source ?? built.source;
  const usedWeb = deps.source ? false : built.usedWeb;

  // Hosts opted into the LLM prose-extraction fallback (sites.ts `prose: true`).
  // The fallback only fires for these, and only when structured parsing finds
  // nothing — so the per-page LLM cost stays bounded to sites known to need it.
  const proseHosts = new Set(FAVORITE_SITES.filter((s) => s.prose).map((s) => s.host));
  const candidates: RecipeCandidate[] = [];
  let urlsVisited = 0;

  for await (const discovered of source.discover({
    ingredients: input.ingredients,
    siteHost: input.site,
    dishType: input.dishType,
    proteins: input.proteins,
    limit,
  })) {
    urlsVisited++;
    try {
      const res = await fetchUrl(discovered.url);
      if (res.status !== 200) {
        onProgress(`  · ${discovered.url} → HTTP ${res.status}`);
        continue;
      }
      // JSON-LD first; fall back to HTML microdata for Article-only sites
      // that carry no Recipe JSON-LD block.
      let found = extractRecipes(res.body, discovered.url);
      let via = '';
      if (found.length === 0) {
        found = scrapeRecipes(res.body, discovered.url);
        if (found.length > 0) via = ' via microdata';
      }
      // Last resort for sites with no structured data at all: an LLM reads the
      // page text and pulls the ingredient list. Gated per-site (cost) and only
      // when both structured extractors came up empty.
      if (found.length === 0 && proseHosts.has(discovered.sourceHost)) {
        const c = await proseExtract(res.body, discovered.url);
        if (c) {
          found = [c];
          via = ' via prose (LLM)';
        }
      }
      candidates.push(...found);
      onProgress(
        `  · ${discovered.url} → ${found.length} recipe(s)${via}${res.fromCache ? ' (cached)' : ''}`,
      );
    } catch (err) {
      if (err instanceof RobotsBlockedError) {
        onProgress(`  · ${discovered.url} → robots-blocked`);
      } else {
        const message = err instanceof Error ? err.message : String(err);
        onProgress(`  · ${discovered.url} → error: ${message}`);
      }
    }
  }

  const ranking = rankCandidates(
    candidates,
    {
      ingredients: input.ingredients,
      dishType: input.dishType,
      proteins: input.proteins,
    },
    { minScore: input.minScore ?? DEFAULT_MIN_SCORE },
  );

  return { ...ranking, urlsVisited, extracted: candidates.length, usedWeb };
}
