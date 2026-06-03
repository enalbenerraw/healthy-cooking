# Healthy Cooking

A personal repo for healthy-cooking articles, research, and recipes, plus a CLI
tool that turns voice-dictated meals into nutrition-enriched rows in a Google
Sheet, sourced from USDA FoodData Central.

**Status:** Phases 1–3 shipped. Site builds with Astro; the tracker turns
voice-dictated meals into nutrition-enriched rows in Google Sheets. See
[PROJECT.md](./PROJECT.md) for the full plan, architecture, decisions log,
and phased build sequence.

## Quickstart

```sh
pnpm install         # install workspace deps

pnpm dev             # run the Astro site locally (HMR)
pnpm build           # static build into site/dist/

pnpm log             # voice → parse → FDC → confirm → live sheet
pnpm log --dry-run --text "two eggs and toast for breakfast"

pnpm discover "chicken, lemon, kale"   # recipe ideas from favorite sites
```

First time logging a meal? Follow:

- [docs/voice-logging.md](./docs/voice-logging.md) — full how-to for the
  voice flow, the `--test` / `--dry-run` / `--text` / `--recipe`
  variants, and troubleshooting.
- [docs/google-sheets-setup.md](./docs/google-sheets-setup.md) — one-time
  Google Sheets auth (pick service-account impersonation or a JSON key).

Looking for recipe ideas? See
[docs/discovery.md](./docs/discovery.md) — crawl your favorite cooking
sites, rank ideas by ingredients and protein preferences, and save the
good ones into the recipe library.

## Repository conventions

See [CLAUDE.md](./CLAUDE.md) for content rules, citation requirements, and
durable conventions that apply to all work in this repo.

## License

TBD. Code license and content license will be set when the site is first
published (Phase 4).
