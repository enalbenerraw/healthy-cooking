# Container for the healthy-cooking API (endpoint/ workspace: voice-log,
# /today, /digest, /discover), built from the repo root so it can pull in its
# workspace deps (tracker, discovery, planner, packages/shared).
# Deploy with: gcloud run deploy voice-log --source . --region <region> ...
# See docs/voice-endpoint.md for the full runbook.

# Node 22+ is required: pnpm 11.x imports node:sqlite, a Node 22.13+ builtin.
FROM node:22-slim

# corepack ships with the Node image; the pinned pnpm version comes from the
# root package.json "packageManager" field.
RUN corepack enable
WORKDIR /app

# 1. Copy every workspace manifest first (cheap, well-cached). All of them are
#    needed so --frozen-lockfile can validate the lockfile against the full
#    workspace, even though we only install the endpoint's dependency closure.
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY site/package.json site/
COPY tracker/package.json tracker/
COPY discovery/package.json discovery/
COPY planner/package.json planner/
COPY endpoint/package.json endpoint/
COPY packages/shared/package.json packages/shared/

# 2. Install only the endpoint and what it depends on (tracker, discovery,
#    planner, shared). The site's native builders (sharp/esbuild/workerd) are
#    never selected, so the image stays lean and the build can't break on a
#    sharp postinstall.
RUN pnpm install --filter endpoint... --frozen-lockfile

# 3. Copy the sources actually run (endpoint + its workspace deps). tsx executes
#    the TypeScript directly — no compile step.
COPY packages/shared packages/shared
COPY tracker tracker
COPY discovery discovery
COPY planner planner
COPY endpoint endpoint

# 4. The recipe library, so "log my lentil bowl" by voice resolves to the
#    recipe's computed nutrition. The tracker reads content/recipes/ relative to
#    the repo root (= /app here); just the recipes, to keep the image lean.
COPY content/recipes content/recipes

# "Today" is the local calendar day (tracker/src/summary.ts compares local
# Y/M/D), so the container must run on the household's clock, not UTC. Node
# bundles full ICU time zone data, so no tzdata package is needed.
ENV TZ=America/New_York

# Cloud Run injects PORT (default 8080); the server reads it.
ENV PORT=8080
EXPOSE 8080
CMD ["pnpm", "--filter", "endpoint", "serve"]
