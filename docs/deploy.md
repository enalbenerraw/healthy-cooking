# Deploy (Phase 4)

The site is live at **https://thedigitalwell.com** via **Cloudflare
Workers Static Assets**. Cloudflare pulls from the GitHub repo on every
push to `main`; nothing to do from this machine after the one-time
setup.

## How it's wired

- `site/astro.config.mjs` uses the `@astrojs/cloudflare` adapter
- `site/wrangler.jsonc` is the Workers config (compatibility date,
  assets binding pointing at `dist/`)
- `site/public/.assetsignore` keeps the `_worker.js` shim out of the
  served asset tree
- `pnpm-workspace.yaml` allowlists `workerd` so its native runtime
  installs (otherwise pnpm 11 blocks the postinstall)

The build still produces a static site under `site/dist/`; the worker
just serves it from the edge. SSR is already proven out: the `/discover`
route is `prerender = false` (an on-demand Worker route), but it gates its
Node-only discovery pipeline behind `import.meta.env.DEV`, so in production it
serves only a short "runs locally" note and its heavy deps are
dead-code-eliminated from the bundle (see `docs/discovery.md`). Adding more
SSR is the same pattern: flip `prerender` and keep machine-bound work behind a
DEV guard or a Node backend.

## Cloudflare build settings

Workers & Pages → `healthy-cooking` → Settings → Build. Reconnecting the Git
repository resets these to defaults that fail at the deploy step ("detection
logic has been run in the root of a workspace"), so re-enter them after any
reconnect:

| Setting | Value |
|---|---|
| Git repository | `enalbenerraw/healthy-cooking`, branch `main` |
| Root directory | `/site` |
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy` |
| Build token | `healthy-cooking build token` |

## One-time setup (already done — for reference)

1. Cloudflare dashboard → **Workers & Pages** → **Create** → **Import
   a repository** → pick `enalbenerraw/healthy-cooking`.
2. Cloudflare opens a PR titled "Add Cloudflare Workers configuration"
   that drops in the adapter, wrangler.jsonc, and friends. Accept it.
3. **Watch the lockfile.** Cloudflare's auto-PR also writes a
   `site/package-lock.json` even though this repo uses pnpm. Delete it
   and run `pnpm install` at the root to regenerate `pnpm-lock.yaml`
   with the new deps — otherwise the first CI build fails with
   `ERR_PNPM_OUTDATED_LOCKFILE`.
4. **Allow workerd postinstall.** Add `workerd: true` under
   `allowBuilds:` in `pnpm-workspace.yaml`. Without this, `wrangler`'s
   native runtime won't unpack.
5. Custom domain: Pages project → **Custom domains** → add
   `thedigitalwell.com`. With DNS on Cloudflare the apex CNAME is
   flattened automatically and the cert provisions in a minute.

## www → apex redirect

Cloudflare doesn't auto-redirect `www`; it has to be wired explicitly.

1. DNS → add a `CNAME` record `www → thedigitalwell.com`, proxied
   (orange cloud).
2. Rules → **Redirect Rules** → **Create rule**:
   - **Name:** `Redirect www to apex`
   - **When incoming requests match — Custom filter expression:**
     `(http.host eq "www.thedigitalwell.com")`
   - **Then — Type:** Dynamic
   - **Expression:**
     `concat("https://thedigitalwell.com", http.request.uri.path)`
   - **Status code:** 301
   - **Preserve query string:** on
3. Save & Deploy. Test:
   `curl -sI https://www.thedigitalwell.com/` should return
   `HTTP/2 301` with `location: https://thedigitalwell.com/`.

## AI bot policy

`site/public/robots.txt` is the source of truth — explicit `Allow`
groups for Anthropic / OpenAI / Google-Extended, explicit `Disallow`
for CCBot, Bytespider, Amazonbot, Applebot-Extended, and
meta-externalagent. Googlebot and other search crawlers are covered by
the default `User-agent: *` group.

Cloudflare has a **"Block AI bots"** toggle (Security → Bots, or AI
Audit → Bot blocking) that, when on, prepends its own managed
disallow list to the served robots.txt — this would override the
allowances above. To ship our file verbatim:

- Cloudflare dashboard → site → **Security** → **Bots** → turn off
  **Block AI bots** (and turn off "AI Labyrinth" if enabled).
- Verify: `curl -s https://thedigitalwell.com/robots.txt` should
  return exactly what's in `site/public/robots.txt`, no managed
  prepend.

If the managed block is left on, our explicit `Allow:` lines still
serve as a documentation/intent record, but Cloudflare's `Disallow: /`
for those user-agents will win at the edge.

## Day-to-day

- `git push origin main` → Cloudflare builds and deploys
- Branch pushes get preview URLs at `<branch>.<project>.workers.dev`
- `published: false` content never builds to HTML, so drafts can't ship
  even on a green deploy

## Changelog freshness (pre-push hook)

The `/changelog` page renders a **committed** `site/src/data/changelog.json`,
not git history at deploy time (the Cloudflare checkout lacks full history). So
the artifact has to be regenerated (`pnpm changelog`) and committed before a
push, or the live page silently lags.

A `pre-push` hook enforces this: it regenerates the artifact and **aborts the
push if that changed it**, printing the commit-and-retry steps. It's loop-safe
because the generator skips changelog-only commits, so a "Regenerate changelog"
commit never looks stale.

**One-time setup per clone** (the hook lives in the repo but git won't use it
until you point at it):

```sh
git config core.hooksPath scripts/hooks
```

- `pnpm changelog:check` runs the same check without writing (handy in CI).
- `git push --no-verify` bypasses the hook for a one-off push.

## Recipe provenance (pre-push hook)

The same hook also gates `content/recipes/{adapted,found}/*.md`: a
discovery-derived recipe is meant to carry the owner's own write-up, not a
near-copy of its source. For each such file that **changed in the push**
and is currently `published: true`, it re-fetches the source live and asks
Claude Haiku whether the wording is too close — not a full-library sweep
on every push, just what actually changed. See `docs/discovery.md` for the
two-tier check and the manual `pnpm discover:check-provenance` command.

Same setup (`git config core.hooksPath scripts/hooks`) and bypass
(`git push --no-verify`) as the changelog check above.

## What ships

After `pnpm build`, `site/dist/` contains:
- `index.html`, `articles/`, `recipes/`, `research/`
- `robots.txt` — explicit allow/disallow per AI vendor (see above)
- `sitemap-index.xml` / `sitemap-0.xml` — generated by `@astrojs/sitemap`
- `_worker.js/` — the Cloudflare adapter's edge entrypoint

The `site:` value in `astro.config.mjs` is what `@astrojs/sitemap` writes
into every `<loc>`. If the domain ever changes, update that one line.

## Local commands

- `pnpm dev` — Astro dev server (still works; adapter is build-only)
- `pnpm build` — produces `site/dist/` exactly as Cloudflare will
- `pnpm --filter site preview` — runs `wrangler dev` against the build
  output (requires the workerd postinstall to have succeeded)
