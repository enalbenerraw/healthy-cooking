import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
      const res = await fetch(robotsUrl, {
        headers: { 'user-agent': USER_AGENT },
      });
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
    const res = await fetch(url, { headers: { 'user-agent': USER_AGENT } });
    const body = await res.text();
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
