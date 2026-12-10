import { execFileSync } from 'node:child_process';
import { userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';

const __dirname = dirname(fileURLToPath(import.meta.url));

// /tracker/src/config.ts → /tracker/src → /tracker → /
export const REPO_ROOT = resolve(__dirname, '..', '..');
export const TRACKER_ROOT = resolve(__dirname, '..');
export const CACHE_DIR = join(TRACKER_ROOT, '.cache');

// Load .env from repo root (single source of truth for all workspaces).
loadDotenv({ path: join(REPO_ROOT, '.env') });

export const WHISPER_BIN = join(REPO_ROOT, 'vendor', 'whisper.cpp', 'build', 'bin', 'whisper-cli');
export const WHISPER_MODEL = join(REPO_ROOT, 'vendor', 'whisper.cpp', 'models', 'ggml-base.en.bin');

/**
 * Secrets we'll look up in macOS Keychain when not present in the environment.
 * Keys are env-var names; values are Keychain service names (the `-s` arg to
 * `security add-generic-password`). On non-macOS hosts this map is unused.
 */
const KEYCHAIN_SERVICE: Record<string, string> = {
  ANTHROPIC_API_KEY: 'healthy-cooking/anthropic',
  FDC_API_KEY: 'healthy-cooking/fdc',
  GOOGLE_SHEETS_CREDENTIALS_JSON: 'healthy-cooking/google-sheets',
};

const keychainCache: Record<string, string | null> = {};

function readFromKeychain(envName: string): string | undefined {
  if (process.platform !== 'darwin') return undefined;
  const service = KEYCHAIN_SERVICE[envName];
  if (!service) return undefined;
  if (envName in keychainCache) {
    return keychainCache[envName] ?? undefined;
  }
  const user = process.env.USER || userInfo().username;
  try {
    const out = execFileSync(
      'security',
      ['find-generic-password', '-a', user, '-s', service, '-w'],
      { stdio: ['ignore', 'pipe', 'ignore'] },
    )
      .toString()
      .trim();
    keychainCache[envName] = out || null;
    return out || undefined;
  } catch {
    // `security` exits non-zero when the entry doesn't exist; treat as "missing".
    keychainCache[envName] = null;
    return undefined;
  }
}

/**
 * Resolve a secret if present. Tries the environment first (so .env, CI
 * secrets, and shell exports work transparently), then falls back to macOS
 * Keychain. Returns undefined if neither has it — callers that can fall
 * back further (e.g. sheets.ts to gcloud ADC) use this; callers that need
 * the value use requireEnv() instead.
 */
export function tryEnv(name: string): string | undefined {
  const fromEnv = process.env[name];
  if (fromEnv) return fromEnv;
  return readFromKeychain(name);
}

/**
 * Like tryEnv() but throws with a helpful hint if the secret is missing.
 */
export function requireEnv(name: string): string {
  const value = tryEnv(name);
  if (value) return value;

  const service = KEYCHAIN_SERVICE[name];
  const hint = service
    ? [
        `${name} is not set.`,
        `Either:`,
        `  - put ${name}=... in .env, OR`,
        `  - store it in macOS Keychain:`,
        `      security add-generic-password -a "$USER" -s "${service}" -w "<your-secret>"`,
        `    (re-run scripts/setup-secrets.sh for an interactive setup)`,
      ].join('\n')
    : `${name} is not set. Add it to .env.`;
  throw new Error(hint);
}

/**
 * Model for meal parsing and USDA picks. HC_MODEL overrides it, so ParseBench
 * can score another model against the same meals.
 */
export const MODEL = process.env.HC_MODEL || 'claude-haiku-4-5';

/**
 * Request settings for MODEL. Haiku 4.5 runs without thinking. Later models
 * think by default and that thinking counts toward max_tokens, so they get
 * room for it, at medium effort: on ParseBench (December 2026) Haiku 5.5 at
 * low effort picked dry instant tea for brewed tea, and at medium it still
 * trailed Haiku 4.5, so 4.5 stays the default.
 */
export function modelParams(answerTokens: number): {
  model: string;
  max_tokens: number;
  effort?: 'medium';
} {
  if (MODEL === 'claude-haiku-4-5') return { model: MODEL, max_tokens: answerTokens };
  return { model: MODEL, max_tokens: answerTokens + 8192, effort: 'medium' };
}
