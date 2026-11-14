import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

import cloudflare from "@astrojs/cloudflare";

import recipeCardGuard from './integrations/recipe-card-guard.mjs';

export default defineConfig({
  site: 'https://thedigitalwell.com',
  integrations: [sitemap(), recipeCardGuard()],
  // 'compile' optimizes any images at build time instead of adapter 14's
  // default of on-demand Cloudflare Images, which would need an IMAGES binding.
  adapter: cloudflare({ imageService: 'compile' })
});