// End-to-end: real HTTP server + real MCP SDK client over Streamable HTTP.
import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createHttpServer } from "../dist/http.js";
import { D2Engine } from "../dist/engine.js";
import { loadConfig } from "../dist/config.js";

const TOOLS = ["d2_engine_version", "d2_inspect", "d2_list_layouts", "d2_list_themes", "d2_render", "d2_validate"];

async function startServer(env) {
  const config = loadConfig({ PORT: "0", HOST: "127.0.0.1", ...env });
  const engine = new D2Engine({ timeoutMs: config.compileTimeoutMs });
  await engine.start();
  const server = createHttpServer({ engine, config });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      engine.close();
    },
  };
}

async function connect(base, token) {
  const client = new Client({ name: "test-client", version: "1.0.0" });
  const requestInit = token ? { headers: { Authorization: `Bearer ${token}` } } : undefined;
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit }));
  return client;
}

describe("without token", () => {
  let srv, client;
  before(async () => {
    srv = await startServer({ MAX_INPUT_KB: "1" });
    client = await connect(srv.base);
  });
  after(async () => {
    await client?.close();
    await srv?.close();
  });

  test("GET /health is 200 once the engine is loaded", async () => {
    const res = await fetch(`${srv.base}/health`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: "ok", engineReady: true });
  });

  test("initialize + list_tools exposes exactly the expected tools", async () => {
    assert.equal(client.getServerVersion().name, "d2-validator-mcp");
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), TOOLS);
  });

  test("d2_validate: valid diagram", async () => {
    const r = await client.callTool({
      name: "d2_validate",
      arguments: { d2_code: "kamui: pfSense KAMUI\nlan: LAN { biggy: Biggy }\nkamui -> lan: VLAN" },
    });
    assert.deepEqual(r.structuredContent, { valid: true });
  });

  test("d2_validate: errors with line/column", async () => {
    const r = await client.callTool({ name: "d2_validate", arguments: { d2_code: "a -> {" } });
    assert.equal(r.structuredContent.valid, false);
    assert.equal(typeof r.structuredContent.error, "string");
    assert.deepEqual(r.structuredContent.errors[0], { line: 1, column: 1, message: "connection missing destination" });

    const r2 = await client.callTool({ name: "d2_validate", arguments: { d2_code: "x: {shape: hexagonz}" } });
    assert.deepEqual(r2.structuredContent.errors, [{ line: 1, column: 12, message: 'unknown shape "hexagonz"' }]);
  });

  test("d2_engine_version reports @terrastruct/d2 0.1.33", async () => {
    const r = await client.callTool({ name: "d2_engine_version", arguments: {} });
    assert.equal(r.structuredContent.package, "@terrastruct/d2");
    assert.equal(r.structuredContent.version, "0.1.33");
  });

  test("MAX_INPUT_KB applies to every tool taking d2_code", async () => {
    const big = "a -> b\n".repeat(200); // 1400 bytes > 1 KB
    const v = await client.callTool({ name: "d2_validate", arguments: { d2_code: big } });
    assert.equal(v.structuredContent.valid, false);
    assert.match(v.structuredContent.errors[0].message, /too large/);
    assert.equal(v.structuredContent.errors[0].line, null);
    for (const name of ["d2_render", "d2_inspect"]) {
      const r = await client.callTool({ name, arguments: { d2_code: big } });
      assert.equal(r.isError, true, name);
      assert.match(r.content[0].text, /too large/, name);
    }
  });

  test("d2_render and d2_inspect work through HTTP", async () => {
    const svg = await client.callTool({ name: "d2_render", arguments: { d2_code: "a -> b" } });
    assert.match(svg.content[0].text, /<svg/);
    const ins = await client.callTool({ name: "d2_inspect", arguments: { d2_code: "a -> b: x" } });
    assert.match(ins.content[0].text, /a -> b : "x"/);
  });

  test("concurrent clients get their own results", async () => {
    const codes = Array.from({ length: 10 }, (_, i) => (i % 2 ? `bad${i} -> {` : `ok${i} -> fine${i}`));
    const clients = await Promise.all(codes.map(() => connect(srv.base)));
    try {
      const results = await Promise.all(
        codes.map((d2_code, i) => clients[i].callTool({ name: "d2_validate", arguments: { d2_code } }))
      );
      results.forEach((r, i) => assert.equal(r.structuredContent.valid, i % 2 === 0, `request ${i}`));
    } finally {
      await Promise.all(clients.map((c) => c.close()));
    }
  });

  test("GET /mcp is 405 in stateless mode", async () => {
    const res = await fetch(`${srv.base}/mcp`);
    assert.equal(res.status, 405);
  });
});

describe("with MCP_TOKEN", () => {
  let srv;
  before(async () => {
    srv = await startServer({ MCP_TOKEN: "correct-horse" });
  });
  after(async () => srv?.close());

  test("invalid token is refused", async () => {
    await assert.rejects(connect(srv.base, "wrong-token"), /401|Unauthorized/);
  });

  test("missing token is refused", async () => {
    await assert.rejects(connect(srv.base), /401|Unauthorized/);
    const res = await fetch(`${srv.base}/mcp`, { method: "POST", body: "{}" });
    assert.equal(res.status, 401);
    assert.match(res.headers.get("www-authenticate") ?? "", /^Bearer/);
  });

  test("valid token is accepted and /health stays open", async () => {
    const client = await connect(srv.base, "correct-horse");
    const r = await client.callTool({ name: "d2_validate", arguments: { d2_code: "a -> b" } });
    assert.deepEqual(r.structuredContent, { valid: true });
    await client.close();
    assert.equal((await fetch(`${srv.base}/health`)).status, 200);
  });
});
