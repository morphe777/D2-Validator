/**
 * Runtime configuration, read once from environment variables.
 */

export interface Config {
  /** TCP port the HTTP server listens on (PORT, default 3000). */
  port: number;
  /** Network interface to bind (HOST, default 0.0.0.0). */
  host: string;
  /** Bearer token required on /mcp (MCP_TOKEN). Empty = authentication disabled. */
  token: string;
  /** Max size of D2 source accepted by any tool, in bytes (MAX_INPUT_KB, default 256). */
  maxInputBytes: number;
  /** Max duration of one engine call — compile or render — in ms (COMPILE_TIMEOUT_MS, default 10000). */
  compileTimeoutMs: number;
}

function intFromEnv(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) {
    throw new Error(`Invalid ${name}="${raw}": expected an integer >= ${min}`);
  }
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: intFromEnv(env, "PORT", 3000, 0),
    host: env.HOST?.trim() || "0.0.0.0",
    token: env.MCP_TOKEN?.trim() ?? "",
    maxInputBytes: intFromEnv(env, "MAX_INPUT_KB", 256, 1) * 1024,
    compileTimeoutMs: intFromEnv(env, "COMPILE_TIMEOUT_MS", 10_000, 1),
  };
}
