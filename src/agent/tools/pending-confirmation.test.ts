// [2026-10-06 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-2.6 — test, not shipped code.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { bizcityConfirmArgs, clearPending, pendingConfirmationSection, pendingKey, pendingOf, rememberPending } from "./pending-confirmation.js";

const NOW = 1_800_000_000_000;
const K = pendingKey("acc1", "thread1");

describe("pending-confirmation (việc ghi chờ đồng ý qua lượt)", () => {
  it("nhớ tool + tham số cũ + token, bỏ confirm_token khỏi tham số", () => {
    rememberPending(K, { toolKey: "automation_run_scenario", args: { scenario: "dang_bai_web", input: { topic: "x" }, confirm_token: "OLD" }, token: "tok_123", expiresAt: new Date(NOW + 5 * 60_000).toISOString() }, NOW);
    const p = pendingOf(K, NOW + 1000);
    assert.ok(p);
    assert.equal(p.token, "tok_123");
    assert.deepEqual(p.args, { scenario: "dang_bai_web", input: { topic: "x" } });
  });

  it("hết hạn theo token hoặc sau 10 phút thì không đưa lại", () => {
    rememberPending(K, { toolKey: "t", args: {}, token: "a1", expiresAt: new Date(NOW + 60_000).toISOString() }, NOW);
    assert.ok(pendingOf(K, NOW + 59_000));
    assert.equal(pendingOf(K, NOW + 61_000), null);
    rememberPending(K, { toolKey: "t", args: {}, token: "a2", expiresAt: new Date(NOW + 3_600_000).toISOString() }, NOW);
    assert.equal(pendingOf(K, NOW + 11 * 60_000), null, "trần 10 phút dù token sống lâu hơn");
    rememberPending(K, { toolKey: "t", args: {}, token: "a3", expiresAt: new Date(NOW - 1).toISOString() }, NOW);
    assert.equal(pendingOf(K, NOW), null, "token đã hết hạn thì không nhớ");
  });

  it("một việc chờ mỗi cuộc trò chuyện; việc mới thay việc cũ; cuộc khác không lẫn", () => {
    rememberPending(K, { toolKey: "t1", args: {}, token: "t1tok" }, NOW);
    rememberPending(K, { toolKey: "t2", args: {}, token: "t2tok" }, NOW);
    assert.equal(pendingOf(K, NOW)?.toolKey, "t2");
    assert.equal(pendingOf(pendingKey("acc1", "other"), NOW), null);
    clearPending(K);
    assert.equal(pendingOf(K, NOW), null);
  });

  it("token có ký tự lạ bị lọc, token rỗng không được nhớ", () => {
    rememberPending(K, { toolKey: "t", args: {}, token: "ab c\n<x>" }, NOW);
    assert.equal(pendingOf(K, NOW)?.token, "abcx");
    clearPending(K);
    rememberPending(K, { toolKey: "t", args: {}, token: "  " }, NOW);
    assert.equal(pendingOf(K, NOW), null);
  });

  it("đoạn ngữ cảnh nêu tool, tham số, token và dặn không hỏi lại / không tự xác nhận", () => {
    rememberPending(K, { toolKey: "automation_run_scenario", args: { scenario: "dang_bai_web" }, token: "tok_9" }, NOW);
    const s = pendingConfirmationSection(pendingOf(K, NOW)!);
    for (const must of ["automation_run_scenario", '{"scenario":"dang_bai_web"}', "confirm_token: tok_9", "KHÔNG gọi để xem trước lần nữa", "Không bao giờ tự xác nhận"]) {
      assert.ok(s.includes(must), must);
    }
  });
});

// [2026-10-08 11:20 PM Johnny Chu - Chu Hoàng Anh] Lần xác nhận dùng NGUYÊN VĂN tham số của bản xem trước (thấy thật 2026-10-08 23:10: bài web dài,
// model chỉ thấy 800 ký tự đầu ⇒ chép lại sai ⇒ site từ chối "tham số không khớp bản xem trước", rồi hết bước).
describe("bizcityConfirmArgs (gửi lại đúng tham số của bản xem trước)", () => {
  const long = "x".repeat(5000);
  const pend = { toolKey: "automation_run_scenario", args: { scenario: "web_post", input: { title: "T", content: long }, prompt: "đăng web" }, token: "tok_ok", expiresAtMs: NOW + 60_000 };

  it("token khớp + cùng tool ⇒ tham số đã lưu (đầy đủ) + token, bỏ phần model chép lại", () => {
    const out = bizcityConfirmArgs(pend, "automation_run_scenario", { scenario: "web_post", input: { title: "T", content: "x".repeat(800) + "…" }, confirm_token: "tok_ok" });
    assert.ok(out);
    assert.equal((out.input as { content: string }).content.length, 5000);
    assert.equal(out.confirm_token, "tok_ok");
    assert.equal(out.prompt, "đăng web");
  });

  it("token khác, thiếu token, khác tool hay không có việc chờ ⇒ null (giữ tham số model gửi)", () => {
    assert.equal(bizcityConfirmArgs(pend, "automation_run_scenario", { confirm_token: "tok_other" }), null);
    assert.equal(bizcityConfirmArgs(pend, "automation_run_scenario", { scenario: "web_post" }), null);
    assert.equal(bizcityConfirmArgs(pend, "crm_customer_update", { confirm_token: "tok_ok" }), null);
    assert.equal(bizcityConfirmArgs(null, "automation_run_scenario", { confirm_token: "tok_ok" }), null);
  });

  it("đoạn ngữ cảnh nói rõ chỉ cần gửi confirm_token", () => {
    assert.ok(pendingConfirmationSection(pend).includes("chỉ cần gửi confirm_token"));
  });
});
