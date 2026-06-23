# Conversational agent layer (MCP server)

Talk to the food log instead of running a command per task. The `agent/`
workspace is a local [Model Context Protocol](https://modelcontextprotocol.io)
server over stdio: an MCP host (Claude Code or Claude Desktop) launches it and
exposes its tools in chat, so you can ask "what did I eat today?" or "what's the
nutrition of my lentil bowl?" and the host calls the right tool.

It is a thin layer over the existing cores — each tool wraps a tracker/planner
function with no new logic, the same way the iPhone endpoint wraps the log core.
See `endpoint/` for the HTTP sibling and PROJECT.md §13 for the staged plan.

## What it exposes

### Read-only

| Tool | What it does | Backed by |
|------|--------------|-----------|
| `today_summary` | Today's totals (kcal + macros) grouped by meal. `test` reads the test sheet. | `summarizeDay` (tracker) |
| `recipe_nutrition` | A library recipe's per-serving macros, FDC-summed. `slug` = recipe file slug. | `computeRecipeNutrition` (tracker) |
| `weekly_digest` | Markdown digest of an ISO week vs the profile's targets. `week` like `2026-W25` (defaults to current). | `weeklyDigest` (tracker) + `computeTargets` (planner) |

### Write (host-approval-gated)

Logging is **two-step**, mirroring the CLI's `[y/n/edit]` and the iPhone
endpoint's `/prepare`→`/commit`: a read-only `prepare_*` tool returns the exact
rows, you review them, then `commit_log` writes. Nothing reaches the Sheet until
the commit, which the host gates with per-tool approval.

| Tool | What it does | Backed by |
|------|--------------|-----------|
| `prepare_meal_log` | Parse a dictated/typed meal + look up nutrition; returns rows (no write). A food naming a library recipe becomes one composite row. `date` backdates. | `prepareLog` (tracker) |
| `prepare_recipe_log` | Prepare a log entry for a library recipe by `slug`, using its exact ingredient grams. Returns rows (no write). | `prepareLog` (tracker) |
| `commit_log` | **Writes.** Append prepared rows to the Sheet. `test=true` → test sheet. | `appendRows` (tracker) |
| `normalize_inbox` | **Writes a file.** Convert a discovery inbox draft's prose into a structured recipe under `content/recipes/` (lands `published: false`). | `normalizeInbox` (discovery) |
| `save_to_inbox` | **Writes a file.** Stage a `discover_recipes` candidate as a `published: false` inbox draft (then `normalize_inbox` it). `subtype` `found` credits + links without adaptation. | `saveToInbox` (discovery) |

### Discovery

Discovery is **two-step**, the same shape as logging: a read-only
`discover_recipes` lists ranked candidates and hands back each one as JSON; you
pick one and pass it to the write `save_to_inbox`, which the host approval-gates.
The chat chain is `discover_recipes` → `save_to_inbox` → `normalize_inbox`.

| Tool | What it does | Backed by |
|------|--------------|-----------|
| `discover_recipes` | Crawl favorite sites (`web=true` adds an ingredient-targeted web search) for recipes matching `ingredients`; returns ranked candidates + the JSON to save one. Read-only. `site`, `dishType` (main/side), `proteins` allowlist. | `runDiscover` (discovery) |

Invariants baked into the tool descriptions: log what was actually eaten (no
protein filtering — that's for discovery, not the tracker); FDC misses are logged
as `null`, never guessed; `commit_log` writes rows verbatim (the model must not
invent nutrient values); `normalize_inbox` / `save_to_inbox` never auto-publish.
Discovery honors the protein preference (chicken/seafood, no beef/pork,
plant-based options) and carries facts only — ingredient lists, never the
source's method or prose.

**Secrets:** each tool needs only what its core needs. `prepare_meal_log` calls
Claude (`ANTHROPIC_API_KEY`) + FDC (`FDC_API_KEY`); `recipe_nutrition` /
`prepare_recipe_log` use FDC; `today_summary` / `weekly_digest` / `commit_log`
read or write the Sheet (ADC or the service-account key); `discover_recipes` uses
Claude only when `web=true` (web search) or a `prose: true` site needs the LLM
fallback. Resolution is the tracker's usual env → Keychain → ADC path, because
the server runs locally.

## Run it directly

```bash
pnpm --filter agent serve     # speaks JSON-RPC on stdio; Ctrl-C to stop
pnpm --filter agent check     # type-check
pnpm --filter agent test      # unit tests over the tool cores
```

Run directly it just waits on stdin — that's expected; a host drives it. To
exercise it by hand, pipe in a JSON-RPC frame (see "Smoke-test" below).

## Use it from Claude Code (this repo)

Already wired: `.mcp.json` at the repo root registers the server, so a Claude
Code session in this repo offers all nine tools. Approve the server when
prompted (`/mcp` lists its status). No absolute paths needed — Code launches it
from the project root.

## Use it from Claude Desktop

Desktop launches the server from outside the repo and with a minimal `PATH`, so
the config needs absolute paths. Edit
`~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "healthy-cooking": {
      "command": "/opt/homebrew/bin/pnpm",
      "args": ["-C", "/Users/blanewarrene/CLI_Work/healthy-cooking", "--filter", "agent", "serve"]
    }
  }
}
```

- `command` is the **absolute** `pnpm` path (`which pnpm`); Desktop's GUI `PATH`
  usually won't find a bare `pnpm`.
- `-C <repo>` points pnpm at this workspace regardless of launch cwd.

Restart Desktop, then the tools appear under the 🔌 menu. If the server doesn't
start, check `~/Library/Logs/Claude/mcp*.log` — a missing `pnpm` path or a
Keychain prompt is the usual cause.

## Smoke-test over stdio

Drive the server with raw JSON-RPC to confirm a tool answers without a host:

```bash
printf '%s\n%s\n%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"smoke","version":"0"}}}' \
  '{"jsonrpc":"2.0","method":"notifications/initialized"}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
  | pnpm --filter agent serve
```

You should see an `initialize` result, then a `tools/list` result naming all
nine tools: the read-only `today_summary`, `recipe_nutrition`, `weekly_digest`,
and `discover_recipes`; the writes `prepare_meal_log`, `prepare_recipe_log`,
`commit_log`, `normalize_inbox`, and `save_to_inbox`.
