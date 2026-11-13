// [2026-10-21 12:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 ACI (doc 96 F-6/F-7) — a tool's doc only sends the model to tools it really has; brain tools sit in their group.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { businessNumbersHint } from "./owner-tools/request-deep-analysis-tool.js";
import { loadExecutorRegistry } from "../../executors/executor-registry.js";
import { buildToolIndex } from "../tool-router/tool-index.js";
import { toolsOfGroup } from "../tool-router/toolset.js";

describe("PHASE-0.126 ACI boundaries", () => {
  it("F-7: with the harness hidden, the deep-analysis doc points at the business read tools, never at request_harness", () => {
    assert.doesNotMatch(businessNumbersHint(false), /request_harness/);
    assert.match(businessNumbersHint(false), /biz_sales/);
    assert.match(businessNumbersHint(true), /request_harness/);
  });

  it("F-6: journal_find / journal_get / twinsheet_* belong to their group (notebook / ledger), not the pseudo-group 'other'", () => {
    const { executors } = loadExecutorRegistry();
    const keys = ["journal_find", "journal_get", "twinsheet_rows", "twinsheet_aggregate", "notebook_search"];
    const tools = Object.fromEntries(keys.map((k) => [k, { description: k }]));
    const index = buildToolIndex(tools, executors);
    assert.equal(index.find((e) => e.key === "journal_find")?.group, "notebook");
    assert.equal(index.find((e) => e.key === "journal_get")?.group, "notebook");
    assert.equal(index.find((e) => e.key === "twinsheet_rows")?.group, "ledger");
    assert.ok(toolsOfGroup("notebook", keys, index).includes("journal_find"), "more_tools('notebook') offers the ledger reader");
    assert.ok(!toolsOfGroup("other", keys, index).includes("journal_find"));
  });
});
