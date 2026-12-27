#!/usr/bin/env node
/**
 * Standalone stdio entry point for the published npm package.
 *
 * A published package has no database access, so this is a proxy: it connects
 * as an MCP client to the hosted Streamable HTTP endpoint with the user's API
 * key and re-exposes whatever tools that endpoint advertises over stdio.
 *
 * Without a key it still starts, so registries can introspect it: tools/list
 * answers from a bundled snapshot of the hosted tools and every tools/call
 * answers with an error saying the key is missing. Nothing leaves the machine.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { TOOL_SNAPSHOT } from "./tool-snapshot.js";

const NAME = "getcited";
const VERSION = "0.1.0";
const DEFAULT_API_URL = "https://app.getcited.dev/api/mcp";

function fail(message: string): never {
  process.stderr.write(`${NAME}-mcp: ${message}\n`);
  process.exit(1);
}

function describe(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function readApiUrl(): URL {
  const raw = process.env.SEO_API_URL?.trim() || DEFAULT_API_URL;
  try {
    return new URL(raw);
  } catch {
    return fail(`SEO_API_URL is not a valid URL: ${raw}`);
  }
}

const MISSING_KEY =
  "SEO_API_KEY is not set. Create an API key in your GetCited settings and " +
  "pass it to this process as SEO_API_KEY, or connect your client directly to " +
  "https://app.getcited.dev/api/mcp. See https://getcited.dev/docs/mcp";

async function serveOffline(): Promise<void> {
  process.stderr.write(
    `${NAME}-mcp: ${MISSING_KEY}\n${NAME}-mcp: listing the bundled tool definitions; every tool call will fail until the key is set.\n`,
  );

  const server = new Server({ name: NAME, version: VERSION }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOL_SNAPSHOT }));
  server.setRequestHandler(CallToolRequestSchema, async () => ({
    isError: true,
    content: [{ type: "text", text: MISSING_KEY }],
  }));

  try {
    await server.connect(new StdioServerTransport());
  } catch (e) {
    fail(`could not start the stdio transport: ${describe(e)}`);
  }
}

export async function main(): Promise<void> {
  const apiKey = process.env.SEO_API_KEY?.trim();
  if (!apiKey) {
    return serveOffline();
  }

  const url = readApiUrl();
  const client = new Client({ name: `${NAME}-stdio-proxy`, version: VERSION });
  const remote = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: `Bearer ${apiKey}` } },
  });

  try {
    await client.connect(remote);
  } catch (e) {
    fail(
      `could not connect to ${url.href}: ${describe(e)}. Check SEO_API_URL and that ` +
        "SEO_API_KEY is valid and not revoked.",
    );
  }

  const server = new Server({ name: NAME, version: VERSION }, { capabilities: { tools: {} } });

  // Forward verbatim: names, titles, descriptions, input schemas and annotations
  // are the remote server's to define.
  server.setRequestHandler(ListToolsRequestSchema, async (request) => {
    const { tools, nextCursor } = await client.listTools(request.params);
    return nextCursor === undefined ? { tools } : { tools, nextCursor };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    return await client.callTool(request.params);
  });

  const stdio = new StdioServerTransport();
  try {
    await server.connect(stdio);
  } catch (e) {
    await client.close().catch(() => {});
    fail(`could not start the stdio transport: ${describe(e)}`);
  }

  stdio.onclose = () => {
    void client.close().catch(() => {});
  };
  remote.onclose = () => {
    void server.close().catch(() => {});
  };
}

main().catch((e: unknown) => {
  fail(describe(e));
});
