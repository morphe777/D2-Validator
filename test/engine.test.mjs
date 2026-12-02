import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { D2Engine, EngineTimeoutError } from "../dist/engine.js";
import { parseD2Errors } from "../dist/errors.js";

const VALID = "kamui: pfSense KAMUI\nlan: LAN { biggy: Biggy }\nkamui -> lan: VLAN";

/** Errors as d2_validate reports them. */
async function errorsOf(engine, code) {
  await assert.rejects(engine.compile(code), (err) => {
    errorsOf.last = parseD2Errors(err.message);
    return true;
  });
  return errorsOf.last;
}

let engine;
before(async () => {
  engine = new D2Engine({ timeoutMs: 30_000 });
  await engine.start();
});
after(() => engine.close());

test("engine reports the pinned versions", async () => {
  assert.equal(await engine.jsVersion(), "0.1.33");
  assert.match(await engine.d2Version(), /^v0\.7\./);
  assert.equal(engine.isReady(), true);
});

test("valid diagram compiles", async () => {
  const result = await engine.compile(VALID);
  const ids = result.diagram.shapes.map((s) => s.id).sort();
  assert.deepEqual(ids, ["kamui", "lan", "lan.biggy"]);
  assert.equal(result.diagram.connections.length, 1);
});

test('"a -> {" reports connection missing destination with line/column', async () => {
  const errors = await errorsOf(engine, "a -> {");
  const e = errors.find((x) => x.message.includes("connection missing destination"));
  assert.ok(e, JSON.stringify(errors));
  assert.equal(e.line, 1);
  assert.equal(e.column, 1);
});

test('"x: {shape: hexagonz}" reports unknown shape with line/column', async () => {
  const errors = await errorsOf(engine, "x: {shape: hexagonz}");
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /unknown shape "hexagonz"/);
  assert.equal(errors[0].line, 1);
  assert.equal(errors[0].column, 12);
});

test("errors on later lines carry the right line number", async () => {
  const errors = await errorsOf(engine, "a\nb: {\n  shape: circle\n}\nc -> ");
  assert.deepEqual(errors[0], { line: 5, column: 1, message: "connection missing destination" });
});

test("render produces an SVG", async () => {
  const result = await engine.compile("a -> b: connects");
  const svg = await engine.render(result.diagram, result.renderOptions);
  assert.match(svg, /^<\?xml/);
  assert.match(svg, /<svg/);
});

test("10 parallel compilations each get their own result (queue)", async () => {
  // Mix valid and invalid inputs: with the unpatched @terrastruct/d2 wrapper, overlapping
  // calls overwrite each other's resolver and the earlier promises never settle.
  const jobs = Array.from({ length: 10 }, (_, i) =>
    i % 3 === 2 ? { code: `bad${i} -> {`, ok: false } : { code: `src${i} -> dst${i}`, ok: true }
  );
  const results = await Promise.allSettled(jobs.map((j) => engine.compile(j.code)));
  results.forEach((r, i) => {
    if (jobs[i].ok) {
      assert.equal(r.status, "fulfilled", `job ${i}: ${r.reason?.message}`);
      const ids = r.value.diagram.shapes.map((s) => s.id).sort();
      assert.deepEqual(ids, [`dst${i}`, `src${i}`], `job ${i} got another job's result`);
    } else {
      assert.equal(r.status, "rejected", `job ${i} should fail`);
      assert.match(r.reason.message, /connection missing destination/);
    }
  });
});

test("a compilation over the timeout is aborted, the worker recreated, queued calls still served", async () => {
  const slow = new D2Engine({ timeoutMs: 1500 });
  try {
    await slow.start();
    // ELK on a dense 1500-node graph takes well over a minute in WASM.
    const n = 1500;
    const huge =
      "vars: {d2-config: {layout-engine: elk}}\n" +
      Array.from({ length: n }, (_, i) => `n${i} -> n${(i * 7 + 3) % n}\nn${i} -> n${(i * 13 + 5) % n}`).join("\n");

    const t0 = Date.now();
    const runaway = slow.compile(huge);
    // Queued behind the runaway one: must not be blocked forever.
    const queued = Array.from({ length: 3 }, (_, i) => slow.compile(`q${i} -> r${i}`));

    await assert.rejects(runaway, EngineTimeoutError);
    const elapsed = Date.now() - t0;
    assert.ok(elapsed < 10_000, `timeout took ${elapsed} ms`);

    const done = await Promise.all(queued);
    done.forEach((r, i) => assert.deepEqual(r.diagram.shapes.map((s) => s.id).sort(), [`q${i}`, `r${i}`]));
    assert.equal(slow.restartCount, 1);
    assert.equal(slow.isReady(), true);
  } finally {
    slow.close();
  }
});
