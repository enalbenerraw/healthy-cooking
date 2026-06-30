// Types for the discovery pipeline: ingredient query → candidate URLs →
// extracted recipes → ranked drafts. Kept dependency-free so any workspace
// can import cheaply.

export type DishType = 'main' | 'side';

/** What the user is searching for. Passed to every RecipeSource. */
export interface DiscoveryQuery {
  ingredients: string[];
  dishType?: DishType;
  /** Allowlist of acceptable proteins (e.g. ['chicken', 'tofu']). When set,
   * recipes whose primary protein isn't in the list get filtered or flagged. */
  proteins?: string[];
  /** Restrict to one favorite site by hostname (handy for testing). */
  siteHost?: string;
  /** Cap on URLs to surface per source. */
  limit?: number;
}

/** Strategy a favorite site declares for URL discovery. */
export type SiteStrategy =
  | { kind: 'sitemap'; sitemapUrl?: string }
  | { kind: 'rss'; feedUrl: string }
  | { kind: 'category-index'; indexUrls: string[] };

/** One entry in the curated favorite-sites list. */
export interface SiteEntry {
  name: string;
  /** Hostname used for --site filtering and dedupe (e.g. 'seriouseats.com'). */
  host: string;
  /** Full origin used for fetches and resolving relative URLs. */
  baseUrl: string;
  strategy: SiteStrategy;
  /** Optional include-filter applied to the URL pathname before fetch.
   * Saves fetches when the source (sitemap, RSS, category index) returns a
   * mix of recipes and non-recipe content. Unset = yield everything. */
  urlPathPattern?: RegExp;
  /** Opt this site into LLM prose-extraction: when both structured extractors
   * (JSON-LD, microdata) return nothing for a fetched page, fall back to a
   * Claude call that pulls the ingredient list out of free-form HTML. Off by
   * default — the LLM call costs money, so only set it for sites verified to
   * carry no structured recipe data (e.g. Squarespace prose recipes). */
  prose?: boolean;
  /** Send a realistic browser header set (User-Agent + Accept/Sec-Fetch-*)
   * to this host instead of the honest discovery UA. Some sites front their
   * content with a WAF that fingerprints headers and 403s anything that
   * doesn't look like a browser, even on paths their own robots.txt allows.
   * Off by default — set only for hosts verified to over-block (e.g.
   * foodnetwork). robots.txt is still fetched and honored; this changes the
   * request headers, not which paths we'll crawl. */
  browserHeaders?: boolean;
  /** Free-text editor note (e.g. 'paywall on some content'). */
  notes?: string;
}

/** A URL surfaced by a RecipeSource. The orchestrator fetches + extracts it. */
export interface DiscoveredUrl {
  url: string;
  /** Source adapter that surfaced it ('favorites', 'web-search', etc.). */
  sourceName: string;
  /** Hostname of the URL — denormalized for filtering/ranking. */
  sourceHost: string;
}

/** Pluggable URL-discovery backend. v1: FavoriteSitesSource. v2+: WebSearchSource. */
export interface RecipeSource {
  readonly name: string;
  discover(query: DiscoveryQuery): AsyncIterable<DiscoveredUrl>;
}

/** A recipe pulled from a page's schema.org/Recipe JSON-LD. Facts only —
 * no editorial prose. Nullable fields stay null when the source omits them. */
export interface RecipeCandidate {
  /** Page URL the recipe was extracted from. */
  url: string;
  /** Hostname of `url`, for grouping and protein/source heuristics. */
  sourceHost: string;
  title: string;
  /** JSON-LD `author` flattened to a string. Person.name, org.name, or the
   * raw string when that's all we got. */
  author: string | null;
  /** Raw strings from JSON-LD `recipeIngredient` (or `ingredients` legacy). */
  ingredients: string[];
  /** JSON-LD `recipeCategory`. Used as one input to dish-type inference. */
  category: string | null;
  /** JSON-LD `recipeCuisine`. */
  cuisine: string | null;
  /** JSON-LD `recipeYield`. Free-form ('4 servings', '1 loaf'). */
  recipeYield: string | null;
  description: string | null;
  /** First image URL when JSON-LD provides one. */
  image: string | null;
  /** ISO date string from JSON-LD `datePublished`. */
  datePublished: string | null;
  /** JSON-LD `license` if present — rare, but pull it when offered for the
   * draft's source: block. */
  license: string | null;
}
