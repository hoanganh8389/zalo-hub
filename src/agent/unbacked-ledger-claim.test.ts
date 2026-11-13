import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { UNBACKED_LEDGER_NOTICE, claimsBookWrite, guardUnbackedLedgerClaim, turnHasApprovedBookWrite } from "./unbacked-ledger-claim.js";

// [2026-10-17 07:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-W3 — the two real Zalo replies (17:43, 19:24) that claimed a write nobody made
const REAL_1 = "Dạ vâng ạ! Em đã ghi chính thức vào sổ thu chi khoản 5 triệu từ khách A với nội dung:\n📌 Đã ghi sổ thành công\nSố tiền: 5.000.000đ (Tiền mặt)";
const REAL_2 = "Dạ vâng, em vừa ghi bổ sung khoản thu 5.000.000đ từ khách Xuân Huy vào sổ thu chi:\n📌 Đã ghi sổ thành công\n- Tổng số tiền thu hôm nay: 10.000.000đ";
const approve = (out: unknown) => [{ toolResults: [{ toolName: "connected_apps_approve", output: out }] }];

describe("PHASE-0.117 unbacked ledger claim", () => {
  it("U1 both real fabricated replies are recognised as claims", () => {
    assert.equal(claimsBookWrite(REAL_1), true);
    assert.equal(claimsBookWrite(REAL_2), true);
    assert.equal(claimsBookWrite("Đã ghi sổ thành công"), true);
  });

  it("U2 honest sentences are NOT claims: draft waiting, not yet written, notes, memory, plain chat", () => {
    for (const t of [
      "Em đã soạn bản nháp ghi sổ — CHƯA ghi. Mã duyệt 3FA9C2.",
      "Em chưa ghi vào sổ thu chi, anh gõ duyệt 3FA9C2 nhé.",
      "Em đã ghi nhớ anh thích cà phê sữa.",
      "Đã ghi chú vào sổ ghi chú ngày của anh.",
      "Anh muốn em ghi khoản này vào sổ thu chi không?",
      "Hôm nay trời đẹp ạ.",
    ]) assert.equal(claimsBookWrite(t), false, t);
  });

  it("U3 no tool at all ⇒ the claim is replaced by the correction", () => {
    const g = guardUnbackedLedgerClaim(REAL_2, []);
    assert.equal(g.replaced, true);
    assert.equal(g.text, UNBACKED_LEDGER_NOTICE);
    assert.match(g.text, /CHƯA ghi/);
    assert.equal(guardUnbackedLedgerClaim(REAL_1, undefined).replaced, true);
  });

  it("U4 only a DRAFT was made ⇒ still not a write: the claim is replaced", () => {
    const steps = [{ toolResults: [{ toolName: "connected_apps_draft", output: "Đã soạn dòng sổ thu chi (Job job_x) — CHƯA ghi" }] }];
    assert.equal(guardUnbackedLedgerClaim(REAL_1, steps).replaced, true);
  });

  it("U5 an approved write that really ran keeps the text (string or {type,value} output)", () => {
    assert.equal(guardUnbackedLedgerClaim(REAL_1, approve("Đã gửi: Ghi sổ (Google Sheets) — \"2026-10-17 · THU 5.000.000 ₫\"")).replaced, false);
    assert.equal(guardUnbackedLedgerClaim(REAL_1, approve({ type: "text", value: "Đã TẠO và ghi sổ: Tạo sổ — Link bảng tính Google Sheets: https://docs.google.com/spreadsheets/d/x/edit" })).replaced, false);
    assert.equal(turnHasApprovedBookWrite(approve("Đã gửi: Ghi sổ")), true);
  });

  it("U6 an approve that FAILED (error object / bỏ / other text) is not a write", () => {
    assert.equal(guardUnbackedLedgerClaim(REAL_1, approve({ ok: false, loi: "Chưa gửi được" })).replaced, true);
    assert.equal(guardUnbackedLedgerClaim(REAL_1, approve("Đã bỏ: Ghi sổ — \"...\"")).replaced, true);
  });
});
