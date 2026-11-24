/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B2 / B3 / B5 — the read ladder with fake OCR / PDF / renderer (no network, no canvas).
import { test } from "node:test";
import assert from "node:assert/strict";
import { bizcityReadDocument, bizcityReadImage, bizcityReadPdf, docReadText, finishRead, ocrQuality, pageLines, type DocReadDeps, type OcrCall, type PdfOpen } from "./doc-read.js";

const noCache: Pick<DocReadDeps, "cacheGet" | "cacheSet" | "prepareImage"> = {
  cacheGet: async () => null,
  cacheSet: async () => undefined,
  prepareImage: async (data, mime) => ({ data, mime, width: 10, height: 20 }),
};

test("ocrQuality: empty / NO_TEXT = 0, unclear marks lower it, short text capped", () => {
  assert.equal(ocrQuality("").quality, 0);
  assert.equal(ocrQuality("[NO_TEXT_DETECTED]").quality, 0);
  assert.equal(ocrQuality("HOÁ ĐƠN GTGT\nTổng cộng: 1.320.000 đ\nNgày 20/10/2026").quality, 1);
  const weak = ocrQuality("dòng 1 [không rõ]\n[không rõ: 5tr]\ndòng 3");
  assert.equal(weak.unclear, 2);
  assert.ok(weak.quality < 0.6);
  assert.ok(ocrQuality("abc").quality <= 0.5);
});

test("pageLines joins pdf.js items by hasEOL", () => {
  assert.equal(pageLines([{ str: "Hợp" }, { str: "đồng", hasEOL: true }, { str: "Bên A" }, { notText: 1 }]), "Hợp đồng\nBên A");
});

test("image: one OCR call, cached when good", async () => {
  const calls: string[] = [];
  const saved: string[] = [];
  const ocr: OcrCall = async (a) => {
    calls.push(a.hint.slice(0, 10));
    return { text: "PHIẾU THU\nSố tiền: 5.000.000 đ\nNgười nộp: Nguyễn Văn Demo", model: "gemini/x" };
  };
  const r = await bizcityReadImage(Buffer.from("img"), "image/jpeg", { tenantId: 1, ref: "TL-1" }, { ...noCache, ocr, cacheSet: async (k) => void saved.push(k) });
  assert.equal(r.status, "full");
  assert.equal(r.pages.length, 1);
  assert.equal(r.units.ocr_page, 1);
  assert.equal(r.model, "gemini/x");
  assert.equal(calls.length, 1);
  assert.equal(saved.length, 1);
  assert.match(saved[0]!, /^ocr:[0-9a-f]{64}$/);
});

test("image: weak reading ⇒ two halves read again, the better one kept (ocr_retry)", async () => {
  let n = 0;
  const ocr: OcrCall = async () => {
    n++;
    if (n === 1) return { text: "x [không rõ]\n[không rõ]", model: "m" };
    return { text: n === 2 ? "Dòng trên rõ ràng: Tổng 1.200.000" : "Dòng dưới rõ ràng: VAT 120.000", model: "m" };
  };
  const r = await bizcityReadImage(Buffer.from("img"), "image/png", { tenantId: 1 }, { ...noCache, ocr, cutImage: async (d, m) => [{ data: d, mime: m }, { data: d, mime: m }] });
  assert.equal(n, 3);
  assert.equal(r.pages[0]!.method, "ocr_retry");
  assert.match(r.pages[0]!.text, /Tổng 1\.200\.000[\s\S]*VAT 120\.000/);
  assert.equal(r.status, "full");
});

test("image: cache hit ⇒ no OCR call, no unit", async () => {
  const r = await bizcityReadImage(Buffer.from("img"), "image/png", { tenantId: 1 }, { ...noCache, cacheGet: async () => "Đã đọc trước đó: Tổng 100.000", ocr: async () => assert.fail("no call") });
  assert.equal(r.units.ocr_page, 0);
  assert.equal(r.pages[0]!.cached, true);
});

test("image: OCR error ⇒ failed with reason, never throws", async () => {
  const r = await bizcityReadImage(Buffer.from("img"), "image/png", { tenantId: 1 }, { ...noCache, ocr: async () => ({ error: "llm_not_ready" }) });
  assert.equal(r.status, "skipped");
  assert.equal(r.reason, "llm_not_ready");
  assert.deepEqual(r.pages_failed, [1]);
});

test("image: OCR not allowed by the plan ⇒ skipped, no call", async () => {
  const r = await bizcityReadImage(Buffer.from("img"), "image/png", { tenantId: 1, ocrAllowed: false }, { ...noCache, ocr: async () => assert.fail("no call") });
  assert.equal(r.status, "skipped");
  assert.equal(r.reason, "ocr_not_allowed");
});

function fakePdf(pages: string[]): PdfOpen {
  return async () => ({
    doc: {
      numPages: pages.length,
      getPage: async (n: number) => ({
        getTextContent: async () => ({ items: pages[n - 1] ? [{ str: pages[n - 1], hasEOL: true }] : [] }),
        getViewport: () => ({ width: 100, height: 140 }),
        render: () => ({ promise: Promise.resolve() }),
        cleanup: () => undefined,
      }),
    },
    destroy: async () => undefined,
  });
}
const longText = "Điều 1. Nội dung hợp đồng ".repeat(10);

test("pdf: a fully scanned PDF (0 text items) is OCR'd — never empty (F4 fixed)", async () => {
  const ocr: OcrCall = async (a) => ({ text: `Trang quét số ${a.key.split(":")[1]}: Bên A cam kết thanh toán 40.000.000 đ`, model: "m" });
  const r = await bizcityReadPdf(Buffer.from("%PDF"), { tenantId: 1, ref: "TL-9" }, { ...noCache, ocr, open: fakePdf(["", "", ""]), render: async () => Buffer.from("png") });
  assert.equal(r.status, "full");
  assert.equal(r.method, "ocr");
  assert.equal(r.pages_read, 3);
  assert.equal(r.units.ocr_page, 3);
  assert.match(docReadText(r), /=== Trang 2\/3 \(đọc chữ từ ảnh\) ===/);
});

test("pdf: text pages keep the text layer, sparse pages OCR'd, the rest beyond autoPages pending", async () => {
  const ocr: OcrCall = async () => ({ text: "Chữ đọc từ ảnh trang quét, đủ dài để tin được", model: "m" });
  const r = await bizcityReadPdf(Buffer.from("%PDF"), { tenantId: 1, autoPages: 2 }, { ...noCache, ocr, open: fakePdf([longText, "", "", "", longText]), render: async () => Buffer.from("png") });
  assert.deepEqual(r.pages.map((p) => [p.n, p.method]), [[1, "text_layer"], [2, "ocr"], [3, "ocr"], [5, "text_layer"]]);
  assert.deepEqual(r.pending, [4]);
  assert.equal(r.status, "partial");
  assert.equal(r.method, "mixed");
  assert.equal(r.units.ocr_page, 2);
});

test("pdf: a page OCR fails ⇒ partial with pages_failed; onlyPages re-reads just those", async () => {
  const ocr: OcrCall = async (a) => (a.key.split(":")[1] === "2" ? { error: "timeout" } : { text: "Trang đọc được rõ ràng, đủ chữ", model: "m" });
  const r = await bizcityReadPdf(Buffer.from("%PDF"), { tenantId: 1 }, { ...noCache, ocr, open: fakePdf(["", "", ""]), render: async () => Buffer.from("png") });
  assert.equal(r.status, "partial");
  assert.deepEqual(r.pages_failed, [2]);
  const again = await bizcityReadPdf(Buffer.from("%PDF"), { tenantId: 1, onlyPages: [2] }, { ...noCache, ocr: async () => ({ text: "Đọc lại trang 2 thành công rõ ràng", model: "m" }), open: fakePdf(["", "", ""]), render: async () => Buffer.from("png") });
  assert.deepEqual(again.pages.map((p) => p.n), [2]);
  assert.equal(again.pages_failed.length, 0);
});

test("pdf: broken file ⇒ skipped pdf_unreadable", async () => {
  const r = await bizcityReadPdf(Buffer.from("x"), { tenantId: 1 }, { open: async () => { throw new Error("Invalid PDF"); } });
  assert.equal(r.status, "skipped");
  assert.equal(r.reason, "pdf_unreadable");
});

test("pdf: OCR not allowed ⇒ text pages only, empty pages listed as failed", async () => {
  const r = await bizcityReadPdf(Buffer.from("%PDF"), { tenantId: 1, ocrAllowed: false }, { ...noCache, open: fakePdf([longText, ""]), ocr: async () => assert.fail("no call") });
  assert.equal(r.pages.length, 1);
  assert.deepEqual(r.pages_failed, [2]);
  assert.equal(r.status, "partial");
});

test("document: office through the extractor; legacy .doc without converter ⇒ reason", async () => {
  const r = await bizcityReadDocument({ data: Buffer.from("x"), ext: "docx" }, { tenantId: 1 }, { extractOffice: async () => "Nội dung hợp đồng" });
  assert.equal(r.media, "office");
  assert.equal(r.status, "full");
  const legacy = await bizcityReadDocument({ data: Buffer.from("x"), ext: "doc" }, { tenantId: 1 }, { convertLegacy: async () => null });
  assert.equal(legacy.reason, "legacy_office_unconverted");
  const conv = await bizcityReadDocument({ data: Buffer.from("x"), ext: "xls" }, { tenantId: 1 }, { convertLegacy: async (d) => ({ data: d, ext: "xlsx" }), extractOffice: async (_d, e) => `ext=${e}` });
  assert.equal(conv.pages[0]!.text, "ext=xlsx");
});

test("finishRead: nothing read and no reason ⇒ failed unreadable", () => {
  const r = finishRead("image", [], 1, [1], [], "", 0, 5);
  assert.equal(r.status, "failed");
  assert.equal(r.reason, "unreadable");
});

// [2026-10-25 11:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 — production TL-7257: page 3 answered [NO_TEXT_DETECTED] (a stamp / picture page) and the file stayed "partial" forever. A blank page is READ, not failed.
test("pdf: a page the model sees as blank ⇒ pages_blank, NOT pages_failed; the file is full", async () => {
  const ocr: OcrCall = async (a) => (a.key.split(":")[1] === "3" ? { text: "[NO_TEXT_DETECTED]", model: "m" } : { text: "Trang có chữ đọc được rõ ràng, đủ dài", model: "m" });
  const r = await bizcityReadPdf(Buffer.from("%PDF"), { tenantId: 1 }, { ...noCache, ocr, open: fakePdf(["", "", ""]), render: async () => Buffer.from("png") });
  assert.deepEqual(r.pages_failed, []);
  assert.deepEqual(r.pages_blank, [3]);
  assert.equal(r.pages_read, 2);
  assert.equal(r.status, "full");
  const none = await bizcityReadPdf(Buffer.from("%PDF"), { tenantId: 1 }, { ...noCache, ocr: async () => ({ text: "[NO_TEXT_DETECTED]", model: "m" }), open: fakePdf(["", ""]), render: async () => Buffer.from("png") });
  assert.equal(none.status, "skipped");
  assert.equal(none.reason, "no_text_on_pages");
});
