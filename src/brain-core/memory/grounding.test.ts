import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { groundingOf } from "./grounding.js";

/** PHASE-0.91 R-MEMORY-5-95 M-8c - grounded / not grounded / not judged */
describe("groundingOf", () => {
  it("no knowledge, no data ⇒ not judged", () => {
    assert.deepEqual(groundingOf({}, ["get_datetime", "web_search"]), { grounded: null });
  });
  it("one successful MCP call ⇒ grounded", () => {
    assert.deepEqual(groundingOf({ mcp_calls: [{ tool: "knowledge.search", ms: 120, ok: true, degraded: false }] }), { grounded: true });
  });
  it("knowledge from the cell's own copy, no MCP ⇒ no_mcp_call (the 5/95 violation)", () => {
    assert.deepEqual(groundingOf({ knowledge: { hits: 3, notebooks: {}, retrieve_ms: 5 } }), { grounded: false, reason: "no_mcp_call" });
    assert.deepEqual(groundingOf({ packs_read: [{ kind: "sales", version: "v1", as_of: "x" }] }), { grounded: false, reason: "no_mcp_call" });
    assert.deepEqual(groundingOf({}, ["notebook_search"]), { grounded: false, reason: "no_mcp_call" });
  });
  it("site down ⇒ mcp_unreachable; refused ⇒ mcp_denied", () => {
    assert.deepEqual(groundingOf({ mcp_calls: [{ tool: "sales.summary", ms: 5000, ok: false, degraded: true }] }), { grounded: false, reason: "mcp_unreachable" });
    assert.deepEqual(groundingOf({ mcp_calls: [{ tool: "sales.summary", ms: 40, ok: false, degraded: false }] }), { grounded: false, reason: "mcp_denied" });
  });
});
