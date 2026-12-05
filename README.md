# Healthy Cooking

A personal healthy-cooking system in one repo: articles, recipes, and weekly
menus published at [thedigitalwell.com](https://thedigitalwell.com), plus the
tools behind them. Those tools log meals by voice into a Google Sheet with USDA
FoodData Central nutrition, discover recipes from trusted cooking sites, and
plan menus against daily nutrition targets.

**Status:** Phases 0 to 4 are complete and the site is live. A SwiftUI
iPhone app (`ios/`) is in TestFlight; next is an on-device version for the
App Store that needs no server account. [PROJECT.md](./PROJECT.md) has the full plan,
architecture, and decisions log; [CLAUDE.md](./CLAUDE.md) has the current
state in detail.

## What's in the repo

| Workspace | What it does |
|---|---|
| `content/` | Markdown source of truth: articles, recipes (`original`, `adapted`, `found`), menus, research. `published: true` is the only gate to the public site. |
| `site/` | Astro 7 site deployed on Cloudflare Workers, including the `/app` browser client for logging and discovery. |
| `tracker/` | Voice and text meal logging into Google Sheets, plus `--today`, backups, and the Sheet dashboard. |
| `discovery/` | Recipe discovery across eleven trusted sites, ingredient normalization, Paprika import, and the provenance check. |
| `planner/` | Menu planning against daily targets, and the weekly digest. |
| `endpoint/` | The API on Google Cloud Run behind the iPhone voice shortcut and the `/app` pages. |
| `agent/` | A local MCP server with nine tools over the same cores. |
| `packages/shared/` | Shared TypeScript types. |

## Quickstart

Requires Node 22.23.4 or later and pnpm 11.

```sh
pnpm install

pnpm dev                     # Astro site locally
pnpm build                   # production build into site/dist/
pnpm check                   # TypeScript + Astro type check

pnpm log                     # voice → parse → FDC → confirm → live Sheet
pnpm log --dry-run --text "two eggs and toast for breakfast"
pnpm log --today             # today's totals, read-only
pnpm log:recipe <slug>       # log a library recipe by name

pnpm discover "chicken, lemon, kale"    # recipe ideas from favorite sites
pnpm menu --text "salmon, lentils, kale" --days 5   # draft a menu
pnpm --filter planner digest            # this week's log vs targets
```

The `tracker`, `discovery`, `planner`, `endpoint`, and `agent` workspaces each have a test suite (`pnpm --filter <workspace> test`).

## Guides

| Guide | Covers |
|---|---|
| [docs/voice-logging.md](./docs/voice-logging.md) | Logging meals by voice, and the `--test`, `--dry-run`, and `--text` variants |
| [docs/recipe-logging.md](./docs/recipe-logging.md) | Logging your go-to meals by name |
| [docs/google-sheets-setup.md](./docs/google-sheets-setup.md) | One-time Google Sheets auth |
| [docs/backup-schedule.md](./docs/backup-schedule.md) | The weekly Sheet backup (Sundays 23:00) |
| [docs/discovery.md](./docs/discovery.md) | Recipe discovery, Paprika import, and the provenance check |
| [docs/found-recipes.md](./docs/found-recipes.md) | Crediting and linking recipes without reproducing them |
| [docs/menus.md](./docs/menus.md) | Menus and the planner |
| [docs/household-profile.md](./docs/household-profile.md) | Dietary constraints and the 5-day prep framework (read before menu planning) |
| [docs/app.md](./docs/app.md) | The `/app` browser client |
| [docs/voice-endpoint.md](./docs/voice-endpoint.md) | The Cloud Run API and the iOS Shortcut |
| [docs/agent.md](./docs/agent.md) | The MCP server and its tools |
| [docs/deploy.md](./docs/deploy.md) | How the site deploys |

## Deploy

- **Site:** pushing to `main` deploys thedigitalwell.com through Cloudflare.
  A `pre-push` hook regenerates the public changelog and checks provenance on
  changed adapted and found recipes.
- **API:** redeploy from the repo root with
  `gcloud run deploy voice-log --source . --region us-central1 --quiet`. Use
  only `--source` for code updates; adding `--set-env-vars` replaces the
  service's environment variables. See [docs/voice-endpoint.md](./docs/voice-endpoint.md).

## Conventions

[CLAUDE.md](./CLAUDE.md) holds the content rules, citation requirements, and
durable conventions for all work in this repo.

## License

Code: [MIT](./LICENSE). Articles, original recipes, menus, and photos:
[CC BY-NC 4.0](./content/LICENSE.md). Found and adapted recipes belong to
their original authors; each one credits and links its source.
