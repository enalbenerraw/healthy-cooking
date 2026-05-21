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

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set. Copy .env.example to .env and fill it in.`);
  }
  return value;
}
