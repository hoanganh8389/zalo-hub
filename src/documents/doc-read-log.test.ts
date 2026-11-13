/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 10:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B8/B32 — nhật ký đọc `cell_doc_reads`: ghi / sửa / thẻ mời 15 phút / gom ngày / danh sách không lộ chữ / dọn 90 ngày.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let L: typeof import("./doc-read-log.js");
let Db: typeof import("../db/index.js");

before(async () => {
  dataDir = setupTestEnv();
  Db = await import("../db/index.js");
  L = await import("./doc-read-log.js");
});
after(async () => {
  await Db.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("PHASE-0.140 S140-B8 — cell_doc_reads", () => {
  it("DOC_TYPE_KEYS = đúng 18 khoá của contracts/DOC-TYPES-v1.json", () => {
    const file = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../contracts/DOC-TYPES-v1.json");
    const keys = (JSON.parse(fs.readFileSync(file, "utf8")) as { types: { key: string }[] }).types.map((t) => t.key);
    assert.deepEqual([...L.DOC_TYPE_KEYS], keys);
    assert.equal(keys.length, 18);
  });

  it("log ⇒ id, mặc định đủ, ngày giờ VN; update một phần; partial ⇒ hard_case; latest theo tenant + subject", async () => {
    const id = await L.bizcityLogDocRead({ tenantId: 7, accountId: "acc-1", subjectRef: "TL-101", media: "pdf" });
    assert.ok(id > 0);
    const r0 = await L.bizcityLatestDocRead(7, "TL-101");
    assert.equal(r0?.status, "running");
    assert.equal(r0?.bookState, "none");
    assert.deepEqual(r0?.pagesFailed, []);
    assert.equal(r0?.attempt, 1);
    assert.equal(r0?.hardCase, false);
    const day = await Db.getDb().get<{ day: string }>("SELECT day FROM cell_doc_reads WHERE id = ?", [id]);
    assert.equal(day?.day, L.docReadsToday());

    await L.bizcityUpdateDocRead(id, { status: "partial", pagesTotal: 10, pagesRead: 8, pagesFailed: [9, 3, 3], method: "ocr", units: { ocr_page: 8 }, docType: "invoice", docTypeConf: 0.92, model: "m-ocr", promptVersion: "ab12cd34", contractVersion: "doc-read@1", gates: { pages: false, json: "pass" }, ms: 4200, journalRef: "TL-101" });
    const r1 = (await L.bizcityLatestDocRead(7, "TL-101"))!;
    assert.equal(r1.status, "partial");
    assert.deepEqual(r1.pagesFailed, [3, 9]);
    assert.equal(r1.hardCase, true, "DR-8: đọc dở luôn là ca khó");
    assert.equal(r1.promptVersion, "ab12cd34");
    assert.deepEqual(r1.gates, { pages: false, json: "pass" });
    assert.equal(r1.units.ocr_page, 8);

    const id2 = await L.bizcityLogDocRead({ tenantId: 7, accountId: "acc-1", subjectRef: "TL-101", media: "pdf", attempt: 2, status: "full" });
    assert.equal((await L.bizcityLatestDocRead(7, "TL-101"))?.id, id2);
    assert.equal(await L.bizcityLatestDocRead(8, "TL-101"), null, "tenant khác không thấy");
  });

  it("thẻ mời: offered ⇒ pending ≤ 15 phút; setBookState ⇒ đổi dòng mới nhất, xoá book-intent; offersWaiting gồm offered + expired", async () => {
    const intent = { contract: "book-intent@1", lines: [{ kind: "CHI", amount: 1320000 }] };
    const id = await L.bizcityLogDocRead({ tenantId: 9, accountId: "acc-9", threadId: "th-9", subjectRef: "TL-200", media: "image", bookState: "offered", bookIntent: intent });
    const p = await L.bizcityPendingBookOffer("acc-9", "th-9");
    assert.equal(p?.id, id);
    assert.deepEqual(p?.bookIntent, intent);
    assert.ok(p?.offeredAt);
    assert.equal(await L.bizcityPendingBookOffer("acc-9", "th-9", Date.now() + 16 * 60_000), null, "quá 15 phút");
    assert.equal(await L.bizcityPendingBookOffer("acc-9", "th-khac"), null);

    await L.bizcitySetBookState(9, "TL-200", "recorded", { family: "cashbook", refs: ["TC-12"], reason: "ok" });
    const r = (await L.bizcityLatestDocRead(9, "TL-200"))!;
    assert.equal(r.bookState, "recorded");
    assert.equal(r.bookIntent, null);
    assert.deepEqual(r.bookRefs, ["TC-12"]);
    assert.equal(r.bookFamily, "cashbook");
    assert.equal(await L.bizcityPendingBookOffer("acc-9", "th-9"), null);

    await L.bizcityLogDocRead({ tenantId: 9, accountId: "acc-9", threadId: "th-9", subjectRef: "TL-201", media: "image", bookState: "offered", bookIntent: intent });
    await L.bizcityLogDocRead({ tenantId: 9, accountId: "acc-9", threadId: "th-9", subjectRef: "TL-202", media: "image", bookState: "offered", bookIntent: intent });
    await L.bizcitySetBookState(9, "TL-202", "expired");
    const w = await L.bizcityOffersWaiting("acc-9", new Date(Date.now() - 3600_000).toISOString());
    assert.deepEqual(w.map((x) => [x.subjectRef, x.bookState]), [["TL-201", "offered"], ["TL-202", "expired"]]);
  });

  it("gom ngày: Σ by_status = files; doc_type ngoài danh sách ⇒ unknown; pdf scan tách; gate trượt đếm; last7 đủ 7 ngày", async () => {
    await L.bizcityLogDocRead({ tenantId: 11, accountId: "acc-11", subjectRef: "TL-301", media: "pdf", method: "text_layer", status: "full", docType: "contract", docTypeConf: 0.95, ms: 1000 });
    await L.bizcityLogDocRead({ tenantId: 11, accountId: "acc-11", subjectRef: "TL-302", media: "pdf", method: "ocr", status: "failed", docType: "lạ", ms: 3000, gates: { ocr_conf: "fail_low" } });
    await L.bizcityLogDocRead({ tenantId: 11, accountId: "acc-11", subjectRef: "TL-303", media: "audio", method: "stt", status: "full", units: { stt_minute: 2.5 }, docType: "invoice", docTypeConf: 0.5, ms: 2000 });
    const d = await L.bizcityDocReadsDaily({ day: L.docReadsToday(), tenantId: 11 });
    assert.equal(d.totals.files, 3);
    assert.equal(Object.values(d.by_status).reduce((a, b) => a + b, 0), d.totals.files);
    assert.equal(d.totals.stt_minute, 2.5);
    assert.equal(d.totals.median_ms, 2000);
    assert.deepEqual(Object.keys(d.by_doc_type).sort(), ["contract", "invoice", "unknown"]);
    assert.equal(d.by_doc_type.contract?.sure_pct, 100);
    assert.equal(d.by_doc_type.invoice?.sure_pct, 0);
    assert.deepEqual(d.by_media.pdf, { files: 1, full_pct: 100 });
    assert.deepEqual(d.by_media.pdf_scan, { files: 1, full_pct: 0 });
    assert.equal(d.gate_fail.ocr_conf, 1);
    assert.equal(d.last7.length, 7);
    assert.equal(d.last7[6]?.day, L.docReadsToday());
    assert.equal(d.last7[6]?.files, 3);
    const all = await L.bizcityDocReadsDaily({ day: L.docReadsToday() });
    assert.ok(all.totals.files >= 3);
  });

  it("danh sách: lọc + phân trang bằng id; không có chữ / thẻ book-intent; số đã che", async () => {
    const page1 = await L.bizcityListDocReads({ day: L.docReadsToday(), tenantId: 11, limit: 2 });
    assert.equal(page1.items.length, 2);
    assert.ok(page1.next_cursor);
    const page2 = await L.bizcityListDocReads({ day: L.docReadsToday(), tenantId: 11, limit: 2, cursor: page1.next_cursor! });
    assert.equal(page2.items.length, 1);
    assert.equal(page2.next_cursor, null);
    assert.equal((await L.bizcityListDocReads({ tenantId: 11, status: "problem" })).items.length, 1);
    assert.equal((await L.bizcityListDocReads({ tenantId: 11, docType: "unknown" })).items[0]?.subject_ref, "TL-302");
    const raw = JSON.stringify(await L.bizcityListDocReads({ limit: 200 }));
    assert.ok(!/"(text|ocr_text|body_md|book_intent|bookIntent)"\s*:/.test(raw));
    assert.ok(!raw.includes("acc-11"), "account đã che");
  });

  it("dọn: dòng quá 90 ngày bị xoá, dòng mới giữ", async () => {
    const old = new Date(Date.now() - 91 * 86_400_000).toISOString();
    await Db.getDb().run(
      "INSERT INTO cell_doc_reads (created_at, updated_at, day, tenant_id, account_id, subject_ref, media, pages_failed_json, book_refs_json, units_json, gates_json) VALUES (?, ?, '2000-01-01', 1, 'a', 'TL-1', 'image', '[]', '[]', '{}', '{}')",
      [old, old],
    );
    const n = await L.bizcityPruneDocReads();
    assert.equal(n, 1);
    assert.ok((await L.bizcityListDocReads({ limit: 200 })).items.length > 0);
  });

  it("thuần: gateFailed + aggregate rỗng", () => {
    assert.equal(L.gateFailed(false), true);
    assert.equal(L.gateFailed("pass"), false);
    assert.equal(L.gateFailed("fail_x"), true);
    assert.equal(L.gateFailed(true), false);
    const e = L.bizcityAggregateDocReads("2026-10-25", []);
    assert.equal(e.totals.files, 0);
    assert.deepEqual(e.by_status, {});
  });
});
