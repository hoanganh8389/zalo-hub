// [2026-10-28 06:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B7 — lệnh chat dừng / tiếp / huỷ BC-…: lõi thuần, không DB.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { BroadcastRun } from "../../broadcast/broadcast-run-store.js";
import { runBroadcastControlCommand, type BroadcastControlDeps } from "./broadcast-control-tool.js";

function run(over: Partial<BroadcastRun> = {}): BroadcastRun {
  return {
    runRef: "BR-aaaaaaaaaa", tenantId: 7, accountId: "acc1", broadcastRef: "BC-2f81a0", rev: 1, jobId: "JB-1", ownerUserRef: "u", origin: "now", control: "run", state: "running",
    stopCode: "", title: "Bảng giá", scheduledFor: null, reportThreadId: "", counts: { total: 100, ok: 40, failed: 0, skipped: 0, pending: 60 }, pack: null,
    createdAt: "", updatedAt: "", startedAt: null, endedAt: null, ...over,
  };
}

function deps(runs: BroadcastRun[], calls: { runRef: string; op: string }[] = []): BroadcastControlDeps {
  return {
    listOpen: async (tenantId, ref) => runs.filter((r) => r.tenantId === tenantId && r.broadcastRef === ref),
    control: async (runRef, op) => {
      calls.push({ runRef, op });
      return { ok: true, run: runs.find((r) => r.runRef === runRef)! };
    },
  };
}

const SCOPE = { tenantId: 7, accountId: "acc1" };

describe("broadcast_control - lệnh chat của chủ", () => {
  it("dừng: đặt cờ pause cho lần đang chạy, câu nói thật số đã gửi và độ trễ tối đa một lần gửi", async () => {
    const calls: { runRef: string; op: string }[] = [];
    const r = await runBroadcastControlCommand(SCOPE, { broadcast_ref: "BC-2f81a0", op: "pause" }, deps([run()], calls));
    assert.equal(r.ok, true);
    assert.deepEqual(calls, [{ runRef: "BR-aaaaaaaaaa", op: "pause" }]);
    assert.match(r.message, /tối đa một lần gửi đang bay/);
    assert.match(r.message, /40\/100/);
  });

  it("nhận mã viết hoa / có khoảng trắng", async () => {
    const calls: { runRef: string; op: string }[] = [];
    const r = await runBroadcastControlCommand(SCOPE, { broadcast_ref: "  bc-2F81A0 ", op: "cancel" }, deps([run()], calls));
    assert.equal(r.ok, true);
    assert.equal(calls[0]?.op, "cancel");
    assert.match(r.message, /không thu hồi được/);
  });

  it("tiếp: chỉ đụng lần đang tạm dừng; lần đang chạy ⇒ nói thật, không gọi control", async () => {
    const calls: { runRef: string; op: string }[] = [];
    const running = await runBroadcastControlCommand(SCOPE, { broadcast_ref: "BC-2f81a0", op: "resume" }, deps([run()], calls));
    assert.equal(running.ok, false);
    assert.match(running.message, /đang chạy/);
    assert.equal(calls.length, 0);
    const paused = await runBroadcastControlCommand(SCOPE, { broadcast_ref: "BC-2f81a0", op: "resume" }, deps([run({ state: "paused", control: "pause" })], calls));
    assert.equal(paused.ok, true);
    assert.deepEqual(calls, [{ runRef: "BR-aaaaaaaaaa", op: "resume" }]);
  });

  it("không có lần chạy mở (đã xong / sai mã) ⇒ lỗi thật, không đoán", async () => {
    const r = await runBroadcastControlCommand(SCOPE, { broadcast_ref: "BC-2f81a0", op: "pause" }, deps([]));
    assert.equal(r.ok, false);
    assert.match(r.message, /Không có lần gửi nào/);
  });

  it("chiến dịch của SỐ KHÁC hoặc tenant khác không bao giờ bị đụng", async () => {
    const calls: { runRef: string; op: string }[] = [];
    const other = [run({ accountId: "acc2" }), run({ tenantId: 8, runRef: "BR-bbbbbbbbbb" })];
    const r = await runBroadcastControlCommand(SCOPE, { broadcast_ref: "BC-2f81a0", op: "cancel" }, deps(other, calls));
    assert.equal(r.ok, false);
    assert.equal(calls.length, 0);
  });

  it("mã sai dạng ⇒ không tra DB", async () => {
    let listed = 0;
    const d: BroadcastControlDeps = { listOpen: async () => (listed++, []), control: async () => ({ ok: false, code: "not_found", message: "x" }) };
    for (const bad of ["BC-zz", "2f81a0", "XX-2f81a0", "BC-2f81a0'; DROP"]) {
      const r = await runBroadcastControlCommand(SCOPE, { broadcast_ref: bad, op: "pause" }, d);
      assert.equal(r.ok, false, bad);
    }
    assert.equal(listed, 0);
  });

  it("control báo lỗi ở mọi lần ⇒ ok=false kèm lý do", async () => {
    const d: BroadcastControlDeps = { listOpen: async () => [run()], control: async () => ({ ok: false, code: "invalid_state", message: "Lần chạy đã xong" }) };
    const r = await runBroadcastControlCommand(SCOPE, { broadcast_ref: "BC-2f81a0", op: "pause" }, d);
    assert.equal(r.ok, false);
    assert.match(r.message, /Lần chạy đã xong/);
  });

  it("list: liệt kê lần chưa xong của CHÍNH số này (mã · tên · đếm · trạng thái), không UID; số khác / tenant khác không lộ", async () => {
    const all = [run({ state: "paused", title: "Bảng giá tuần" }), run({ runRef: "BR-cccccccccc", broadcastRef: "BC-aa11bb", accountId: "acc2" }), run({ runRef: "BR-dddddddddd", broadcastRef: "BC-cc22dd", tenantId: 8 })];
    const d: BroadcastControlDeps = { ...deps(all), listOpenOfAccount: async () => all };
    const r = await runBroadcastControlCommand(SCOPE, { op: "list" }, d);
    assert.equal(r.ok, true);
    assert.equal(r.runs, 1);
    assert.match(r.message, /BC-2f81a0 "Bảng giá tuần" · đang tạm dừng · đã gửi 40\/100/);
    assert.doesNotMatch(r.message, /BC-aa11bb|BC-cc22dd/);
  });

  it("list khi không có gì ⇒ nói thật; pause thiếu mã ⇒ chỉ đường dùng list, không đoán", async () => {
    const d: BroadcastControlDeps = { ...deps([]), listOpenOfAccount: async () => [] };
    const l = await runBroadcastControlCommand(SCOPE, { op: "list" }, d);
    assert.equal(l.ok, true);
    assert.match(l.message, /không có lần gửi thông báo nào/);
    const p = await runBroadcastControlCommand(SCOPE, { op: "pause" }, d);
    assert.equal(p.ok, false);
    assert.match(p.message, /op=list/);
  });
});
