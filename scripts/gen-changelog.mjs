// Generate the site changelog from git history.
//
// Writes site/src/data/changelog.json — commits grouped by date, newest first —
// which /changelog renders. Committed like the recipe cards (a generated artifact
// served statically) rather than built from git at deploy time, because the
// Cloudflare build and the CI checkout don't guarantee full git history. So the
// flow mirrors `pnpm recipe:cards`: run `pnpm changelog` after committing, then
// commit the refreshed JSON.
//
// Merge commits and the Co-Authored-By trailer are dropped; only the subject
// line shows. Each entry links to its commit on GitHub.
//
// Commits that touch ONLY the changelog artifact itself are skipped: they're
// the "Regenerate changelog" commits, which are noise in a user-facing log AND
// can never list themselves (a regen commit's own hash isn't in the file it
// writes). Skipping them is what lets the pre-push hook be a simple
// "regenerate and abort if it changed" without looping forever.

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outPath = join(root, 'site', 'src', 'data', 'changelog.json');
const CHANGELOG_REL = 'site/src/data/changelog.json';
const checkOnly = process.argv.includes('--check');

/** Best-effort GitHub web base for commit links, derived from origin. */
function repoUrl() {
  try {
    const remote = execFileSync('git', ['remote', 'get-url', 'origin'], {
      cwd: root,
      encoding: 'utf8',
    }).trim();
    // git@github.com:owner/repo.git  or  https://github.com/owner/repo.git
    const m = remote.match(/github\.com[:/]([^/]+)\/(.+?)(?:\.git)?$/);
    return m ? `https://github.com/${m[1]}/${m[2]}` : '';
  } catch {
    return '';
  }
}

// %h short hash, %ad author date (short = YYYY-MM-DD), %s subject. A record
// separator (\x1e) starts each commit and a unit separator (\x1f) splits the
// fields — both safe against any punctuation in a subject. `--name-only`
// appends each commit's changed paths after its header line, so we can drop
// commits that touched only the changelog artifact.
const raw = execFileSync(
  'git',
  [
    'log',
    '--no-merges',
    '--date=short',
    '--name-only',
    '--pretty=format:\x1e%h\x1f%ad\x1f%s',
  ],
  { cwd: root, encoding: 'utf8' },
);

const byDate = new Map();
for (const chunk of raw.split('\x1e')) {
  if (!chunk.trim()) continue;
  const nl = chunk.indexOf('\n');
  const header = nl === -1 ? chunk : chunk.slice(0, nl);
  const [hash, date, subject] = header.split('\x1f');
  if (!hash || !date || !subject) continue;
  const files = (nl === -1 ? '' : chunk.slice(nl + 1))
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  // Skip changelog-only commits (see header note). A commit with no file list
  // (e.g. an empty commit) is kept — there's nothing to identify it as noise.
  if (files.length > 0 && files.every((f) => f === CHANGELOG_REL)) continue;
  if (!byDate.has(date)) byDate.set(date, []);
  byDate.get(date).push({ hash, subject });
}

// Map preserves git's newest-first order, so dates are already descending and
// commits within a date stay newest-first.
const days = [...byDate.entries()].map(([date, entries]) => ({ date, entries }));
const output = JSON.stringify({ repoUrl: repoUrl(), days }, null, 2) + '\n';
const commitCount = days.reduce((n, d) => n + d.entries.length, 0);

if (checkOnly) {
  let current = '';
  try {
    current = readFileSync(outPath, 'utf8');
  } catch {
    current = '';
  }
  if (current !== output) {
    console.error('✗ changelog.json is out of date — run `pnpm changelog`.');
    process.exit(1);
  }
  console.log('✓ changelog.json is up to date.');
} else {
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, output);
  console.log(`✓ changelog.json — ${commitCount} commit(s) across ${days.length} day(s)`);
}
