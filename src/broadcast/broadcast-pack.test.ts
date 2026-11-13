import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { broadcastPackSchema, fillBroadcastVariant, pickVariant } from "./broadcast-pack.js";

/** PHASE-0.146 T146-pack — hợp đồng `group-broadcast@1` (thuần, không DB). */
// [2026-10-28 02:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B1

function pack(over: Record<string, unknown> = {}) {
  return {
    contract: "group-broadcast@1",
    broadcastRef: "BC-2f81a0",
    rev: 1,
    accountId: "100001",
    variants: ["Chào {ten_nhom}"],
    attachments: [],
    recipients: [{ threadId: "900000000000000001", kind: "group", display: "Cổ phiếu Uptrend 2" }],
    ...over,
  };
}

describe("group-broadcast@1 (hợp đồng)", () => {
  it("gói hợp lệ parse được; thiếu contract/biến thể rỗng/sai mã chiến dịch ⇒ từ chối", () => {
    assert.equal(broadcastPackSchema.safeParse(pack()).success, true);
    assert.equal(broadcastPackSchema.safeParse(pack({ contract: "group-broadcast@2" })).success, false);
    assert.equal(broadcastPackSchema.safeParse(pack({ variants: [] })).success, false);
    assert.equal(broadcastPackSchema.safeParse(pack({ variants: ["a", "b", "c", "d"] })).success, false, "tối đa 3 biến thể");
    assert.equal(broadcastPackSchema.safeParse(pack({ broadcastRef: "khong-dung-dang" })).success, false);
    assert.equal(broadcastPackSchema.safeParse(pack({ recipients: [] })).success, false, "ít nhất 1 người nhận");
  });

  it("tệp đính kèm: tối đa 5, mỗi tệp có url/mime/size/name", () => {
    const att = { url: "https://site.example/a.jpg", mime: "image/jpeg", size: 1000, name: "a.jpg" };
    assert.equal(broadcastPackSchema.safeParse(pack({ attachments: [att] })).success, true);
    assert.equal(broadcastPackSchema.safeParse(pack({ attachments: Array(6).fill(att) })).success, false);
    assert.equal(broadcastPackSchema.safeParse(pack({ attachments: [{ ...att, url: "khong-phai-url" }] })).success, false);
  });

  it("fillBroadcastVariant: {ten_nhom}/{ten_khach} chỉ thay đúng loại người nhận, không đụng chữ khác", () => {
    assert.equal(fillBroadcastVariant("Chào {ten_nhom}!", { kind: "group", display: "Hội Trade" }), "Chào Hội Trade!");
    assert.equal(fillBroadcastVariant("Chào {ten_nhom}!", { kind: "user", display: "Lan" }), "Chào !", "nhóm template cho khách cá nhân ⇒ rỗng, không lộ tên nhóm khác");
    assert.equal(fillBroadcastVariant("Chào {ten_khach} ạ", { kind: "user", display: "Lan" }), "Chào Lan ạ");
    assert.equal(fillBroadcastVariant("Không có biến gì", { kind: "group", display: "X" }), "Không có biến gì");
  });

  it("pickVariant: xoay vòng theo VỊ TRÍ, ổn định (cùng vị trí ⇒ cùng biến thể)", () => {
    const v = ["A", "B", "C"];
    assert.equal(pickVariant(v, 0), "A");
    assert.equal(pickVariant(v, 1), "B");
    assert.equal(pickVariant(v, 3), "A");
    assert.equal(pickVariant(v, 4), "B");
    assert.equal(pickVariant(["chỉ một"], 7), "chỉ một");
  });
});

// [2026-10-28 07:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B3 — dạng dây (doc 21 §3) ⇒ gói nội bộ; run_ref; câu tin báo chủ không lộ uid
describe("PHASE-0.146 group-broadcast@1 dạng dây", () => {
  const wire = {
    contract: "group-broadcast@1",
    broadcast_ref: "BC-2f81a0",
    rev: 3,
    account_ref: 100001,
    title: "Bảng giá tuần",
    variants: ["Chào {ten_nhom}"],
    attachments: [{ url: "https://site.example/a.jpg", mime: "image/jpeg", size: 10, name: "a.jpg", sha256: "a".repeat(64) }],
    recipients: [{ thread_id: "8812000000000001", kind: "group", display: "Uptrend 2", conv_ref: 1234 }, { thread_id: 5521, kind: "user", display: "Chị Lan" }],
    quiet_hours: { from: "21:00", to: "07:00", tz: "Asia/Ho_Chi_Minh" },
  };

  it("snake_case ⇒ camelCase, số ⇒ chuỗi, conv_ref mặc định rỗng", async () => {
    const { broadcastPackFromWire } = await import("./broadcast-pack.js");
    const r = broadcastPackFromWire(wire);
    assert.ok(r.ok);
    assert.equal(r.pack.accountId, "100001");
    assert.equal(r.pack.title, "Bảng giá tuần");
    assert.deepEqual(r.pack.recipients, [
      { threadId: "8812000000000001", kind: "group", display: "Uptrend 2", convRef: "1234" },
      { threadId: "5521", kind: "user", display: "Chị Lan", convRef: "" },
    ]);
  });

  it("thiếu người nhận / 4 biến thể / 6 tệp ⇒ lỗi đọc được", async () => {
    const { broadcastPackFromWire } = await import("./broadcast-pack.js");
    assert.equal(broadcastPackFromWire({ ...wire, recipients: [] }).ok, false);
    assert.equal(broadcastPackFromWire({ ...wire, variants: ["a", "b", "c", "d"] }).ok, false);
    const r = broadcastPackFromWire({ ...wire, attachments: Array(6).fill(wire.attachments[0]) });
    assert.ok(!r.ok && r.error.includes("attachments"));
  });

  it("run_ref: cùng giờ hẹn ⇒ cùng mã; khác nonce ⇒ khác mã; dạng BR-<10 hex>", async () => {
    const { scheduledRunRef, adHocRunRef } = await import("./broadcast-pack.js");
    assert.equal(scheduledRunRef("BC-2f81a0", "2026-11-01T01:30:00.000Z"), scheduledRunRef("BC-2f81a0", "2026-11-01T01:30:00.000Z"));
    assert.notEqual(adHocRunRef("BC-2f81a0", "a"), adHocRunRef("BC-2f81a0", "b"));
    assert.match(scheduledRunRef("BC-2f81a0", "x"), /^BR-[0-9a-f]{10}$/);
  });

  it("tin báo chủ: tên chiến dịch + đếm, không uid / nội dung", async () => {
    const { broadcastPackFromWire } = await import("./broadcast-pack.js");
    const { broadcastNoticeText } = await import("./broadcast-notify.js");
    const r = broadcastPackFromWire(wire);
    assert.ok(r.ok);
    const run = { pack: r.pack, title: "Bảng giá tuần", broadcastRef: "BC-2f81a0", scheduledFor: null, stopCode: "broadcast_rate_limited" };
    const start = broadcastNoticeText("start", run, { total: 2, ok: 0, failed: 0, skipped: 0, pending: 2 }, 1);
    assert.match(start, /1 nhóm và 1 khách/);
    const stop = broadcastNoticeText("stopped", run, { total: 2, ok: 1, failed: 0, skipped: 1, pending: 0 });
    assert.match(stop, /1\/2.*Zalo từ chối/);
    for (const t of [start, stop, broadcastNoticeText("done", run, { total: 2, ok: 2, failed: 0, skipped: 0, pending: 0 })]) assert.doesNotMatch(t, /8812000000000001|5521|Chào/);
  });
});
