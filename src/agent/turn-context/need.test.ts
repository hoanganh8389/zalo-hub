// [2026-10-25 09:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.135 C-20 — need@1 (doc 30 §7, §8.3 table): what a turn needs to FIND, by code; deixis / codes / chit-chat never search
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { needMatchesTitle, needOf, timeOf } from "./need.js";
import { fold } from "../../brain-api/entry-meta.js";

// 2026-10-25 09:00 local (Asia/Ho_Chi_Minh, +7) — a Sunday
const NOW = new Date("2026-10-25T02:00:00Z");

describe("PHASE-0.135 need@1", () => {
  it("N-1 the owner's contract sentence: terms for the contract kind, no command words, search on", () => {
    const n = needOf("soạn cho anh cái hợp đồng thuê nhà", NOW);
    assert.equal(n.search, true);
    assert.ok(n.terms.some((t) => fold(t) === "thue nha"), JSON.stringify(n.terms));
    assert.ok(n.terms.includes("hợp đồng"), JSON.stringify(n.terms));
    assert.ok(!n.terms.some((t) => /(?:^| )(?:soan|anh|cai)(?: |$)/.test(fold(t))), JSON.stringify(n.terms));
    assert.equal(n.deixis, false);
  });

  it("N-2 'gửi lại báo giá tháng trước cho chị Lan' ⇒ báo giá + last month + person Lan", () => {
    const n = needOf("gửi lại báo giá tháng trước cho chị Lan", NOW);
    assert.equal(n.search, true);
    assert.ok(n.terms.includes("báo giá"), JSON.stringify(n.terms));
    assert.deepEqual(n.time, { from: "2026-09-01", to: "2026-09-30", said: "tháng trước" });
    assert.equal(n.person, "Lan");
    assert.ok(!n.terms.some((t) => /thang|truoc|(?:^| )lan(?: |$)/.test(fold(t))), JSON.stringify(n.terms));
  });

  it("N-3 'ảnh khai giảng năm ngoái đâu em' ⇒ photo kinds + school synonyms + last year", () => {
    const n = needOf("ảnh khai giảng năm ngoái đâu em", NOW);
    assert.equal(n.search, true);
    assert.ok(n.kinds.includes("common.photo"), JSON.stringify(n.kinds));
    assert.ok(n.terms.includes("khai giảng"), JSON.stringify(n.terms));
    assert.deepEqual(n.time && [n.time.from, n.time.to], ["2025-01-01", "2025-12-31"]);
  });

  it("N-4 'chị Lan còn nợ bao nhiêu' ⇒ person + debt kinds", () => {
    const n = needOf("chị Lan còn nợ bao nhiêu", NOW);
    assert.equal(n.search, true);
    assert.equal(n.person, "Lan");
    assert.ok(n.kinds.includes("fin.debt") || n.terms.some((t) => /nợ/.test(t)), JSON.stringify(n));
  });

  it("N-5 deixis, codes, status, chit-chat ⇒ never search (doc 30 §6 L1/L2)", () => {
    for (const t of ["sửa bản đó thêm điều khoản phạt", "file này nói gì", "tóm tắt cái em vừa gửi", "ở trên có hạn thanh toán không"]) assert.equal(needOf(t, NOW).deixis, true, t);
    for (const t of ["sửa bản đó thêm điều khoản phạt", "tóm tắt TL-7251", "chào em", "ok", "cảm ơn em nhé", "tới đâu rồi em", "chạy lại việc đó"]) assert.equal(needOf(t, NOW).search, false, t);
    assert.deepEqual(needOf("tóm tắt tl-7251 giúp anh", NOW).codes, ["TL-7251"]);
  });

  it("N-6 time words: hôm qua · tuần trước (Mon–Sun) · tháng 11 said in October is last year's", () => {
    assert.deepEqual(timeOf("hợp đồng hôm qua", NOW), { from: "2026-10-24", to: "2026-10-24", said: "hôm qua" });
    assert.deepEqual(timeOf("báo cáo tuần trước", NOW), { from: "2026-10-12", to: "2026-10-18", said: "tuần trước" });
    assert.deepEqual(timeOf("ảnh tháng 11", NOW), { from: "2025-11-01", to: "2025-11-30", said: "tháng 11" });
    assert.deepEqual(timeOf("ảnh tháng 9", NOW), { from: "2026-09-01", to: "2026-09-30", said: "tháng 9" });
    assert.equal(timeOf("soạn hợp đồng", NOW), undefined);
  });

  it("N-7 needMatchesTitle: a window ref whose title already holds a term answers the need", () => {
    const n = needOf("soạn cho anh cái hợp đồng thuê nhà", NOW);
    assert.equal(needMatchesTitle(n, "Hợp đồng thuê nhà mẫu.docx"), true);
    assert.equal(needMatchesTitle(n, "Báo cáo doanh thu Q3.xlsx"), false);
  });
});
