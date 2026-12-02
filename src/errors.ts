/**
 * Turn D2 engine error messages into structured { line, column, message } entries.
 *
 * The WASM engine (via @terrastruct/d2 0.1.33) reports compile errors as a JSON array:
 *   [{"range":"index,0:0:0-0:5:5","errmsg":"index:1:1: connection missing destination"}, ...]
 * `errmsg` carries a 1-based "file:line:col: " prefix; `range` carries 0-based
 * "file,line:col:byte-line:col:byte" positions. Anything else (timeouts, engine
 * failures) is returned as a single entry with null position.
 */

export interface D2ErrorEntry {
  line: number | null;
  column: number | null;
  message: string;
}

const ERRMSG_PREFIX = /^[^\n]*?:(\d+):(\d+):\s*([\s\S]*)$/;
const RANGE_START = /^[^,]*,(\d+):(\d+):/;

function parseEntry(item: unknown): D2ErrorEntry | null {
  if (!item || typeof item !== "object") return null;
  const { errmsg, range } = item as { errmsg?: unknown; range?: unknown };
  if (typeof errmsg !== "string") return null;

  const m = ERRMSG_PREFIX.exec(errmsg);
  if (m) return { line: Number(m[1]), column: Number(m[2]), message: m[3].trim() };

  const r = typeof range === "string" ? RANGE_START.exec(range) : null;
  if (r) return { line: Number(r[1]) + 1, column: Number(r[2]) + 1, message: errmsg.trim() };

  return { line: null, column: null, message: errmsg.trim() };
}

export function parseD2Errors(raw: string): D2ErrorEntry[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      const entries = parsed.map(parseEntry);
      if (entries.every((e): e is D2ErrorEntry => e !== null)) return entries;
    }
  } catch {
    // not JSON: fall through
  }
  return [{ line: null, column: null, message: raw }];
}

/** Human-readable multi-line form, e.g. "line 1, column 1: connection missing destination". */
export function formatD2Errors(entries: D2ErrorEntry[]): string {
  return entries
    .map((e) => (e.line !== null ? `line ${e.line}, column ${e.column}: ${e.message}` : e.message))
    .join("\n");
}
