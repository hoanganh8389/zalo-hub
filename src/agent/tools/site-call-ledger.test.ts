/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-16 03:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-B5/B6 — tool gọi site thẳng (place_order, send_order_payment, profile_*) để lại MỘT hàng sổ; "đơn hàng" = 10 điểm
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import type { TurnAxis } from "../turn-axis.js";

const TENANT = 71;
const ACC = "acc-71";
let dataDir: string;
let L: typeof import("./site-call-ledger.js");
let db: typeof import("../../db/index.js");
let registry: typeof import("../../tenant/tenant-registry.js");
let database: typeof import("../../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "test-secret" });
  L = await import("./site-call-ledger.js");
  db = await import("../../db/index.js");
  registry = await import("../../tenant/tenant-registry.js");
  database = await import("../../conversation/database.js");
  registry.setTenantOf(ACC, TENANT);
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

const axisOf = (traceId: string): TurnAxis => ({ tenantId: TENANT, accountId: ACC, traceId, mcpCalls: [] }) as unknown as TurnAxis;
const okResult = { ok: true, status: 200, result: { structuredContent: { success: true, data: { status: "done" } } } } as never;
const errResult = { ok: false, kind: "network", code: "transport_error", status: 0, message: "x", hint: "" } as never;

/** hàng sổ ghi ở nền (import động): chờ tối đa 3 giây */
async function rowOf(tool: string, since: number): Promise<Record<string, unknown> | null> {
  for (let i = 0; i < 60; i++) {
    const r = await db.getDb().get<Record<string, unknown>>("SELECT * FROM token_ledger WHERE tenant_id = ? AND tool = ? AND seq > ? ORDER BY seq DESC LIMIT 1", [TENANT, tool, since]);
    if (r) return r;
    await new Promise((res) => setTimeout(res, 50));
  }
  return null;
}
const lastSeq = async (): Promise<number> => Number((await db.getDb().get<{ s: number | null }>("SELECT MAX(seq) AS s FROM token_ledger WHERE tenant_id = ?", [TENANT]))?.s ?? 0);

describe("PHASE-0.116 S116-B5/B6 — recordSiteCall", () => {
  it("L1 đặt đơn thật thành công = một hàng sổ `order.place`, loại task, 1 đơn vị, không lỗi", async () => {
    const since = await lastSeq();
    const axis = axisOf("zh-71-l1");
    L.recordSiteCall(axis, "order.place", okResult, Date.now() - 40, true);
    assert.deepEqual(axis.mcpCalls?.map((c) => [c.tool, c.ok]), [["order.place", true]], "chứng cứ lượt cũng có");
    const r = await rowOf("order.place", since);
    assert.ok(r, "có hàng sổ");
    assert.equal(r.entry_kind, "tool");
    assert.equal(r.tool_kind, "mcp");
    assert.equal(r.activity_class, "task");
    assert.equal(r.is_error, 0);
    assert.equal(Number(r.units_e4), 10_000);
  });

  it("L2 lần đặt hỏng (site không đạt `done`) vẫn ghi một hàng, nhưng là lỗi và 0 đơn vị: không có điểm", async () => {
    const since = await lastSeq();
    L.recordSiteCall(axisOf("zh-71-l2"), "order.place", errResult, Date.now(), false);
    const r = await rowOf("order.place", since);
    assert.ok(r);
    assert.equal(r.is_error, 1);
    assert.equal(Number(r.units_e4), 0);
  });

  it("L3 bản xem trước dùng tên riêng và KHÔNG là việc (chưa ghi gì lên site)", async () => {
    const since = await lastSeq();
    L.recordSiteCall(axisOf("zh-71-l3"), "order.place.preview", okResult, Date.now());
    const r = await rowOf("order.place.preview", since);
    assert.ok(r);
    assert.notEqual(r.activity_class, "task");
  });

  it("L4 đọc thông tin thanh toán và hồ sơ Guru cũng có hàng sổ (loại không phải việc)", async () => {
    const since = await lastSeq();
    L.recordSiteCall(axisOf("zh-71-l4"), "order.pay_info", okResult, Date.now());
    L.recordSiteCall(axisOf("zh-71-l4b"), "profile.list", okResult, Date.now());
    const a = await rowOf("order.pay_info", since);
    const b = await rowOf("profile.list", since);
    assert.ok(a && b);
    assert.notEqual(a.activity_class, "task");
    assert.notEqual(b.activity_class, "task");
  });

  it("L5 không có trục lượt ⇒ không ghi, không ném", async () => {
    const since = await lastSeq();
    assert.doesNotThrow(() => L.recordSiteCall(undefined, "order.place", okResult, Date.now(), true));
    await new Promise((res) => setTimeout(res, 150));
    assert.equal(await lastSeq(), since);
  });

  it("L6 nhãn và điểm: order.place = việc \"đơn hàng\" 10 điểm; xem trước thì không", async () => {
    const reg = await import("../../brain-core/activity/meter-registry.js");
    const day = await import("../../brain-core/activity/activity-day.js");
    const pts = await import("../../brain-core/activity/job-points.js");
    assert.equal(reg.activityClassOfTool("order.place"), "task");
    assert.equal(reg.activityClassOfTool("order.place.preview"), "none");
    assert.equal(day.taskLabelOf("order.place"), "đơn hàng");
    assert.equal(pts.taskPointsOf(day.taskLabelOf("order.place")), 10);
  });
});
