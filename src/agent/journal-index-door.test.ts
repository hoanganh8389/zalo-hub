/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 04:00 PM Johnny Chu - Chu Hoàng Anh] R-JOURNAL v1.6 R-JN-28…31 (SUPREME) — guard: the Journal Index (journal_find, the ledger) is the door of the second brain.
// Overview / list / find / time-window questions go to journal_find FIRST; notebook_search is the deep search only; no keyword regex routes these questions in code.
// Born from ca web 15:21 2026-10-25 ("Tháng này anh đã lưu những tài liệu gì?" ⇒ "0 dòng" through notebook_search while ~24 documents were saved). Red here = the rule was undone.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const src = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

describe("R-JN-28…31 — the ledger is the door", () => {
  it("persona rules: ledger first (journal_find) on Zalo and on the web; notebook_search is deep only; the document ladder asks the ledger before a blind notebook search", () => {
    const r = src("./persona-tool-rules.ts");
    assert.equal(r.split("SỔ CÁI TRƯỚC (Journal Index là cửa vào bộ nhớ)").length - 1, 2, "both notebook_search rules (Zalo + web) open with the ledger");
    assert.equal(r.split("gọi journal_find TRƯỚC (nếu có)").length - 1, 2);
    assert.equal(r.split("notebook_search KHÔNG dùng để liệt kê hay đếm").length - 1, 2);
    assert.ok(r.includes("(1b) Không có trong lời dặn, cần liệt kê theo thời gian, hoặc không biết mã: journal_find"));
    assert.ok(!r.includes("(4) Không biết mã: notebook_search không kèm mã"), "the old ladder step that skipped the ledger is gone");
    assert.ok(!r.includes('vẫn gọi notebook_search với từ khoá X'), "the old 'list / find through notebook_search' wording is gone");
  });

  it("notebook_search says it is the deep search and points overview questions to journal_find; no listing router inside it", () => {
    const t = src("./tools/owner-tools/notebook-search-tool.ts");
    assert.ok(t.includes("Tìm SÂU trong Kho tri thức của CHỦ tài khoản")); // [2026-11-14 08:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B2
    assert.ok(t.includes("⇒ journal_find (sổ cái) trước, KHÔNG dùng công cụ này"));
    assert.ok(!/isListing|needOf\(/.test(t), "no keyword listing detector inside the deep search (R-JN-30)");
  });

  it("need@1 scopes a lookup but routes nothing (no listing / recency router)", () => {
    const n = src("./turn-context/need.ts");
    assert.ok(!/export function isListing|RECENT_RE|LIST_WORDS_RE/.test(n));
  });

  it("the fast router's group line and the executor contracts name the ledger first", () => {
    assert.ok(src("../executors/executor-registry.ts").includes('notebook: "sổ cái (chỉ mục): tìm / liệt kê những gì đã lưu theo ngày, loại, chủ đề;'));
    const jf = JSON.parse(src("../../contracts/executors/journal.entry.find.json")) as { label: string; intents: { examples: string[] } };
    assert.match(jf.label, /^Sổ cái \(Journal Index\)/);
    assert.ok(jf.intents.examples.includes("tháng này anh đã lưu những tài liệu gì"));
    assert.match((JSON.parse(src("../../contracts/executors/notebook.search.json")) as { label: string }).label, /^Tìm sâu/);
  });
});
