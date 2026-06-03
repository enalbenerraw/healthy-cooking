import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

import cloudflare from "@astrojs/cloudflare";

import recipeCardGuard from './integrations/recipe-card-guard.mjs';

export default defineConfig({
  site: 'https://thedigitalwell.com',
  integrations: [sitemap(), recipeCardGuard()],
  adapter: cloudflare()
});