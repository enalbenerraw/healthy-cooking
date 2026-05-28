import type {
  DiscoveredUrl,
  DiscoveryQuery,
  RecipeSource,
  SiteEntry,
} from '@healthy-cooking/shared';
import { parseHTML } from 'linkedom';
import { fetchUrl, getSitemapUrls } from '../fetch.js';

const SITEMAP_MAX_DEPTH = 3;
// Sitemap <loc> contents are URL-encoded, so a regex is robust here and
// avoids pulling in an XML parser. Captures the URL between <loc> tags.
const LOC_RE = /<loc>\s*([^<\s][^<]*?)\s*<\/loc>/g;

type SitemapSite = SiteEntry & { strategy: Extract<SiteEntry['strategy'], { kind: 'sitemap' }> };
type CategoryIndexSite = SiteEntry & {
  strategy: Extract<SiteEntry['strategy'], { kind: 'category-index' }>;
};

/** Extract same-host anchor URLs from a category-index page, deduped and
 * with query/fragment stripped. Pure helper, exported for testing.
 *
 * Trusts the per-site `urlPathPattern` to drop non-recipe pages — this
 * function does not try to distinguish recipe links from nav/social links.
 * Same-host comparison normalizes the leading `www.`. */
export function extractCandidateLinks(
  html: string,
  baseUrl: string,
  sameHost: string,
): string[] {
  const { document } = parseHTML(html);
  const anchors = document.querySelectorAll('a[href]');
  const wantHost = sameHost.replace(/^www\./, '');
  const seen = new Set<string>();
  const out: string[] = [];
  for (const a of Array.from(anchors)) {
    const href = a.getAttribute('href');
    if (!href) continue;
    let resolved: URL;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      continue;
    }
    if (resolved.hostname.replace(/^www\./, '') !== wantHost) continue;
    resolved.search = '';
    resolved.hash = '';
    const normalized = resolved.toString();
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}

/** Pure predicate: does this URL pass the site's pathname pattern?
 * Unset pattern → always pass. Unparseable URL → fail (defensive).
 * Exported for testing. */
export function passesUrlFilter(url: string, pattern: RegExp | undefined): boolean {
  if (!pattern) return true;
  try {
    return pattern.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

/** v1 source: enumerate URLs from each favorite site's sitemap. RSS and
 * category-index strategies are stubbed — they warn and skip until that
 * walker lands. URL pre-filter (urlPathPattern) is applied universally
 * across strategies so the category-index walker gets it for free. */
export class FavoriteSitesSource implements RecipeSource {
  readonly name = 'favorites';

  constructor(private readonly sites: SiteEntry[]) {}

  async *discover(query: DiscoveryQuery): AsyncIterable<DiscoveredUrl> {
    const filtered = query.siteHost
      ? this.sites.filter((s) => s.host === query.siteHost)
      : this.sites;
    if (query.siteHost && filtered.length === 0) {
      console.warn(`[favorites] no site matches --site=${query.siteHost}`);
      return;
    }
    const limit = query.limit ?? Infinity;

    for (const site of filtered) {
      let count = 0;
      for await (const url of this.discoverSite(site)) {
        if (count >= limit) break;
        yield { url, sourceName: this.name, sourceHost: site.host };
        count++;
      }
    }
  }

  private async *discoverSite(site: SiteEntry): AsyncGenerator<string> {
    const inner = this.discoverSiteRaw(site);
    for await (const url of inner) {
      if (passesUrlFilter(url, site.urlPathPattern)) yield url;
    }
  }

  private async *discoverSiteRaw(site: SiteEntry): AsyncGenerator<string> {
    if (site.strategy.kind === 'sitemap') {
      yield* this.discoverViaSitemap(site as SitemapSite);
      return;
    }
    if (site.strategy.kind === 'category-index') {
      yield* this.discoverViaCategoryIndex(site as CategoryIndexSite);
      return;
    }
    // RSS: no favorite site uses this yet. Implement when one needs it
    // rather than write speculative code.
    console.warn(
      `[favorites] strategy "${site.strategy.kind}" not yet implemented for ${site.host}; skipping.`,
    );
  }

  private async *discoverViaCategoryIndex(
    site: CategoryIndexSite,
  ): AsyncGenerator<string> {
    const seen = new Set<string>();
    for (const indexUrl of site.strategy.indexUrls) {
      let body: string;
      try {
        const res = await fetchUrl(indexUrl);
        if (res.status !== 200) {
          console.warn(
            `[favorites] category-index ${indexUrl} returned ${res.status}; skipping.`,
          );
          continue;
        }
        body = res.body;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.warn(`[favorites] failed to fetch category-index ${indexUrl}: ${message}`);
        continue;
      }
      for (const url of extractCandidateLinks(body, indexUrl, site.host)) {
        if (!seen.has(url)) {
          seen.add(url);
          yield url;
        }
      }
    }
  }

  private async *discoverViaSitemap(site: SitemapSite): AsyncGenerator<string> {
    const seeds: string[] = [];
    if (site.strategy.sitemapUrl) {
      seeds.push(site.strategy.sitemapUrl);
    } else {
      const fromRobots = await getSitemapUrls(site.host);
      if (fromRobots.length > 0) {
        seeds.push(...fromRobots);
      } else {
        seeds.push(`${site.baseUrl}/sitemap.xml`);
      }
    }
    yield* walkSitemaps(seeds, 0);
  }
}

async function* walkSitemaps(seeds: string[], depth: number): AsyncGenerator<string> {
  if (depth > SITEMAP_MAX_DEPTH) return;
  for (const seedUrl of seeds) {
    let body: string;
    try {
      const res = await fetchUrl(seedUrl);
      if (res.status !== 200) {
        console.warn(`[favorites] sitemap ${seedUrl} returned ${res.status}; skipping.`);
        continue;
      }
      body = res.body;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`[favorites] failed to fetch sitemap ${seedUrl}: ${message}`);
      continue;
    }
    const locs = Array.from(body.matchAll(LOC_RE), (m) => m[1]).filter(
      (url): url is string => typeof url === 'string',
    );
    const isIndex = /<sitemapindex[\s>]/i.test(body);
    if (isIndex) {
      yield* walkSitemaps(locs, depth + 1);
    } else {
      for (const loc of locs) yield loc;
    }
  }
}
