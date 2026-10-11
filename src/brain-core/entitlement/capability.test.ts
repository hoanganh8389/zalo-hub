import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { s85Body } from "../s85-fixture.js";
import { decideCapability, TENANT_UNAVAILABLE_TOOLS } from "./capability.js";
import { tenantSnapshotSchema, type TenantSnapshot } from "./schema.js";

const NOW = new Date("2026-09-30T09:00:00Z");

function snapV11(patch: Record<string, unknown> = {}): TenantSnapshot {
  return tenantSnapshotSchema.parse({ ...s85Body<Record<string, unknown>>("tenant-snapshot.v11"), ...patch });
}

/** Snapshot 1.0 hợp lệ (không có `capabilities`) - mô phỏng Hub cũ chưa nâng cấp lên C85-1 */
function snapV10(patch: Record<string, unknown> = {}): TenantSnapshot {
  const v11 = s85Body<Record<string, unknown>>("tenant-snapshot.v11");
  const { capabilities, currency, tz, ...rest } = v11;
  return tenantSnapshotSchema.parse({ ...rest, contract: "bizcity-provider-plane/1.0", ...patch });
}

describe("decideCapability (Z2, S85-A2)", () => {
  it("snapshot null ⇒ snapshot_missing", () => {
    const r = decideCapability(null, "create_image", NOW);
    assert.deepEqual(r, { ok: false, reason: "snapshot_missing" });
  });

  it("hết hạn ⇒ snapshot_expired", () => {
    const past = new Date(Date.parse(snapV11().expires_at) + 1000);
    const r = decideCapability(snapV11(), "create_image", past);
    assert.deepEqual(r, { ok: false, reason: "snapshot_expired" });
  });

  it("ngân sách cạn (budget.state=exhausted) ⇒ budget_exhausted, kể cả tool được phép theo gói", () => {
    const r = decideCapability(snapV11({ budget: { state: "exhausted", remaining_usd: 0 } }), "create_image", NOW);
    assert.deepEqual(r, { ok: false, reason: "budget_exhausted" });
  });

  it("1.0 không có capabilities + create_image ⇒ chặn (fallback danh sách cứng cũ)", () => {
    const r = decideCapability(snapV10(), "create_image", NOW);
    assert.deepEqual(r, { ok: false, reason: "plan_excludes_tool" });
    assert.ok(TENANT_UNAVAILABLE_TOOLS.includes("create_image"));
  });

  it("1.0 + web_fetch ⇒ cho (tool chưa từng nằm trong danh sách cứng cũ)", () => {
    const r = decideCapability(snapV10(), "web_fetch", NOW);
    assert.deepEqual(r, { ok: true, cap: null });
  });

  it("1.1 create_image.allowed=false ⇒ plan_excludes_tool", () => {
    const snap = snapV11();
    snap.capabilities!.create_image = { allowed: false, reason: "plan_excludes_tool" };
    const r = decideCapability(snap, "create_image", NOW);
    assert.deepEqual(r, { ok: false, reason: "plan_excludes_tool" });
  });

  it("1.1 thiếu tool trong capabilities ⇒ plan_excludes_tool (fail closed)", () => {
    const snap = snapV11();
    delete snap.capabilities!.create_music;
    const r = decideCapability(snap, "create_music", NOW);
    assert.deepEqual(r, { ok: false, reason: "plan_excludes_tool" });
  });

  it("1.1 allowed ⇒ ok, trả về đúng cap (per_day/per_thread_day)", () => {
    const r = decideCapability(snapV11(), "create_image", NOW);
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.cap?.allowed, true);
      assert.equal(r.cap?.per_day, 20);
      assert.equal(r.cap?.per_thread_day, 3);
    }
  });

  it("6 tool search_* miễn phí gộp về search_free - 1.1 search_free.allowed=false chặn cả 6", () => {
    const snap = snapV11();
    snap.capabilities!.search_free = { allowed: false, reason: "plan_excludes_tool" };
    for (const t of ["search_arxiv", "search_scholar", "search_github", "search_stackexchange", "search_hackernews", "search_wikipedia"]) {
      assert.deepEqual(decideCapability(snap, t, NOW), { ok: false, reason: "plan_excludes_tool" }, t);
    }
  });

  it("tool không có trong bảng capability (vd schedule_task, save_memory) ⇒ không bị chặn theo gói dù 1.1", () => {
    assert.deepEqual(decideCapability(snapV11(), "schedule_task", NOW), { ok: true, cap: null });
    assert.deepEqual(decideCapability(snapV11(), "save_memory", NOW), { ok: true, cap: null });
  });
});
