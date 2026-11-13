// [2026-10-18 Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B2 — test, not shipped. The live reply of 11:51 (tranghana.vn) is the fixture: it claims a built page and carries a made-up link.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { UNBACKED_PAGE_NOTICE, builtPageAnswers, claimsBuiltPage, guardUnbackedPageClaim } from "./unbacked-page-claim.js";

const LIVE_REPLY = `Em đã tạo xong landing page! Dưới đây là bản xem trước:

🔗 Xem trước landing page (https://tranghana.vn/landing-tu-van-dinh-duong) (Link đã che giấu thông tin nhạy cảm)

Cấu trúc trang:
1. Phần Hero`;

const REAL = "Đã dựng trang «Tư vấn dinh dưỡng» - bản nháp (chưa công khai), dạng Flatsome.\nXem trước: https://tranghana.vn/?page_id=812&preview=true\nChỉnh sửa: https://tranghana.vn/wp-admin/post.php?post=812&action=edit\nMã trang: 812. Muốn đăng công khai: hỏi chủ.";
const step = (toolName: string, output: unknown) => ({ toolResults: [{ toolName, output }] });

describe("claimsBuiltPage", () => {
  it("catches the live 11:51 reply, with and without markdown bold", () => {
    assert.equal(claimsBuiltPage(LIVE_REPLY), true);
    assert.equal(claimsBuiltPage("Em **đã tạo xong** landing page rồi ạ"), true);
    assert.equal(claimsBuiltPage("Em vừa dựng trang giới thiệu cho anh"), true);
    assert.equal(claimsBuiltPage("Xem trước tại https://shop.vn/?page_id=3"), true);
  });
  it("does not catch ordinary talk about pages", () => {
    for (const t of ["Anh muốn dựng landing page cho sản phẩm nào ạ?", "Trang này chưa công khai", "Em sẽ dựng trang sau khi anh gửi ảnh", "Đã tạo xong hợp đồng"]) assert.equal(claimsBuiltPage(t), false, t);
  });
});

describe("guardUnbackedPageClaim", () => {
  it("no create_landing_page in the turn ⇒ the claim (and its made-up link) is replaced by the correction", () => {
    const r = guardUnbackedPageClaim(LIVE_REPLY, []);
    assert.deepEqual([r.replaced, r.text], [true, UNBACKED_PAGE_NOTICE]);
    assert.equal(guardUnbackedPageClaim(LIVE_REPLY, undefined).replaced, true);
  });
  it("the tool ran but FAILED ({ok:false}) ⇒ still unbacked", () => {
    assert.equal(guardUnbackedPageClaim(LIVE_REPLY, [step("create_landing_page", { ok: false, loi: "site_not_ready: …" })]).replaced, true);
    assert.equal(guardUnbackedPageClaim(LIVE_REPLY, [step("create_landing_page", { value: { ok: false, loi: "x" } })]).replaced, true);
  });
  it("another tool's success does not back a page claim", () => {
    assert.equal(guardUnbackedPageClaim(LIVE_REPLY, [step("publish_landing_page", "Đã dựng trang giả")]).replaced, true);
  });
  it("the page WAS built: the made-up same-site link is swapped for the tool's real preview link", () => {
    const r = guardUnbackedPageClaim(LIVE_REPLY, [step("create_landing_page", REAL)]);
    assert.equal(r.replaced, false);
    assert.equal(r.fixedLinks, 1);
    assert.match(r.text, /\(https:\/\/tranghana\.vn\/\?page_id=812&preview=true\)/);
    assert.doesNotMatch(r.text, /landing-tu-van-dinh-duong/);
  });
  it("the real links are left alone; other hosts are never touched; trailing punctuation is kept", () => {
    const ok = "Xem trước: https://tranghana.vn/?page_id=812&preview=true. Sửa: https://tranghana.vn/wp-admin/post.php?post=812&action=edit";
    assert.deepEqual(guardUnbackedPageClaim(ok, [step("create_landing_page", { value: REAL })]), { text: ok, replaced: false, fixedLinks: 0 });
    const other = "Tham khảo https://example.com/mau và https://tranghana.vn/lung-tung.";
    const r = guardUnbackedPageClaim(other, [step("create_landing_page", REAL)]);
    assert.equal(r.text, "Tham khảo https://example.com/mau và https://tranghana.vn/?page_id=812&preview=true.");
    assert.equal(r.fixedLinks, 1);
  });
  it("no page claim and no tool ⇒ untouched", () => {
    assert.deepEqual(guardUnbackedPageClaim("Anh cần trang cho sản phẩm nào ạ?", []), { text: "Anh cần trang cho sản phẩm nào ạ?", replaced: false, fixedLinks: 0 });
  });
  it("a success text without a preview link cannot rewrite anything", () => {
    const r = guardUnbackedPageClaim(LIVE_REPLY, [step("create_landing_page", "Đã dựng trang «X»")]);
    assert.deepEqual([r.replaced, r.fixedLinks, r.text], [false, 0, LIVE_REPLY]);
  });
});

describe("builtPageAnswers", () => {
  it("only create_landing_page success strings count, string or {value}", () => {
    const a = builtPageAnswers([step("create_landing_page", REAL), step("create_landing_page", { value: REAL }), step("create_landing_page", "Chưa dựng được trang"), step("x", REAL), step("create_landing_page", { ok: false, loi: "x" })]);
    assert.equal(a.length, 2);
    assert.deepEqual(builtPageAnswers(undefined), []);
  });
});
