/**
 * Stateless Streamable HTTP front-end for the MCP server.
 *
 *   POST /mcp     MCP JSON-RPC (Streamable HTTP transport, no sessions)
 *   GET|DELETE /mcp  405 — no server-initiated streams or sessions in stateless mode
 *   GET /health   200 when the D2 engine is loaded, 503 otherwise
 */

import http from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createMcpServer, isEngineReady } from "./server.js";
import type { Config } from "./config.js";

const MAX_BODY_BYTES = 4 * 1024 * 1024;

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function sendJson(res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  if (res.headersSent) return;
  res.writeHead(status, { "Content-Type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

function jsonRpcError(code: number, message: string) {
  return { jsonrpc: "2.0", error: { code, message }, id: null };
}

async function readJsonBody(req: http.IncomingMessage, limit: number): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new HttpError(413, `Request body too large (limit ${limit} bytes)`);
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "Parse error: request body is not valid JSON");
  }
}

async function handleMcpPost(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const body = await readJsonBody(req, MAX_BODY_BYTES);

  // Stateless mode: a fresh server + transport per request, nothing shared between clients
  // except the D2 engine itself.
  const server = createMcpServer();
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}

export function createHttpServer(_config: Config): http.Server {
  return http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");

    void (async () => {
      try {
        if (url.pathname === "/mcp") {
          if (req.method === "POST") return await handleMcpPost(req, res);
          return sendJson(res, 405, jsonRpcError(-32000, "Method not allowed: use POST (stateless server)"), { Allow: "POST" });
        }
        if (url.pathname === "/health" && (req.method === "GET" || req.method === "HEAD")) {
          const ready = isEngineReady();
          return sendJson(res, ready ? 200 : 503, { status: ready ? "ok" : "starting", engineReady: ready });
        }
        sendJson(res, 404, { error: "Not found" });
      } catch (err) {
        if (err instanceof HttpError) {
          const code = err.status === 400 ? -32700 : -32000;
          return sendJson(res, err.status, jsonRpcError(code, err.message));
        }
        console.error("Unhandled request error:", err);
        sendJson(res, 500, jsonRpcError(-32603, "Internal server error"));
      }
    })();
  });
}
