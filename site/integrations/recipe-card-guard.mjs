// Build-time guard: every published recipe must have its branded social card
// committed under public/images/recipes/<slug>-card.png. Cards are generated
// locally by `pnpm recipe:cards` (needs ImageMagick) and served statically —
// the Cloudflare build only copies public/, so a missing card means a 404'd
// og:image in production. Fail the build here instead of shipping that.

import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const siteRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const recipesDir = join(siteRoot, '..', 'content', 'recipes');
const cardsDir = join(siteRoot, 'public', 'images', 'recipes');

/** Published recipe slugs (basename, unique across subcollections per CLAUDE.md). */
function publishedRecipeSlugs() {
  const slugs = [];
  for (const sub of readdirSync(recipesDir)) {
    const subPath = join(recipesDir, sub);
    if (!statSync(subPath).isDirectory()) continue;
    for (const file of readdirSync(subPath)) {
      if (!file.endsWith('.md')) continue;
      const fm = readFileSync(join(subPath, file), 'utf8').split(/^---$/m)[1] ?? '';
      if (/^published:\s*true\s*$/m.test(fm)) slugs.push(basename(file, '.md'));
    }
  }
  return slugs;
}

export default function recipeCardGuard() {
  return {
    name: 'recipe-card-guard',
    hooks: {
      'astro:build:start': () => {
        const missing = publishedRecipeSlugs().filter(
          (slug) => !existsSync(join(cardsDir, `${slug}-card.png`)),
        );
        if (missing.length > 0) {
          throw new Error(
            `Missing social cards for published recipe(s): ${missing.join(', ')}.\n` +
              'Run `pnpm recipe:cards` and commit the generated PNGs in ' +
              'site/public/images/recipes/.',
          );
        }
      },
    },
  };
}
