/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-16 07:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L2 — hàng sổ cho bước LLM / ảnh của kịch bản, ghi ở cell sau khi bàn giao
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

const TENANT = 74;
const ACC = "acc-74";
let dataDir: string;
let L: typeof import("./job-step-ledger.js");
let db: typeof import("../db/index.js");
let database: typeof import("../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "test-secret" });
  L = await import("./job-step-ledger.js");
  db = await import("../db/index.js");
  database = await import("../conversation/database.js");
  (await import("../tenant/tenant-registry.js")).setTenantOf(ACC, TENANT);
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});
beforeEach(() => {
  delete process.env.LEDGER_TASK_RUNS;
});

const rows = () => db.getDb().all<Record<string, unknown>>("SELECT tool, units_e4, is_error, turn_id, step_no, tool_kind FROM token_ledger WHERE tenant_id = ? AND entry_kind = 'tool' ORDER BY seq", [TENANT]);
const STEPS = [
  { step: 1, block: "trigger.cell_request", status: "done" },
  { step: 2, block: "action.generate_content", status: "done" },
  { step: 3, block: "action.generate_image", status: "failed" },
  { step: 4, block: "action.return_to_cell", status: "done" },
];

describe("S116-L2 recordJobStepRows", () => {
  it("L1 only LLM / image blocks leave a row: 2 of 4 steps; done = 1 unit, failed = 0 unit + error", async () => {
    assert.equal(await L.recordJobStepRows({ tenantId: TENANT, accountId: ACC, runId: "cj.9.1", steps: STEPS }), 2);
    const r = await rows();
    assert.deepEqual(r.map((x) => [x.tool, Number(x.units_e4), x.is_error, x.turn_id, x.step_no, x.tool_kind]), [
      ["automation.content.generate", 10_000, 0, "cj.9.1", 2, "builtin"],
      ["automation.image.generate", 0, 1, "cj.9.1", 3, "builtin"],
    ]);
  });

  it("L2 the same run delivered twice does not count twice", async () => {
    const before = (await rows()).length;
    await L.recordJobStepRows({ tenantId: TENANT, accountId: ACC, runId: "cj.9.1", steps: STEPS });
    assert.equal((await rows()).length, before);
  });

  it("L3 no steps, tenant 0, empty run id, or LEDGER_TASK_RUNS=off ⇒ nothing", async () => {
    assert.equal(await L.recordJobStepRows({ tenantId: TENANT, accountId: ACC, runId: "cj.9.2", steps: undefined }), 0);
    assert.equal(await L.recordJobStepRows({ tenantId: 0, accountId: ACC, runId: "cj.9.2", steps: STEPS }), 0);
    assert.equal(await L.recordJobStepRows({ tenantId: TENANT, accountId: ACC, runId: "", steps: STEPS }), 0);
    process.env.LEDGER_TASK_RUNS = "off";
    assert.equal(await L.recordJobStepRows({ tenantId: TENANT, accountId: ACC, runId: "cj.9.2", steps: STEPS }), 0);
  });

  it("L4 every mapped executor id has the <connector>.<object>.<verb> shape", () => {
    for (const id of Object.values(L.LEDGER_STEP_BLOCKS)) assert.match(id, /^[a-z_]+(\.[a-z_]+){1,3}$/);
  });
});
