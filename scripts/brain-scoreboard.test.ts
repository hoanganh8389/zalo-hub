// [2026-10-18 02:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 R-BCB-16 — scoreboard: đo được, và tụt thì đỏ
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { agenticOf, measure, regressions, type Metric } from "./brain-scoreboard.js";

describe("R-BCB-16 brain scoreboard", () => {
  it("measures the real tree: every metric present, counts sane", () => {
    const ms = measure();
    const by = Object.fromEntries(ms.map((m) => [m.id, m.value]));
    for (const id of ["test_files", "contract_sets", "executors", "catalog_tools", "eval_cases", "real_payloads"]) assert.ok(id in by, id);
    assert.ok(by.executors! >= by.executors_verified!);
    assert.ok(by.catalog_tools! >= by.tools_without_executor!);
    assert.ok(by.real_payloads! >= 1, "R-BCB-15 folder is counted");
  });

  it("a drop in an 'up' metric or a rise in a 'down' metric is a regression; 'info' never is", () => {
    const m = (id: string, value: number, direction: Metric["direction"]): Metric => ({ id, label: id, value, direction, how: "" });
    assert.deepEqual(regressions([m("a", 5, "up"), m("b", 3, "down"), m("c", 0, "info")], { a: 5, b: 3, c: 9 }), []);
    assert.equal(regressions([m("a", 4, "up")], { a: 5 }).length, 1);
    assert.equal(regressions([m("b", 4, "down")], { b: 3 }).length, 1);
    assert.deepEqual(regressions([m("new", 1, "up")], {}), [], "a new metric has no baseline yet");
  });

  // [2026-10-21 09:22 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B9 — the agentic block: a "has code" flag needs its tagged test
  it("agentic block: counts flags / drop gates / gate codes / s127 fixtures; a true flag without its @scoreboard test is counted", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "sb-"));
    const put = (rel: string, body: string) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), body); };
    put("src/ops/ops-level.ts", ["export const AGENTIC_STATIC: AgenticStatic = {", "  quest_runner: true,", "  replan_handled: true,", "  review_fail_closed: false,", "};", ""].join("\n"));
    put("src/agent/tools/tool-registry.ts", 'export const TOOL_DROP_GATES = ["deny", "mode"] as const;');
    put("src/jobs/quest-chain.ts", ["export function gateOfStep(i) {", '  out.push("data_missing");', '  out.push("count_mismatch");', "}", ""].join("\n"));
    put("contracts/fixtures/s127/CHECKSUMS.json", JSON.stringify({ files: { "a.json": "x", "b.json": "y" } }));
    put("src/brain-core/usage/orch-kind.ts", "export const ORCH_SIDE_KINDS = [\"router\", \"plan\"] as const;");
    put("src/x.test.ts", "// no tag");
    const r = (...p: string[]) => path.join(root, ...p);
    const a = agenticOf(r, [path.join(root, "src/x.test.ts")]);
    assert.deepEqual(a, { flagsTrue: 2, dropGates: 2, gateCodes: 2, s127: 2, orchKinds: 2, untested: 1 });
    put("src/y.test.ts", "// @score" + "board:replan_handled"); // split so the REAL scan of this file does not count it as a tag
    assert.equal(agenticOf(r, [path.join(root, "src/y.test.ts")]).untested, 0);
    fs.rmSync(root, { recursive: true, force: true });
  });
});
