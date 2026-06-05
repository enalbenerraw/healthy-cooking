import Anthropic from '@anthropic-ai/sdk';
import type { ContentBlock } from '@anthropic-ai/sdk/resources/messages';
import type { DiscoveredUrl, DiscoveryQuery, RecipeSource } from '@healthy-cooking/shared';
import { requireEnv } from '../secrets.js';

const MODEL = 'claude-haiku-4-5';

// Cap on web searches per discover() call. Each search is metered (~$0.01) and
// its results add input tokens, so this bounds per-query cost. See the cost
// breakdown in docs/discovery.md.
const MAX_SEARCHES = 5;

/**
 * Pull recipe-page URLs out of an Anthropic response's content blocks.
 *
 * Pure and network-free so it can be unit-tested against fabricated blocks.
 * Walks every `web_search_tool_result` block, collects each result's URL,
 * dedupes (first occurrence wins), and tags it with the source name + host.
 * Error result blocks (a failed search) and malformed URLs contribute nothing.
 */
export function harvestUrls(content: ContentBlock[], sourceName: string): DiscoveredUrl[] {
  const seen = new Set<string>();
  const out: DiscoveredUrl[] = [];
  for (const block of content) {
    if (block.type !== 'web_search_tool_result') continue;
    // content is the result array on success, or an error object on failure.
    if (!Array.isArray(block.content)) continue;
    for (const result of block.content) {
      if (result.type !== 'web_search_result') continue;
      if (seen.has(result.url)) continue;
      let host: string;
      try {
        host = new URL(result.url).hostname;
      } catch {
        continue; // malformed URL — skip
      }
      seen.add(result.url);
      out.push({ url: result.url, sourceName, sourceHost: host });
    }
  }
  return out;
}

/** Frame the ingredient query as a recipe-search instruction. Steers Claude
 * toward individual recipe pages (not roundups) and applies the project's
 * protein convention so the pool skews to chicken/seafood/plant proteins. */
export function buildSearchPrompt(query: DiscoveryQuery): string {
  const ingredients = query.ingredients.filter(Boolean);
  const dish = query.dishType ? ` ${query.dishType}-dish` : '';
  const proteinHint =
    query.proteins && query.proteins.length > 0
      ? ` Prioritize recipes built around: ${query.proteins.join(', ')}.`
      : '';
  return (
    `Find individual recipe pages (not roundups, listicles, or category pages) ` +
    `for a healthy${dish} recipe featuring: ${ingredients.join(', ')}.` +
    proteinHint +
    ` Favor chicken, seafood, tofu, and other plant proteins; do NOT return ` +
    `beef or pork recipes. Return a variety of direct recipe URLs from ` +
    `reputable cooking sites.`
  );
}

let client: Anthropic | undefined;
function getClient(): Anthropic {
  if (!client) {
    client = new Anthropic({ apiKey: requireEnv('ANTHROPIC_API_KEY') });
  }
  return client;
}

/**
 * Discover recipe URLs by having Claude run web searches for the query's
 * ingredients, then harvesting the result URLs. Unlike FavoriteSitesSource
 * (sitemap order, ingredient-blind), this is targeted by construction — the
 * search *is* the ingredient list. Reuses ANTHROPIC_API_KEY, so no new secret.
 *
 * Degrades to yielding nothing on any API/search failure, so a chained
 * FavoriteSitesSource still produces results (see mergeSources).
 */
export class WebSearchSource implements RecipeSource {
  readonly name = 'web-search';

  async *discover(query: DiscoveryQuery): AsyncIterable<DiscoveredUrl> {
    const ingredients = query.ingredients.filter(Boolean);
    if (ingredients.length === 0) return;

    let content: ContentBlock[];
    try {
      const res = await getClient().messages.create({
        model: MODEL,
        max_tokens: 1024,
        messages: [{ role: 'user', content: buildSearchPrompt(query) }],
        tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: MAX_SEARCHES }],
      });
      content = res.content;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`  · web-search failed (${msg}); skipping`);
      return;
    }

    const urls = harvestUrls(content, this.name);
    const limit = query.limit ?? urls.length;
    for (const disc of urls.slice(0, limit)) {
      yield disc;
    }
  }
}
