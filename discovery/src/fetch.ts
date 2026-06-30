import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

import { FAVORITE_SITES } from './sites.js';

// robots-parser's bundled .d.ts is malformed (empty ambient declaration
// shadows the default export). The runtime export is CJS — load it via
// createRequire and type it locally.
interface RobotsClient {
  isAllowed(url: string, ua?: string): boolean | undefined;
  isDisallowed(url: string, ua?: string): boolean | undefined;
  getCrawlDelay(ua?: string): number | undefined;
  getSitemaps(): string[];
  getPreferredHost(): string | null;
}
const require = createRequire(import.meta.url);
const robotsParser = require('robots-parser') as (
  url: string,
  body: string,
) => RobotsClient;

const USER_AGENT =
  'HealthyCookingDiscovery/0.1 (+github.com/enalbenerraw/healthy-cooking)';

// A realistic Chrome header set for hosts whose WAF fingerprints headers and
// 403s the honest UA (sites.ts `browserHeaders: true`). No single header
// flips the block — the WAF scores the completeness of the set — so send the
// whole thing. The UA token still falls in robots.txt's `*` group, so robots
// matching is unchanged.
const BROWSER_HEADERS: Record<string, string> = {
  'user-agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  accept:
    'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'accept-language': 'en-US,en;q=0.9',
  'sec-fetch-dest': 'document',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-site': 'none',
};

// Hosts opted into the browser header set (sites.ts `browserHeaders: true`).
const browserHeaderHosts = new Set(
  FAVORITE_SITES.filter((s) => s.browserHeaders).map((s) => s.host),
);

// Match a host against the opt-in set, tolerating a leading `www.` on either
// side (sites.ts lists bare hosts; fetched URLs carry the www subdomain).
function headersFor(host: string): Record<string, string> {
  const bare = host.replace(/^www\./, '');
  return browserHeaderHosts.has(bare) ? BROWSER_HEADERS : { 'user-agent': USER_AGENT };
}

// Decode a fetched body to text, gunzipping first when the raw bytes carry the
// gzip magic number (1f 8b). Some sitemaps are served as `.xml.gz` with no
// `Content-Encoding: gzip`, so undici hands back the compressed bytes intact;
// auto-decompressed responses arrive as plain text and never match the magic.
function decodeBody(buf: Buffer): string {
  if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
    return gunzipSync(buf).toString('utf8');
  }
  return buf.toString('utf8');
}

const MIN_HOST_INTERVAL_MS = 1000;
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CACHE_DIR = path.resolve(__dirname, '../.cache');

interface CachedResponse {
  url: string;
  status: number;
  headers: Record<string, string>;
  body: string;
  fetchedAt: number;
}

export interface FetchResult {
  url: string;
  status: number;
  body: string;
  fromCache: boolean;
}

export class RobotsBlockedError extends Error {
  constructor(public readonly url: string) {
    super(`Blocked by robots.txt: ${url}`);
    this.name = 'RobotsBlockedError';
  }
}

// Per-host serialization: each call waits for the previous one's lock to
// release, then sleeps until at least MIN_HOST_INTERVAL_MS has elapsed
// since the last completed fetch to that host.
const hostLocks = new Map<string, Promise<void>>();
const lastFetchAt = new Map<string, number>();

// robots.txt is fetched once per host and kept in memory. `null` means we
// tried and there's no robots.txt (or it failed to fetch) — treat as allow-all.
const robotsCache = new Map<string, RobotsClient | null>();

async function withHostLock<T>(host: string, fn: () => Promise<T>): Promise<T> {
  const prev = hostLocks.get(host) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((r) => {
    release = r;
  });
  hostLocks.set(host, prev.then(() => next));
  await prev;
  try {
    const last = lastFetchAt.get(host) ?? 0;
    const wait = Math.max(0, last + MIN_HOST_INTERVAL_MS - Date.now());
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    return await fn();
  } finally {
    lastFetchAt.set(host, Date.now());
    release();
  }
}

async function ensureRobots(host: string): Promise<void> {
  if (robotsCache.has(host)) return;
  await withHostLock(host, async () => {
    if (robotsCache.has(host)) return;
    const robotsUrl = `https://${host}/robots.txt`;
    try {
      const res = await fetch(robotsUrl, { headers: headersFor(host) });
      if (res.ok) {
        const body = await res.text();
        robotsCache.set(host, robotsParser(robotsUrl, body));
      } else {
        robotsCache.set(host, null);
      }
    } catch {
      robotsCache.set(host, null);
    }
  });
}

function isAllowed(url: string, host: string): boolean {
  const parsed = robotsCache.get(host);
  if (!parsed) return true;
  // `isAllowed` returns undefined when no rule applies — treat as allowed.
  return parsed.isAllowed(url, USER_AGENT) ?? true;
}

function cachePath(url: string): string {
  const hash = createHash('sha1').update(url).digest('hex');
  return path.join(CACHE_DIR, `${hash}.json`);
}

async function readCache(url: string): Promise<CachedResponse | null> {
  const p = cachePath(url);
  if (!existsSync(p)) return null;
  try {
    const raw = await readFile(p, 'utf8');
    const cached = JSON.parse(raw) as CachedResponse;
    if (Date.now() - cached.fetchedAt > CACHE_TTL_MS) return null;
    return cached;
  } catch {
    return null;
  }
}

async function writeCache(entry: CachedResponse): Promise<void> {
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(cachePath(entry.url), JSON.stringify(entry, null, 2));
}

/**
 * Fetch a URL, honoring robots.txt and a per-host rate limit, with disk
 * cache by URL. Throws RobotsBlockedError if disallowed; other network
 * errors propagate from the underlying fetch().
 */
export async function fetchUrl(url: string): Promise<FetchResult> {
  const cached = await readCache(url);
  if (cached) {
    return { url, status: cached.status, body: cached.body, fromCache: true };
  }

  const host = new URL(url).hostname;
  await ensureRobots(host);
  if (!isAllowed(url, host)) throw new RobotsBlockedError(url);

  return withHostLock(host, async () => {
    const res = await fetch(url, { headers: headersFor(host) });
    const body = decodeBody(Buffer.from(await res.arrayBuffer()));
    const entry: CachedResponse = {
      url,
      status: res.status,
      headers: Object.fromEntries(res.headers),
      body,
      fetchedAt: Date.now(),
    };
    await writeCache(entry);
    return { url, status: res.status, body, fromCache: false };
  });
}

/** Sitemap URLs declared in a host's robots.txt — used by FavoriteSitesSource
 * to discover sitemap-index URLs without guessing /sitemap.xml. */
export async function getSitemapUrls(host: string): Promise<string[]> {
  await ensureRobots(host);
  return robotsCache.get(host)?.getSitemaps() ?? [];
}
