/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-16 06:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S112-B11 — hàng activity/job_done thật vào sổ, và phía đếm cho đúng 3 điểm
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

const TENANT = 73;
const ACC = "acc-73";
let dataDir: string;
let act: typeof import("./record-activity.js");
let pts: typeof import("./activity-day.js");
let db: typeof import("../../db/index.js");
let database: typeof import("../../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "test-secret" });
  act = await import("./record-activity.js");
  pts = await import("./activity-day.js");
  db = await import("../../db/index.js");
  database = await import("../../conversation/database.js");
  (await import("../../tenant/tenant-registry.js")).setTenantOf(ACC, TENANT);
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});
beforeEach(() => {
  delete process.env.ACTIVITY_ROWS;
});

const rows = () => db.getDb().all<Record<string, unknown>>("SELECT * FROM token_ledger WHERE tenant_id = ? ORDER BY seq", [TENANT]);

describe("S112-B11 recordJobDoneActivity", () => {
  it("J1 writes one activity/job_done row by the system actor, 0 tokens; the same run_id again is a duplicate", async () => {
    assert.equal(await act.recordJobDoneActivity({ tenantId: TENANT, accountId: ACC, runId: "run_a1" }), "written");
    assert.equal(await act.recordJobDoneActivity({ tenantId: TENANT, accountId: ACC, runId: "run_a1" }), "duplicate");
    const r = (await rows()).filter((x) => x.activity_code === "job_done");
    assert.equal(r.length, 1);
    assert.equal(r[0]!.entry_kind, "activity");
    assert.equal(r[0]!.actor_role, "system");
    assert.equal(r[0]!.turn_id, "run_a1");
  });

  it("J2 the counting side turns that very row into one 'automation' job worth 3 points", async () => {
    await act.recordJobDoneActivity({ tenantId: TENANT, accountId: ACC, runId: "run_a2" });
    const mine = (await rows()).filter((x) => x.turn_id === "run_a2");
    const jobs = pts.buildJobs(mine as never);
    assert.deepEqual(jobs, [{ turnId: "run_a2", status: "done", outcomes: ["automation"], points: 3 }]);
  });

  it("J3 off switch, tenant 0 and an empty run id write nothing", async () => {
    const n = (await rows()).length;
    process.env.ACTIVITY_ROWS = "off";
    assert.equal(await act.recordJobDoneActivity({ tenantId: TENANT, accountId: ACC, runId: "run_a3" }), "skipped");
    delete process.env.ACTIVITY_ROWS;
    assert.equal(await act.recordJobDoneActivity({ tenantId: 0, accountId: ACC, runId: "run_a3" }), "skipped");
    assert.equal(await act.recordJobDoneActivity({ tenantId: TENANT, accountId: ACC, runId: "" }), "skipped");
    assert.equal((await rows()).length, n);
  });
});
