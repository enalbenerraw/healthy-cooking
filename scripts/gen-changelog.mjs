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

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outPath = join(root, 'site', 'src', 'data', 'changelog.json');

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

// %h short hash, %ad author date (short = YYYY-MM-DD), %s subject. Unit separator
// (\x1f) between fields, record separator (\x1e) between commits — safe against
// any punctuation in a subject line.
const raw = execFileSync(
  'git',
  ['log', '--no-merges', '--date=short', '--pretty=format:%h\x1f%ad\x1f%s\x1e'],
  { cwd: root, encoding: 'utf8' },
);

const byDate = new Map();
for (const record of raw.split('\x1e')) {
  const line = record.trim();
  if (!line) continue;
  const [hash, date, subject] = line.split('\x1f');
  if (!hash || !date || !subject) continue;
  if (!byDate.has(date)) byDate.set(date, []);
  byDate.get(date).push({ hash, subject });
}

// Map preserves git's newest-first order, so dates are already descending and
// commits within a date stay newest-first.
const days = [...byDate.entries()].map(([date, entries]) => ({ date, entries }));

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify({ repoUrl: repoUrl(), days }, null, 2) + '\n');

const commitCount = days.reduce((n, d) => n + d.entries.length, 0);
console.log(`✓ changelog.json — ${commitCount} commit(s) across ${days.length} day(s)`);
