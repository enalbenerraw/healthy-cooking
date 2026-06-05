import type { DiscoveredUrl, DiscoveryQuery, RecipeSource } from '@healthy-cooking/shared';

/**
 * Compose several sources into one that yields their URLs in order, deduped
 * by URL across all of them (the first source to surface a URL wins).
 *
 * Lets a caller prefer a targeted source (web search) and fall back to a broad
 * one (favorite-site crawl) through a single iteration, without either call
 * site learning about multiple sources. The result is itself a RecipeSource,
 * so it drops into the existing `for await (source.discover(query))` loops.
 */
export function mergeSources(name: string, sources: RecipeSource[]): RecipeSource {
  return {
    name,
    async *discover(query: DiscoveryQuery): AsyncIterable<DiscoveredUrl> {
      const seen = new Set<string>();
      for (const source of sources) {
        for await (const disc of source.discover(query)) {
          if (seen.has(disc.url)) continue;
          seen.add(disc.url);
          yield disc;
        }
      }
    },
  };
}
