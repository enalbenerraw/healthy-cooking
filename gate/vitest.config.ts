import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings: {
          PUBLIC_PARSE_TOKEN: 'test-public-token',
          CHALLENGE_SECRET: 'test-challenge-secret',
          UPSTREAM_URL: 'https://upstream.test',
        },
      },
    }),
  ],
});
