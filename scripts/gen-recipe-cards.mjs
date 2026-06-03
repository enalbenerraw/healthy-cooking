#!/usr/bin/env node
// Generate a branded 1200x630 social-share card for each *published* recipe,
// matching the site-wide card in site/public/images/social-card.png. Cards are
// committed and served statically (the Cloudflare build only copies
// public/images) — so re-run this locally whenever you publish a recipe or
// change its title:
//
//   pnpm recipe:cards
//
// Requires ImageMagick (`magick`) on PATH. Cards are keyed by the recipe's
// basename slug, which CLAUDE.md guarantees is unique across subcollections.

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const recipesDir = join(root, 'content', 'recipes');
const outDir = join(root, 'site', 'public', 'images', 'recipes');

const TITLE_FONT = '/System/Library/Fonts/Supplemental/Georgia Bold.ttf';
const BODY_FONT = '/System/Library/Fonts/Supplemental/Georgia.ttf';

/** Walk content/recipes/<subtype>/<slug>.md and return published entries. */
function publishedRecipes() {
  const out = [];
  for (const sub of readdirSync(recipesDir)) {
    const subPath = join(recipesDir, sub);
    if (!statSync(subPath).isDirectory()) continue;
    for (const file of readdirSync(subPath)) {
      if (!file.endsWith('.md')) continue;
      const raw = readFileSync(join(subPath, file), 'utf8');
      const fm = raw.split(/^---$/m)[1] ?? '';
      if (!/^published:\s*true\s*$/m.test(fm)) continue;
      const titleMatch = fm.match(/^title:\s*(.+?)\s*$/m);
      if (!titleMatch) continue;
      const title = titleMatch[1].replace(/^["']|["']$/g, '');
      out.push({ slug: basename(file, '.md'), title });
    }
  }
  return out;
}

function renderCard({ slug, title }) {
  const out = join(outDir, `${slug}-card.png`);
  execFileSync('magick', [
    '-size', '1200x630', 'gradient:#3d6b4f-#1f3a2b',
    // Title — auto-fits the wrapped text into the box, shrinking as needed.
    '(', '-background', 'none', '-fill', '#e9f3ec', '-font', TITLE_FONT,
    '-size', '980x300', '-gravity', 'center', `caption:${title}`, ')',
    '-gravity', 'center', '-geometry', '+0-10', '-composite',
    '-font', BODY_FONT, '-fill', '#a9c7b3', '-pointsize', '26',
    '-gravity', 'North', '-annotate', '+0+72', 'THE DIGITAL WELL  ·  RECIPE',
    '-font', BODY_FONT, '-fill', '#7fa890', '-pointsize', '26',
    '-gravity', 'South', '-annotate', '+0+44', 'thedigitalwell.com',
    '-depth', '8', '-strip', out,
  ]);
  return out;
}

mkdirSync(outDir, { recursive: true });
const recipes = publishedRecipes();
if (recipes.length === 0) {
  console.log('No published recipes found — nothing to generate.');
} else {
  for (const r of recipes) {
    renderCard(r);
    console.log(`✓ ${r.slug}-card.png — ${r.title}`);
  }
  console.log(`\nGenerated ${recipes.length} recipe card(s) into site/public/images/recipes/`);
}
