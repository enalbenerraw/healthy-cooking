import { execFileSync } from 'node:child_process';
import { userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';

const __dirname = dirname(fileURLToPath(import.meta.url));
// discovery/src → discovery → repo root
const REPO_ROOT = resolve(__dirname, '..', '..');

// Load .env from repo root so secrets the user set there resolve here too.
// The tracker's config.ts does the same; both workspaces sharing one .env
// is the convention.
loadDotenv({ path: join(REPO_ROOT, '.env') });

// Keychain services we know how to look up. Mirrors tracker/src/config.ts
// for the keys discovery actually uses; intentionally narrower so this file
// doesn't need to track unrelated tracker secrets.
const KEYCHAIN_SERVICE: Record<string, string> = {
  ANTHROPIC_API_KEY: 'healthy-cooking/anthropic',
};

function readFromKeychain(envName: string): string | undefined {
  if (process.platform !== 'darwin') return undefined;
  const service = KEYCHAIN_SERVICE[envName];
  if (!service) return undefined;
  const user = process.env.USER || userInfo().username;
  try {
    const out = execFileSync(
      'security',
      ['find-generic-password', '-a', user, '-s', service, '-w'],
      { stdio: ['ignore', 'pipe', 'ignore'] },
    )
      .toString()
      .trim();
    return out || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Resolve a secret: env first, macOS Keychain second. Throws with a setup
 * hint if neither path returns a value.
 */
export function requireEnv(name: string): string {
  const fromEnv = process.env[name];
  if (fromEnv) return fromEnv;
  const fromKeychain = readFromKeychain(name);
  if (fromKeychain) return fromKeychain;

  const service = KEYCHAIN_SERVICE[name];
  const hint = service
    ? [
        `${name} is not set.`,
        `Either:`,
        `  - put ${name}=... in .env, OR`,
        `  - run scripts/setup-secrets.sh to store it in macOS Keychain`,
        `    (service: ${service}).`,
      ].join('\n')
    : `${name} is not set. Add it to .env.`;
  throw new Error(hint);
}
