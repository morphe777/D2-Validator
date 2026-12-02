#!/usr/bin/env node
/**
 * d2-validator-mcp — network MCP server for D2, built on the @terrastruct/d2 WASM engine.
 */

import { loadConfig } from "./config.js";
import { createHttpServer } from "./http.js";
import { warmUp } from "./server.js";

const config = loadConfig();
const httpServer = createHttpServer(config);

httpServer.listen(config.port, config.host, () => {
  console.error(`d2-validator-mcp listening on http://${config.host}:${config.port}/mcp`);
});

warmUp()
  .then(() => console.error("D2 WASM engine ready"))
  .catch((err: unknown) => console.error("D2 WASM warmup error:", err));

function shutdown(signal: string): void {
  console.error(`${signal} received, shutting down`);
  httpServer.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
