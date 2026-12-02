import { test } from "node:test";
import assert from "node:assert/strict";
import { parseD2Errors, formatD2Errors } from "../dist/errors.js";

test("parses the engine's JSON error list into 1-based line/column entries", () => {
  const raw = JSON.stringify([
    { range: "index,0:0:0-0:5:5", errmsg: "index:1:1: connection missing destination" },
    { range: "index,0:5:5-0:6:6", errmsg: "index:1:6: maps must be terminated with }" },
  ]);
  assert.deepEqual(parseD2Errors(raw), [
    { line: 1, column: 1, message: "connection missing destination" },
    { line: 1, column: 6, message: "maps must be terminated with }" },
  ]);
});

test("falls back to the 0-based range when errmsg has no position prefix", () => {
  const raw = JSON.stringify([{ range: "index,4:2:22-4:4:26", errmsg: "something odd" }]);
  assert.deepEqual(parseD2Errors(raw), [{ line: 5, column: 3, message: "something odd" }]);
});

test("non-JSON messages give a single entry with null line/column", () => {
  const raw = "D2 compile timed out after 10000 ms";
  assert.deepEqual(parseD2Errors(raw), [{ line: null, column: null, message: raw }]);
  assert.deepEqual(parseD2Errors("[]"), [{ line: null, column: null, message: "[]" }]);
  assert.deepEqual(parseD2Errors('{"a":1}'), [{ line: null, column: null, message: '{"a":1}' }]);
});

test("formatD2Errors renders a readable list", () => {
  assert.equal(
    formatD2Errors([
      { line: 2, column: 4, message: "boom" },
      { line: null, column: null, message: "timeout" },
    ]),
    "line 2, column 4: boom\ntimeout"
  );
});
