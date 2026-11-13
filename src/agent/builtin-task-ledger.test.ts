/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-16 03:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-B4 — tool "việc" dựng sẵn không tự ghi sổ ⇒ vòng agent ghi MỘT hàng sổ
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import { ToolLoopGuard } from "./tool-loop-guard.js";

const TENANT = 72;
const ACC = "acc-72";
let dataDir: string;
let db: typeof import("../db/index.js");
let database: typeof import("../conversation/database.js");
let U: typeof import("../brain-core/usage/tool-usage.js");
let reg: typeof import("../brain-core/activity/meter-registry.js");
let obs: typeof import("./agent-step-observer.js");

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "test-secret" });
  db = await import("../db/index.js");
  database = await import("../conversation/database.js");
  U = await import("../brain-core/usage/tool-usage.js");
  reg = await import("../brain-core/activity/meter-registry.js");
  obs = await import("./agent-step-observer.js");
  (await import("../tenant/tenant-registry.js")).setTenantOf(ACC, TENANT);
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("PHASE-0.116 S116-B4", () => {
  it("B1 recordBuiltinTaskRun: ok = 1 đơn vị loại task; lỗi = 0 đơn vị; không có event Hub", async () => {
    await U.recordBuiltinTaskRun({ tenantId: TENANT, accountId: ACC, traceId: "t1", index: 0, tool: "schedule_task", ok: true });
    await U.recordBuiltinTaskRun({ tenantId: TENANT, accountId: ACC, traceId: "t1", index: 1, tool: "send_file", ok: false });
    const rows = await db.getDb().all<Record<string, unknown>>("SELECT * FROM token_ledger WHERE tenant_id = ? ORDER BY seq", [TENANT]);
    assert.equal(rows.length, 2);
    assert.equal(rows[0]!.tool, "schedule_task");
    assert.equal(rows[0]!.tool_kind, "builtin");
    assert.equal(rows[0]!.activity_class, "task");
    assert.equal(Number(rows[0]!.units_e4), 10_000);
    assert.equal(rows[1]!.is_error, 1);
    assert.equal(Number(rows[1]!.units_e4), 0);
  });

  it("B2 tenant 0 (chủ cell) không ghi", async () => {
    await U.recordBuiltinTaskRun({ tenantId: 0, accountId: ACC, traceId: "t2", index: 0, tool: "schedule_task", ok: true });
    const n = await db.getDb().get<{ c: number }>("SELECT COUNT(*) AS c FROM token_ledger WHERE tenant_id = 0");
    assert.equal(Number(n?.c ?? 0), 0);
  });

  it("B3 observer: tool chạy xong ⇒ onToolRun(ok); kết quả lỗi và tool-error ⇒ ok=false; callback ném không phá step", () => {
    const guard = new ToolLoopGuard({ canhBao: 99, chanLoiGiongHet: 99, chanCungToolLoi: 99, chanKhongTienTrien: 99 } as never, () => false);
    const runs: Array<[string, boolean]> = [];
    const quanSat = obs.taoQuanSatStep({ guard, trace: [], layLanChay: () => 1, onToolRun: (r) => { runs.push([r.tool, r.ok]); if (r.tool === "boom") throw new Error("x"); } });
    assert.doesNotThrow(() =>
      quanSat({
        toolResults: [
          { toolName: "schedule_task", input: {}, output: "ok" },
          { toolName: "boom", input: {}, output: "ok" },
        ],
        content: [{ type: "tool-error", toolName: "send_file", input: {}, error: new Error("hỏng") }],
      }),
    );
    assert.deepEqual(runs, [["schedule_task", true], ["boom", true], ["send_file", false]]);
  });

  it("B4 bất biến: mọi tool trong TASK_TOOLS hoặc tự đo hoặc nằm trong tập observer, và hai tập không giao nhau", () => {
    const selfMetered = new Set(["create_image", "create_music", "create_video", "create_voice", "create_photo_video", "order.place", "wp.landing.draft", "wp.page.publish"]); // [2026-10-17 01:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B3: hai tool site tự ghi qua recordMcpCall
    for (const t of reg.TASK_TOOLS) assert.ok(selfMetered.has(t) || reg.OBSERVER_RECORDED_TASK_TOOLS.has(t), `${t} không ai ghi sổ`);
    for (const t of reg.OBSERVER_RECORDED_TASK_TOOLS) {
      assert.ok(reg.TASK_TOOLS.has(t), `${t} không phải tool việc`);
      assert.ok(!selfMetered.has(t), `${t} bị ghi hai lần`);
    }
  });
});
