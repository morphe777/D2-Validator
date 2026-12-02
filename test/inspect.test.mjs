// d2_inspect: summarizeD2() over real compiled diagrams (ported from test-inspect.mjs).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { D2Engine } from "../dist/engine.js";
import { summarizeD2 } from "../dist/inspect.js";

let engine;
before(async () => {
  engine = new D2Engine({ timeoutMs: 30_000 });
  await engine.start();
});
after(() => engine.close());

const summarize = async (code) => summarizeD2((await engine.compile(code)).diagram);

test("flat diagram — shapes and connections", async () => {
  const s = await summarize("a -> b: hello\nb -> c: world");
  assert.match(s, /Shapes \(3\)/);
  assert.match(s, /Connections \(2\)/);
  assert.match(s, /a -> b : "hello"/);
});

test("nested containers — children indented, labels and cross-container links", async () => {
  const s = await summarize(`
cp: {
  label: "Control Plane"
  listener: "API Gateway"
  grpc: "gRPC Server"
  listener -> grpc: route
}
agent: {
  label: "Data Plane Agent"
  stream: "gRPC Client"
}
cp.grpc -> agent.stream: "mirror request"
`);
  const lines = s.split("\n");
  const indent = (l) => l.match(/^ */)[0].length;
  const cp = lines.find((l) => /- cp\b/.test(l) && !l.includes("cp."));
  const listener = lines.find((l) => l.includes("cp.listener"));
  assert.ok(cp && listener, s);
  assert.ok(indent(listener) > indent(cp));
  assert.match(s, /Control Plane/);
  assert.match(s, /cp\.grpc -> agent\.stream : "mirror request"/);
});

test("non-rectangle shape types are surfaced", async () => {
  const s = await summarize("db: { shape: cylinder }\nusers: {\n  shape: sql_table\n  id: int {constraint: primary_key}\n}");
  assert.match(s, /\[cylinder\]/);
  assert.match(s, /\[sql_table\]/);
});

test("sequence diagram — actors, messages, no lifeline internals", async () => {
  const s = await summarize(`
flow: {
  shape: sequence_diagram
  client; server
  client -> server: "POST /login"
  server -> client: "200 OK"
}
`);
  assert.match(s, /sequence_diagram/);
  assert.match(s, /POST \/login/);
  assert.match(s, /200 OK/);
  assert.doesNotMatch(s, /lifeline-end/);
});

test("steps and layers are summarized per board", async () => {
  const steps = await summarize("steps: {\n  s1: { user }\n  s2: { user -> web }\n}");
  assert.match(steps, /Steps \(2\)/);
  assert.match(steps, /Step: s1/);
  assert.match(steps, /Step: s2/);
  const layers = await summarize("layers: {\n  overview: { web -> app }\n  detailed: { web: Nginx }\n}");
  assert.match(layers, /Layer: overview/);
  assert.match(layers, /Layer: detailed/);
});

test("connection arrows reflect direction", async () => {
  const s = await summarize("a -> b: forward\na <-> b: bidi\na -- b: plain");
  assert.match(s, /a -> b : "forward"/);
  assert.match(s, /a <-> b : "bidi"/);
  assert.match(s, /a -- b : "plain"/);
});

test("30-node diagram stays concise", async () => {
  const code = Array.from({ length: 29 }, (_, i) => `node${i} -> node${i + 1}`).join("\n");
  const s = await summarize(code);
  assert.ok(s.length < 10_000);
  assert.match(s, /Shapes \(30\)/);
});
