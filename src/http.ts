/**
 * Stateless Streamable HTTP front-end for the MCP server.
 *
 *   POST /mcp        MCP JSON-RPC (Streamable HTTP transport, no sessions)
 *   GET|DELETE /mcp  405 — no server-initiated streams or sessions in stateless mode
 *   GET /health      200 when the D2 engine is loaded, 503 otherwise (never requires a token)
 *
 * When a token is configured, /mcp requires "Authorization: Bearer <token>".
 */

import http from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createMcpServer } from "./server.js";
import type { Config } from "./config.js";
import type { D2Engine } from "./engine.js";

/** Room for JSON-RPC framing around the D2 source. */
const BODY_OVERHEAD_BYTES = 64 * 1024;
/** JSON string escaping can inflate the source up to 6x (\u00XX for control characters). */
const JSON_ESCAPE_FACTOR = 6;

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

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/** Constant-time check of "Authorization: Bearer <token>". */
function isAuthorized(req: http.IncomingMessage, expectedDigest: Buffer | null): boolean {
  if (!expectedDigest) return true;
  const header = req.headers.authorization ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) return false;
  return timingSafeEqual(digest(match[1].trim()), expectedDigest);
}

async function readJsonBody(req: http.IncomingMessage, limit: number): Promise<unknown> {
  const declared = Number(req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > limit) {
    throw new HttpError(413, `Request body too large (limit ${limit} bytes)`);
  }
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

export interface HttpDeps {
  engine: D2Engine;
  config: Config;
}

export function createHttpServer({ engine, config }: HttpDeps): http.Server {
  const expectedDigest = config.token ? digest(config.token) : null;
  const maxBodyBytes = config.maxInputBytes * JSON_ESCAPE_FACTOR + BODY_OVERHEAD_BYTES;

  async function handleMcpPost(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const body = await readJsonBody(req, maxBodyBytes);

    // Stateless mode: a fresh server + transport per request; only the engine is shared.
    const server = createMcpServer({ engine, config });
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

  return http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");

    void (async () => {
      try {
        if (url.pathname === "/health" && (req.method === "GET" || req.method === "HEAD")) {
          const ready = engine.isReady();
          return sendJson(res, ready ? 200 : 503, { status: ready ? "ok" : "starting", engineReady: ready });
        }
        if (url.pathname === "/mcp") {
          if (!isAuthorized(req, expectedDigest)) {
            req.resume();
            return sendJson(res, 401, jsonRpcError(-32001, "Unauthorized: missing or invalid bearer token"), {
              "WWW-Authenticate": 'Bearer realm="d2-validator-mcp"',
            });
          }
          if (req.method === "POST") return await handleMcpPost(req, res);
          return sendJson(res, 405, jsonRpcError(-32000, "Method not allowed: use POST (stateless server)"), { Allow: "POST" });
        }
        sendJson(res, 404, { error: "Not found" });
      } catch (err) {
        if (err instanceof HttpError) {
          if (err.status === 413) res.setHeader("Connection", "close");
          const code = err.status === 400 ? -32700 : -32000;
          return sendJson(res, err.status, jsonRpcError(code, err.message));
        }
        console.error("Unhandled request error:", err);
        sendJson(res, 500, jsonRpcError(-32603, "Internal server error"));
      }
    })();
  });
}
