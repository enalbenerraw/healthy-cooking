// Entrypoint: start the healthy-cooking MCP server over stdio. The host (Claude
// Code via .mcp.json, or Claude Desktop via its config) launches this process
// and speaks JSON-RPC over stdin/stdout — so stdout is reserved for the protocol
// and all diagnostics go to stderr. See docs/agent.md.
//
// Secrets (Anthropic, FDC) and Sheets auth resolve through the tracker's
// existing env → Keychain → ADC path, because the process runs locally on this
// machine. No new secret wiring.

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createAgentServer } from './server.js';

async function main(): Promise<void> {
  const server = createAgentServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // Note to stderr only — stdout is the protocol channel.
  console.error('healthy-cooking MCP server ready (stdio)');
}

main().catch((err: unknown) => {
  console.error('healthy-cooking MCP server failed to start:', err);
  process.exit(1);
});
