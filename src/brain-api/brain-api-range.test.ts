/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 03:47 PM Johnny Chu - Chu Hoàng Anh] ca web 15:21 "Tháng này anh đã lưu những tài liệu gì?" ⇒ 0 rows from the pack: findInPack ignored from / to. A range keeps the dated rows inside it,
// newest first; undated rows are counted, not hidden; a word search keeps the pack's order. The model reaches the ledger through journal_find (R-JN-28), not through notebook_search.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findInPack } from "./find.js";
import type { DocIndexItem } from "../brain-core/packs/store.js";
import { indexFirstOf } from "../agent/tools/owner-tools/notebook-search-tool.js";

const doc = (code: string, title: string, doc_date: string, layer = "document"): DocIndexItem => ({ row: "doc", code, entry_id: Number(code.slice(3)), kind: "common.document", title, doc_date, state: "captured", layer } as DocIndexItem);
const PACK: DocIndexItem[] = [
  doc("TL-7239", "thong-tin-khoan-thu.xlsx", "2026-10-23"),
  doc("TL-7257", "bct-chi-dao.pdf", "2026-10-25"),
  doc("TL-7001", "hop-dong-cu.docx", "2026-09-12"),
  doc("TL-7250", "huong-dan-grok.pdf", ""),
  doc("TL-7256", "Bài mới buổi 16.pdf", "2026-10-25"),
];

describe("findInPack — date range (from / to)", () => {
  it("keeps the rows inside the range, newest first; undated rows are counted", () => {
    const r = findInPack(PACK, { from: "2026-10-01", to: "2026-10-25", layers: ["document", "output"], limit: 20 });
    assert.deepEqual(r.items.map((x) => x.ref_code), ["TL-7257", "TL-7256", "TL-7239"]);
    assert.equal(r.total, 3);
    assert.equal(r.undated, 1);
  });

  it("a pure listing (no words) reads newest first; a word search keeps the pack order; no range ⇒ no undated key", () => {
    assert.deepEqual(findInPack(PACK, { limit: 3 }).items.map((x) => x.ref_code), ["TL-7257", "TL-7256", "TL-7239"]);
    const w = findInPack(PACK, { text: "pdf", limit: 10 });
    assert.deepEqual(w.items.map((x) => x.ref_code), ["TL-7257", "TL-7250", "TL-7256"]);
    assert.equal("undated" in w, false);
  });
});

// [2026-10-25 03:59 PM Johnny Chu - Chu Hoàng Anh] R-JOURNAL v1.6 R-JN-30 — no keyword "listing" router in code (removed on the owner's order); the ledger's undated count is still SAID
describe("notebook_search index step says undated rows", () => {
  it("indexFirstOf: undated rows are said, never hidden behind 0 rows", () => {
    const items = [{ ref_code: "TL-7239", title: "thong-tin-khoan-thu.xlsx", doc_date: "2026-10-23" }];
    const r = indexFirstOf({ ok: true, items, total: 1, source: "pack", as_of: null, door: "ready", ms: 5, undated: 2 });
    assert.match(r.section, /TL-7239/);
    assert.match(r.section, /2 tài liệu không có ngày/);
  });
});
