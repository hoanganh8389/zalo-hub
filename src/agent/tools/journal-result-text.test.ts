// [2026-10-21 12:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 ACI (doc 96 F-4) — journal rows reach the model as short lines, codes first.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { journalEntryLines, journalResultText } from "./journal-result-text.js";
import { mcpDataText } from "./mcp-result.js";

/** the journal-entry@1.2.0 shape the site returns (BizCity_Journal_Index::to_journal_entry) */
const row = (i: number, over: Record<string, unknown> = {}) => ({
  contract: "journal-entry@1.2.0", entry_id: 100 + i, kind: "biz.contract", layer: "document", tier: "L2", title: `Hợp đồng thuê kho Cty A số ${i}`,
  summary: "Thuê kho 200 m² ở Bình Dương, 12 tháng, cọc 2 tháng.", doc_date: "2026-10-21", state: "captured", ref_code: `TL-${40 + i}`,
  audience: "owner", access: { customer: "off", delivered_to: [] }, belongs: { notebook_id: 12, group: { gid: "123456789", name: "Nhóm Kho" }, contact_id: 5 },
  version: { n: 1, root_ref: "", checkpoint_label: "", prev_entry_id: 0 }, job: { job_id: "job_ct0123456789abcdef", job_ref: "JB-31", role: "output" },
  card: { party: "Cty A", total: 50000000, end_date: "2027-10-21", summary: "x", session: "zalo:1" }, flags: { pinned: false, review: false },
  original: { doc_code: `TL-${40 + i}`, mime: "application/pdf", size: 204800 }, kg: { source_id: 9, notebook_ids: [12] }, tags: [",grp-123456789,", "jb-31"],
  origin: { surface: "zalo", ref: "msg:1" }, by: { role: "owner" }, rev: 3, created_at: "2026-10-21T04:00:00Z", updated_at: "2026-10-21T04:10:00Z",
  ...over,
});

describe("PHASE-0.126 ACI journal result text", () => {
  it("one row ⇒ code first, then layer, kind, date, title, state, links; entry_id kept for the id-only tools", () => {
    const [head, summary, card] = journalEntryLines(row(7));
    assert.equal(head, '- TL-47 · Tài liệu biz.contract · 21/10/2026 · "Hợp đồng thuê kho Cty A số 7" · đã lưu · tầng L2 · thuộc việc JB-31 (output) · notebook 12 · nhóm "Nhóm Kho" · liên hệ #5 · entry_id 107');
    assert.match(summary!, /^ {2}tóm tắt: Thuê kho 200 m²/);
    assert.equal(card, "  thẻ: party: Cty A; total: 50000000; end_date: 2027-10-21", "plumbing keys (summary, session) never reach the model");
  });

  it("a page: counts and the next offset in words; a job row shows steps, products and the open question", () => {
    const t = journalResultText({ items: [row(1), row(2, { layer: "job", kind: "job.run", ref_code: "JB-31", job: { job_ref: "JB-31", role: "header" }, card: { status: "reviewing", steps_total: 3, steps_done: 2, output_refs: ["TL-41", "JE-9"], waiting_on: { question: "Gửi bản này cho chị Lan?" } } })], total: 9 })!;
    // [2026-10-27 09:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B3 — no offset from the site ⇒ never assume 0 (relative hint); with offset ⇒ the exact next offset
    assert.match(t, /^2\/9 dòng\. Còn dòng nữa \(website không báo vị trí trang\): gọi lại với offset = offset vừa dùng \+ 2\./);
    assert.match(journalResultText({ items: [row(1), row(2)], total: 9, offset: 4 })!, /^2\/9 dòng\. Còn 3 dòng nữa: gọi lại với offset=6\./);
    assert.match(t, /- JB-31 · Việc job\.run · 21\/10\/2026 · "Hợp đồng thuê kho Cty A số 2" · chờ duyệt/);
    assert.match(t, / {2}việc: 2\/3 bước · sản phẩm TL-41, JE-9 · đang chờ chủ trả lời: "Gửi bản này cho chị Lan\?"/);
    assert.doesNotMatch(t, /thuộc việc JB-31 \(header\)/, "a header is not 'inside' itself");
  });

  it("journal.get ⇒ the full view (all card values, file, version, delivery)", () => {
    const t = journalResultText(row(3, { version: { n: 2, root_ref: "TL-43" }, access: { customer: "view", delivered_to: ["h:0123456789abcdef"] } }))!;
    assert.match(t, /^Một dòng trong sổ:/);
    assert.match(t, / {2}khác: file application\/pdf, 200 KB · bản 2 của TL-43 · khách: xem được · đã gửi cho 1 người/);
    assert.doesNotMatch(t, /h:0123456789abcdef/, "recipient refs never reach the model");
  });

  it("anything that is not journal rows keeps the JSON path (empty pages included)", () => {
    assert.equal(journalResultText({ items: [], total: 0 }), null);
    assert.equal(journalResultText({ items: [{ id: 1, name: "SP A" }], total: 1 }), null);
    assert.equal(journalResultText({ revenue: 5 }), null);
    assert.match(mcpDataText("Doanh số", { revenue: 5 }), /\{"revenue":5\}/);
  });

  it("a 20-row page costs far fewer characters than the JSON it replaces, and the wrapper still marks it untrusted", () => {
    const page = { items: Array.from({ length: 20 }, (_, i) => row(i)), total: 20 };
    const json = JSON.stringify(page).length;
    const text = journalResultText(page)!.length;
    assert.ok(text < json * 0.45, `text ${text} vs json ${json}`);
    const shown = mcpDataText("Tìm trong sổ ghi chép", page);
    assert.match(shown, /20\/20 dòng/);
    assert.doesNotMatch(shown, /"contract":"journal-entry/);
    assert.doesNotMatch(shown, /đã cắt bớt/, "the page now fits the 12 000-char budget whole");
  });
});

// [2026-10-27 09:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B3 — journal.find@2.145 (fixture s145/journal-find.v145.json): why ≤ 3 + score per line, N/total_visible, has_more / next_offset from the site, "ít nhất N"
describe("PHASE-0.145 S145-B3 journal.find v145 text", () => {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const fx = JSON.parse(readFileSync(`${root}contracts/fixtures/s145/journal-find.v145.json`, "utf8")) as { response: Record<string, unknown>; denied_principal_response: Record<string, unknown> };

  it("the fixture page: head 2/7 + next offset 2 from the site; each line has score and why (match: prefix dropped)", () => {
    const t = journalResultText(fx.response)!;
    assert.match(t, /^2\/7 dòng\. Còn 5 dòng nữa: gọi lại với offset=2\./);
    assert.match(t, /- TL-7564 · image\/jpeg · "IMG_2938\.jpg" · .*điểm 87 · khớp tag:cay bang, about:cay · từ khoá: cây bàng, sân trường, ngoài trời · entry_id 101/);
    assert.match(t, /- TL-7401 · .*điểm 74 · khớp tag:cay phuong/);
    assert.doesNotMatch(t, /match:/);
  });

  it("why is cut at 3; meta pending is said; total_exact=false ⇒ 'ít nhất N'; has_more=false ⇒ end of list; next_offset is never recomputed from 0", () => {
    const item = { ...(fx.response.items as Record<string, unknown>[])[0]!, meta_status: "pending", why: ["match:tag:a", "match:title:b", "match:ocr:c", "match:about:d"] };
    const capped = journalResultText({ items: [item], total: 200, total_visible: 200, total_exact: false, offset: 40, has_more: true, next_offset: 60 })!;
    assert.match(capped, /^1\/ít nhất 200 dòng\. Còn nữa, chưa đếm hết: gọi lại với offset=60/);
    assert.match(capped, /khớp tag:a, title:b, ocr:c ·/);
    assert.doesNotMatch(capped, /about:d/);
    assert.match(capped, /chưa đọc xong/);
    const last = journalResultText({ items: [item], total: 7, total_visible: 7, total_exact: true, offset: 6, has_more: false, next_offset: null })!;
    assert.match(last, /^1\/7 dòng\. Hết danh sách\./);
  });

  it("a principal who sees nothing ⇒ empty page keeps the JSON path (no count leaks into text)", () => {
    assert.equal(journalResultText(fx.denied_principal_response), null);
  });

  it("back-compatible: an old row without score / why prints exactly as before", () => {
    const [head] = journalEntryLines(row(7));
    assert.doesNotMatch(head!, /điểm|khớp|từ khoá/);
  });
});
