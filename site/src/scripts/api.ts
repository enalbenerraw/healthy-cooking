// Browser client for the healthy-cooking API (endpoint/, deployed on Cloud
// Run). Used by the /app pages. Deliberately dependency-free from the Node
// workspaces (tracker/discovery/planner) — the /app pages are a pure HTTP
// client of a JSON contract, not an in-process consumer of those cores, so
// the types below are local mirrors of the response shapes, not imports.
// That keeps this bundle free of anything Node-only.
//
// The API base URL and bearer token are supplied by the user (there's no
// build-time env var for them) and stored in localStorage — see docs/app.md.
// A page with no settings saved should show a "set up your connection" gate
// instead of the tool; see loadSettings().

const STORAGE_KEY = 'hc:settings';

export interface Settings {
  baseUrl: string;
  token: string;
}

export function loadSettings(): Settings | null {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<Settings>;
    if (!parsed.baseUrl || !parsed.token) return null;
    return { baseUrl: parsed.baseUrl, token: parsed.token };
  } catch {
    return null;
  }
}

export function saveSettings(settings: Settings): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
}

export function clearSettings(): void {
  localStorage.removeItem(STORAGE_KEY);
}

export class ApiError extends Error {}

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

/** GET /health — unauthenticated, so it works before settings are complete
 * (pass the candidate baseUrl directly rather than reading from storage). */
export async function checkConnection(baseUrl: string): Promise<boolean> {
  try {
    const res = await fetch(`${stripTrailingSlash(baseUrl)}/health`);
    if (!res.ok) return false;
    const body = (await res.json()) as { ok?: boolean };
    return body.ok === true;
  } catch {
    return false;
  }
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const settings = loadSettings();
  if (!settings) {
    throw new ApiError('Set up your API connection first.');
  }
  const res = await fetch(`${stripTrailingSlash(settings.baseUrl)}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${settings.token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
    },
  });

  let body: unknown;
  try {
    body = await res.json();
  } catch {
    body = undefined;
  }

  if (!res.ok) {
    const message = (body as { error?: string } | undefined)?.error ?? `HTTP ${res.status}`;
    throw new ApiError(message);
  }
  return body as T;
}

// ---- /prepare, /commit — meal logging -------------------------------------

export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';

export interface ApiMealRow {
  timestamp: string;
  meal_type: MealType;
  item: string;
  qty: number;
  unit: string;
  grams: number;
  kcal: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  fiber_g: number | null;
  fdc_id: number | null;
  fdc_description: string | null;
  raw_transcript: string;
}

export interface PrepareResponse {
  rows: ApiMealRow[];
  misses: string[];
  summary: string;
}

export function prepareLog(transcript: string): Promise<PrepareResponse> {
  return apiFetch('/prepare', { method: 'POST', body: JSON.stringify({ transcript }) });
}

export interface CommitResponse {
  ok: true;
  rowsAppended: number;
  sheet: string;
  tab: string;
  target: 'LIVE' | 'TEST';
}

export function commitLog(rows: ApiMealRow[], test: boolean): Promise<CommitResponse> {
  return apiFetch('/commit', { method: 'POST', body: JSON.stringify({ rows, test }) });
}

// ---- /today, /digest — reporting -------------------------------------------

export interface TodayResponse {
  rows: ApiMealRow[];
  text: string;
}

export function fetchToday(test: boolean): Promise<TodayResponse> {
  return apiFetch(`/today${test ? '?test=true' : ''}`);
}

export interface DigestResponse {
  digest: { weekStamp: string; daysLogged: number };
  markdown: string;
}

export function fetchDigest(week: string | undefined, test: boolean): Promise<DigestResponse> {
  const params = new URLSearchParams();
  if (week) params.set('week', week);
  if (test) params.set('test', 'true');
  const qs = params.toString();
  return apiFetch(`/digest${qs ? `?${qs}` : ''}`);
}

// ---- /discover — recipe discovery ------------------------------------------

export type DishType = 'main' | 'side';

export interface DiscoverInput {
  ingredients: string[];
  site?: string;
  web?: boolean;
  limit?: number;
  dishType?: DishType;
  proteins?: string[];
  minScore?: number;
}

export interface ApiRecipeCandidate {
  url: string;
  sourceHost: string;
  title: string;
  author: string | null;
  ingredients: string[];
  description: string | null;
}

export type DishTypeMatch = 'matches' | 'mismatch' | 'unknown';

export interface RankedCandidate {
  candidate: ApiRecipeCandidate;
  score: number;
  coverage: number;
  matchedIngredients: string[];
  proteinsDetected: string[];
  dishTypeMatch: DishTypeMatch;
}

export interface DroppedCandidate {
  candidate: ApiRecipeCandidate;
  reasons: string[];
}

export interface DiscoverResponse {
  kept: RankedCandidate[];
  dropped: DroppedCandidate[];
  urlsVisited: number;
  extracted: number;
  usedWeb: boolean;
}

export function discover(input: DiscoverInput): Promise<DiscoverResponse> {
  return apiFetch('/discover', { method: 'POST', body: JSON.stringify(input) });
}
