import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { s128Dir } from "../../contracts/checksum.js";
import { gateReportProblems, gateReportSchema, runGates, type GateReport } from "./gate/gate-engine.js";
import { planV2Schema } from "./quest-contracts.js";
import { bridgeLogSchema } from "./bridge.js";
import { agentTaskSchema } from "./quest-chain.js";
import { stepOutputV2Schema } from "./step-output-v2.js";
import { finalOutputSchema } from "./final-output.js";
import { WORKERS, workerRegistryProblems, type WorkerDef } from "./worker-registry.js";

// [2026-10-22 01:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-D3 — every W1/W2 fixture of contracts/fixtures/s128/ parses with the code's own schema, every invalid case is refused,
// and the code still builds the same bytes (gate-report from runGates, worker-registry from WORKERS) — a change of the code that changes a contract shows here.

type Invalid = { why: string; base: number; patch: Record<string, unknown>; code: string };
type Fixture = { contract: string; notes: string; valid: unknown[]; invalid: Invalid[] };
const load = (f: string): Fixture => JSON.parse(fs.readFileSync(path.join(s128Dir(), f), "utf8")) as Fixture;
function applyPatch(base: unknown, patch: Record<string, unknown>): Record<string, unknown> {
  const out = structuredClone(base) as Record<string, unknown>;
  for (const [p, v] of Object.entries(patch)) {
    const keys = p.split(".");
    let o = out;
    for (const k of keys.slice(0, -1)) o = (o[k] ??= {}) as Record<string, unknown>;
    o[keys[keys.length - 1]!] = v;
  }
  return out;
}
const SCHEMAS = [
  ["gate-report.v1.json", "gate-report@1.0.0", gateReportSchema],
  ["plan.v2.json", "plan@2.0.0", planV2Schema],
  ["bridge-log.v1.json", "bridge-log@1.0.0", bridgeLogSchema],
  ["agent-task.v1.json", "agent-task@1.0.0", agentTaskSchema],
  ["step-output.v2.json", "step-output@2.0.0", stepOutputV2Schema],
  ["final-output.v1.json", "final-output@1.0.0", finalOutputSchema],
] as const;

describe("PHASE-0.128 s128 fixtures (W1/W2 contracts)", () => {
  for (const [file, contract, schema] of SCHEMAS) {
    it(`${contract}: valid examples parse, invalid ones are refused`, () => {
      const f = load(file);
      assert.equal(f.contract, contract);
      for (const e of f.valid) assert.equal(schema.safeParse(e).success, true, JSON.stringify(schema.safeParse(e).error?.issues?.slice(0, 2)));
      for (const c of f.invalid) assert.equal(schema.safeParse(applyPatch(f.valid[c.base], c.patch)).success, false, c.why);
    });
  }

  it("gate-report@1: the fixture reports keep their own law, and runGates still builds the clean one byte for byte", async () => {
    const f = load("gate-report.v1.json");
    for (const r of f.valid) assert.deepEqual(gateReportProblems(r as GateReport), []);
    const again = await runGates({ jobId: "job_mvj6kyr82529e1fa0658", stepId: "ghi_so", attempt: 1, role: "ledger", schemaId: "ledger.write.v1", summary: "Đã ghi 1 dòng thu 2 triệu", data: { row: "22/10 · thu · 2.000.000 · khách demo B", journal_id: 9812, entry: { ngay: "2026-10-22", loai: "thu", so_tien: "2 triệu", doi_tuong: "Khách demo B" } }, family: null, priorFamily: null, evidenceRefs: [], files: [], toolsOk: ["book_record"], toolsFailed: [], toolOutputs: ["ok"], allow: ["book_record"], risk: "R1", product: false, now: new Date("2026-10-22T05:00:00Z") });
    assert.deepEqual(JSON.parse(JSON.stringify(again)), f.valid[0]);
  });

  it("worker-registry@1: the fixture IS the code's registry; a worker without a benefit is caught", () => {
    const f = load("worker-registry.v1.json");
    assert.equal(f.contract, "worker-registry@1.0.0");
    const v = f.valid[0] as { workers: WorkerDef[] };
    assert.deepEqual(v.workers, JSON.parse(JSON.stringify(WORKERS)));
    assert.deepEqual(workerRegistryProblems(v.workers), []);
    for (const c of f.invalid) assert.ok(workerRegistryProblems((applyPatch(v, c.patch) as { workers: WorkerDef[] }).workers).some((p) => p.endsWith(c.code)), c.why);
  });
});
