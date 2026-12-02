#!/usr/bin/env node
/**
 * d2-validator-mcp — network MCP server for D2, built on the @terrastruct/d2 WASM engine.
 */

import { loadConfig } from "./config.js";
import { D2Engine } from "./engine.js";
import { createHttpServer } from "./http.js";

const config = loadConfig();
const engine = new D2Engine({ timeoutMs: config.compileTimeoutMs });
const httpServer = createHttpServer({ engine, config });

httpServer.listen(config.port, config.host, () => {
  console.error(
    `d2-validator-mcp listening on http://${config.host}:${config.port}/mcp ` +
      `(auth: ${config.token ? "bearer token" : "disabled"}, max input: ${config.maxInputBytes / 1024} KB, ` +
      `timeout: ${config.compileTimeoutMs} ms)`
  );
});

engine
  .start()
  .then(() => console.error("D2 WASM engine ready"))
  .catch((err: unknown) => console.error("D2 WASM engine failed to start:", err));

function shutdown(signal: string): void {
  console.error(`${signal} received, shutting down`);
  httpServer.close(() => {
    engine.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
