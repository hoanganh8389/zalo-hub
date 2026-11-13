// [2026-10-18 08:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-MX / Q117-MX-1 — a person's `off[]` executors drop their cell tools from the reply-turn schema
import { test } from "node:test";
import assert from "node:assert/strict";
import { listAvailableTools } from "../../agent/tools/tool-registry.js";
import { loadExecutorRegistry } from "../../executors/executor-registry.js";

test("personToolsOff removes exactly those tool keys from the schema", () => {
	const withTools = loadExecutorRegistry().executors.find((e) => e.cell_tools.length > 0);
	if (!withTools) return; // registry without cell tools: nothing to prove
	const key = withTools.cell_tools[0];
	const scope = { agent: { disabledTools: [] }, account: { disabledTools: [], tenantId: 0 } } as never;
	const axisBase = { role: "owner", modes: [], capture: false } as never;
	const before = listAvailableTools(scope, { axis: axisBase }).map((d) => d.key);
	const after = listAvailableTools(scope, { axis: { ...(axisBase as object), personToolsOff: [key] } as never }).map((d) => d.key);
	assert.ok(!after.includes(key));
	assert.equal(before.filter((k) => k !== key).length, after.length);
});
