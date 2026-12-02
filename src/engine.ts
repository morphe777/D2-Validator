/**
 * D2Engine — safe wrapper around the @terrastruct/d2 WASM engine.
 *
 * Why this exists: the D2 class from @terrastruct/d2 0.1.33 runs everything in ONE
 * worker thread and keeps only the resolver of the most recent call
 * (`this.currentResolve`/`this.currentReject`). Two overlapping calls overwrite each
 * other: the first promise is never settled and the second may receive the first's
 * result. It also offers no way to cancel a runaway compilation.
 *
 * This wrapper:
 *   - serializes every call through a FIFO queue (one call in the worker at a time);
 *   - applies a per-call timeout, measured from when the call actually starts;
 *   - on timeout, terminates the worker and creates a fresh D2 instance, so a hung
 *     compilation cannot block later calls.
 */

import { D2, type CompileOptions, type CompileResponse, type Diagram, type RenderOptions } from "@terrastruct/d2";

/** Methods present at runtime on D2 but missing from the package's type definitions. */
interface D2Runtime extends D2 {
  ready: Promise<void>;
  worker?: { terminate(): unknown };
  version(): Promise<string>;
  jsVersion(): Promise<string>;
}

export class EngineTimeoutError extends Error {
  constructor(label: string, ms: number) {
    super(
      `${label} timed out after ${ms} ms and was aborted. ` +
        `If you used layout-engine: elk, switch to dagre (or remove the layout setting) — ` +
        `ELK is extremely slow in WASM. Otherwise simplify the diagram.`
    );
    this.name = "EngineTimeoutError";
  }
}

export interface D2EngineOptions {
  /** Max duration of one engine call (compile, render, ...), in ms. */
  timeoutMs: number;
  /** Factory for the underlying D2 instance (overridable in tests). */
  createInstance?: () => D2;
}

export class D2Engine {
  private readonly timeoutMs: number;
  private readonly createInstance: () => D2;
  private instance: D2Runtime | null = null;
  private instanceReady: Promise<D2Runtime> | null = null;
  private ready = false;
  private tail: Promise<unknown> = Promise.resolve();
  private restarts = 0;

  constructor(options: D2EngineOptions) {
    this.timeoutMs = options.timeoutMs;
    this.createInstance = options.createInstance ?? (() => new D2());
  }

  /** Load the engine and warm up the dagre code path. Resolves when ready. */
  async start(): Promise<void> {
    await this.compile("a -> b", { layout: "dagre" });
  }

  /** True when a loaded engine instance is available (false while (re)starting). */
  isReady(): boolean {
    return this.ready;
  }

  /** Number of times the worker was killed and recreated after a timeout. */
  get restartCount(): number {
    return this.restarts;
  }

  compile(code: string, options: CompileOptions = {}): Promise<CompileResponse> {
    return this.run("D2 compile", (d2) => d2.compile(code, { options }));
  }

  render(diagram: Diagram, options: RenderOptions): Promise<string> {
    return this.run("D2 render", (d2) => d2.render(diagram, options));
  }

  /** @terrastruct/d2 package version, as reported by the engine (e.g. "0.1.33"). */
  jsVersion(): Promise<string> {
    return this.run("D2 jsVersion", (d2) => d2.jsVersion());
  }

  /** D2 compiler version inside the WASM build (e.g. "v0.7.0-HEAD"). */
  d2Version(): Promise<string> {
    return this.run("D2 version", (d2) => d2.version());
  }

  /** Terminate the worker. Pending and future calls will start a new one. */
  close(): void {
    this.killInstance();
  }

  // --- internals ---

  /** Queue `fn` behind every earlier call; only one call runs in the worker at a time. */
  private run<T>(label: string, fn: (d2: D2Runtime) => Promise<T>): Promise<T> {
    const result = this.tail.then(() => this.execute(label, fn));
    this.tail = result.catch(() => undefined);
    return result;
  }

  private async execute<T>(label: string, fn: (d2: D2Runtime) => Promise<T>): Promise<T> {
    const d2 = await this.getInstance();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new EngineTimeoutError(label, this.timeoutMs)), this.timeoutMs);
    });
    try {
      return await Promise.race([fn(d2), timeout]);
    } catch (err) {
      if (err instanceof EngineTimeoutError) {
        // The worker is still busy (or stuck) on this call: kill it so the next call
        // gets a clean instance instead of waiting forever behind it.
        this.killInstance();
        this.restarts++;
        console.error(`[d2-engine] ${err.message} Worker terminated, starting a new one.`);
        // Start the replacement right away so /health recovers without waiting for traffic.
        this.getInstance().catch((e: unknown) => console.error("[d2-engine] restart failed:", e));
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  private getInstance(): Promise<D2Runtime> {
    if (!this.instanceReady) {
      const d2 = this.createInstance() as D2Runtime;
      this.instance = d2;
      this.instanceReady = d2.ready.then(
        () => {
          if (this.instance === d2) this.ready = true;
          return d2;
        },
        (err: unknown) => {
          // Failed to load: forget this instance so the next call retries.
          if (this.instance === d2) this.killInstance();
          throw err;
        }
      );
    }
    return this.instanceReady;
  }

  private killInstance(): void {
    const d2 = this.instance;
    this.instance = null;
    this.instanceReady = null;
    this.ready = false;
    if (d2?.worker) void d2.worker.terminate();
  }
}
