/**
 * Runtime configuration, read once from environment variables.
 */

export interface Config {
  /** TCP port the HTTP server listens on. */
  port: number;
  /** Network interface to bind. */
  host: string;
}

function intFromEnv(name: string, fallback: number, min: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) {
    throw new Error(`Invalid ${name}="${raw}": expected an integer >= ${min}`);
  }
  return value;
}

export function loadConfig(): Config {
  return {
    port: intFromEnv("PORT", 3000, 0),
    host: process.env.HOST?.trim() || "0.0.0.0",
  };
}
