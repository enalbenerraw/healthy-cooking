# Conversational agent layer (MCP server)

Talk to the food log instead of running a command per task. The `agent/`
workspace is a local [Model Context Protocol](https://modelcontextprotocol.io)
server over stdio: an MCP host (Claude Code or Claude Desktop) launches it and
exposes its tools in chat, so you can ask "what did I eat today?" or "what's the
nutrition of my lentil bowl?" and the host calls the right tool.

It is a thin layer over the existing cores — each tool wraps a tracker/planner
function with no new logic, the same way the iPhone endpoint wraps the log core.
See `endpoint/` for the HTTP sibling and PROJECT.md §13 for the staged plan.

## What it exposes (PR2: read-only)

| Tool | What it does | Backed by |
|------|--------------|-----------|
| `today_summary` | Today's totals (kcal + macros) grouped by meal. `test` reads the test sheet. | `summarizeDay` (tracker) |
| `recipe_nutrition` | A library recipe's per-serving macros, FDC-summed. `slug` = recipe file slug. | `computeRecipeNutrition` (tracker) |
| `weekly_digest` | Markdown digest of an ISO week vs the profile's targets. `week` like `2026-W25` (defaults to current). | `weeklyDigest` (tracker) + `computeTargets` (planner) |

All three are **read-only** — they never write to the Sheet or the filesystem.
FDC misses are flagged and counted as 0, never fabricated. Write tools
(`log_meal`, `log_recipe`, …) and discovery are a later PR.

**Secrets:** the read-only tools need only what their core needs —
`recipe_nutrition` does FDC lookups (`FDC_API_KEY`), and `today_summary` /
`weekly_digest` read the Sheet (ADC or the service-account key). None call
Anthropic. Resolution is the tracker's usual env → Keychain → ADC path, because
the server runs locally on this machine.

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
Code session in this repo offers the three tools. Approve the server when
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

You should see an `initialize` result, then a `tools/list` result naming
`today_summary`, `recipe_nutrition`, and `weekly_digest`.
