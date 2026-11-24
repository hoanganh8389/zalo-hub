/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 10:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B4 / B9 / B12 / B8 — read-at-save of a SCAN (no longer `skipped no_text`) and of a PAPER photo with a short vision text;
// doc + read + points reach journal.meta.set (entry-meta@1.1), the vault body is md-reading@1, one read-log row per pass, OCR pages metered. All site / model calls faked.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setupTestEnv } from "../shared/test-env-setup.js";

setupTestEnv();
const { runEntryMetaJob, readAllPages } = await import("./entry-meta-extract.js");
const { finishRead } = await import("../documents/doc-read.js");
const { JOURNAL_TOOL } = await import("./types.js");
type HubMcpResult = import("../brain-core/mcp/hub-mcp-client.js").HubMcpResult;
type DocRead = import("../documents/doc-read.js").DocRead;

const ok = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { content: [{ type: "text", text: JSON.stringify({ success: true, data }) }], structuredContent: { success: true, data }, isError: false } });
const SCOPE = { keyId: 7, accountId: "100001", principalHash: "a".repeat(64), turnId: "em-TL-9" };
const WHO = { accountId: "100001", threadId: "u1" };
const NOW = () => new Date("2026-10-25T11:00:00Z");
const page = (n: number, text: string) => ({ n, method: "ocr" as const, chars: text.length, text, quality: 0.9, unclear: 0, ms: 1, cached: false });

function rig(mime: string, fileName: string) {
  const journal: { name: string; args: Record<string, unknown> }[] = [];
  const logs: Record<string, unknown>[] = [];
  const meters: number[] = [];
  const deps = {
    brain: {
      axis: { siteTools: [JOURNAL_TOOL.get, JOURNAL_TOOL.metaSet, JOURNAL_TOOL.vaultMaterialize].map((name) => ({ name })) },
      call: async (_s: unknown, name: string, args: Record<string, unknown>) => (journal.push({ name, args }), ok({ entry_id: 9, ref_code: "TL-9", rev: 1 })),
    },
    callSite: async (_s: unknown, name: string) =>
      name === "document.file.link" ? ok({ doc_code: "TL-9", file_name: fileName, mime, url: "https://site.test/s/9" }) : ok({ doc_code: "TL-9", text_ready: false, url: "https://site.test/s/9" }),
    downloadDoc: async () => ({ data: Buffer.from("%PDF-scan"), fileName }),
    extract: async () => "",
    ocrReady: () => true,
    logRead: async (row: Record<string, unknown>) => void logs.push(row),
    meterOcr: async (a: { units: number }) => void meters.push(a.units),
    now: NOW,
  };
  return { journal, logs, meters, deps };
}
const metaOf = (j: { name: string; args: Record<string, unknown> }[]) => j.filter((c) => c.name === JOURNAL_TOOL.metaSet).map((c) => c.args.meta as Record<string, unknown>);
const vaultOf = (j: { name: string; args: Record<string, unknown> }[]) => j.filter((c) => c.name === JOURNAL_TOOL.vaultMaterialize).map((c) => c.args);

const INVOICE_ANSWER = JSON.stringify({
  about: "Hoá đơn tiền điện tháng 10, tổng 1.320.000 đ.",
  points: ["Tổng thanh toán 1.320.000 đ"],
  doc: { type: "invoice", type_conf: 0.93, title: "Hoá đơn GTGT 0001234", date: "2026-10-20", fields: { subtotal: 1200000, vat: 120000, total: 1320000, seller_tax_id: "0100000000" } },
});

describe("PHASE-0.140 read-at-save with OCR", () => {
  it("scanned PDF ⇒ the ladder reads it ⇒ done with doc + read + ocr; vault body by page; log row + meter", async () => {
    const r = rig("application/pdf", "hoa-don-scan.pdf");
    const scan: DocRead = finishRead("pdf", [page(1, "HOÁ ĐƠN GIÁ TRỊ GIA TĂNG\nTổng: 1.320.000"), page(2, "Người mua hàng ký")], 2, [], [], "gemini/x", 2, 10);
    const out = await runEntryMetaJob({ scope: SCOPE, ref: "TL-9", title: "hoa-don-scan.pdf", who: WHO }, { ...r.deps, readFile: async () => scan, generate: async (p) => (assert.match(p, /HOÁ ĐƠN GIÁ TRỊ GIA TĂNG/), INVOICE_ANSWER) });
    assert.equal(out.status, "done");
    assert.equal(out.media, "document");
    assert.equal(out.doc?.type, "invoice");
    assert.equal(out.doc?.totals?.amount, 1_320_000, "totals filled by the gates from the fields");
    assert.equal(out.read?.method, "ocr");
    const [meta] = metaOf(r.journal);
    assert.equal((meta!.doc as Record<string, unknown>).type, "invoice");
    assert.deepEqual(meta!.points, ["Tổng thanh toán 1.320.000 đ"]);
    assert.match(String((meta!.ocr as Record<string, unknown>).text), /HOÁ ĐƠN/, "a scan's text is searchable through meta.ocr");
    const [v] = vaultOf(r.journal);
    assert.match(String(v!.body_md), /### Trang 1\/2 \(đọc chữ từ ảnh\)/);
    assert.match(String(v!.ai_notes), /## Thông tin chính/);
    assert.equal((v!.extraction as Record<string, unknown>).engine, "cell_ocr");
    assert.deepEqual(r.meters, [2]);
    assert.equal(r.logs.length, 1);
    assert.equal(r.logs[0]!.docType, "invoice");
    assert.equal(r.logs[0]!.status, "full");
    assert.equal(r.logs[0]!.media, "pdf");
    assert.ok(typeof r.logs[0]!.promptVersion === "string" && String(r.logs[0]!.promptVersion).length === 8);
    assert.ok(!JSON.stringify(r.logs[0]).includes("HOÁ ĐƠN"), "the read log never holds the text");
  });

  it("scan with nothing readable ⇒ skipped no_text (with the reason), logged", async () => {
    const r = rig("application/pdf", "trang-trang.pdf");
    const out = await runEntryMetaJob({ scope: SCOPE, ref: "TL-9", title: "x.pdf", who: WHO }, { ...r.deps, readFile: async () => finishRead("pdf", [], 3, [1, 2, 3], [], "", 0, 1), generate: async () => assert.fail("no model call") });
    assert.deepEqual(out, { status: "skipped", ref: "TL-9", code: "no_text" });
    assert.equal(r.logs[0]!.status, "skipped");
  });

  it("OCR not configured ⇒ skipped ocr_not_configured, no ladder", async () => {
    const r = rig("application/pdf", "scan.pdf");
    const out = await runEntryMetaJob({ scope: SCOPE, ref: "TL-9", title: "scan.pdf", who: WHO }, { ...r.deps, ocrReady: () => false, readFile: async () => assert.fail("no read") });
    assert.deepEqual(out, { status: "skipped", ref: "TL-9", code: "ocr_not_configured" });
  });

  it("readAllPages: 30 now, then rounds of 30 with a progress write between", async () => {
    const seen: (readonly number[] | undefined)[] = [];
    const progress: number[] = [];
    const total = 65;
    const read = async (_f: unknown, o: { onlyPages?: readonly number[] }) => {
      seen.push(o.onlyPages);
      const ns = o.onlyPages ?? Array.from({ length: 30 }, (_, i) => i + 1);
      const pending = o.onlyPages ? [] : Array.from({ length: total - 30 }, (_, i) => i + 31);
      return finishRead("pdf", ns.map((n) => page(n, `trang ${n} đủ chữ`)), total, [], pending, "m", ns.length, 1);
    };
    const r = await readAllPages({ scope: SCOPE, ref: "TL-9", title: "x", who: WHO }, { data: Buffer.from("x"), ext: "pdf" }, { readFile: read as never }, async (p) => void progress.push(p.pages_read));
    assert.equal(r.pages_read, 65);
    assert.equal(r.pending.length, 0);
    assert.equal(r.status, "full");
    assert.equal(r.units.ocr_page, 65);
    assert.deepEqual(seen.map((s) => s?.length ?? 0), [0, 30, 5]);
    assert.deepEqual(progress, [30, 60]);
  });

  it("a PAPER photo whose vision text is short ⇒ one OCR pass; the better text and its facts win", async () => {
    const r = rig("image/jpeg", "bill.jpg");
    const visionBody = { success: true, summary: "Ảnh hoá đơn", raw_text: JSON.stringify({ about: "Ảnh một hoá đơn.", ocr: { text: "HĐ" }, doc: { type: "bill" } }), model: "v" };
    const out = await runEntryMetaJob({ scope: SCOPE, ref: "TL-9", title: "bill.jpg", who: WHO }, {
      ...r.deps,
      visionReady: () => true,
      downloadImage: async () => ({ data: Buffer.from("img"), mediaType: "image/jpeg" }),
      vision: async () => ({ ok: true as const, body: visionBody }),
      readImage: async () => finishRead("image", [page(1, "CỬA HÀNG DEMO\nCà phê 30.000\nBánh 20.000\nTổng 50.000")], 1, [], [], "o", 1, 1),
      generate: async () => JSON.stringify({ about: "Bill cà phê", doc: { type: "bill", fields: { lines: [{ name: "Cà phê", amount: 30000 }, { name: "Bánh", amount: 20000 }], total: 50000 } } }),
    });
    assert.equal(out.status, "done");
    assert.equal(out.doc?.type, "bill");
    assert.equal(out.doc?.totals?.amount, 50_000);
    const [meta] = metaOf(r.journal);
    assert.match(String((meta!.ocr as Record<string, unknown>).text), /Tổng 50\.000/);
    assert.deepEqual(r.meters, [1]);
  });
});

// [2026-10-26 09:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 — a tenant whose site refuses the reading (old plugin / unwritable vault folder) is visible in the read log: reason "vault: <site message>", status stays full
describe("vault refusal is visible in the read log", () => {
  it("vault.materialize refused twice ⇒ the row says vault: <message>; the read is still done", async () => {
    const r = rig("application/pdf", "a.pdf");
    const refusing = {
      ...r.deps,
      brain: {
        ...r.deps.brain,
        call: async (_s: unknown, name: string, args: Record<string, unknown>) => {
          r.journal.push({ name, args });
          if (name === JOURNAL_TOOL.vaultMaterialize) return { ok: true, result: { isError: true, content: [{ type: "text", text: "x" }], structuredContent: { success: false, code: "MCP_QUERY_INVALID", message: "Kho bản đọc: không tạo được thư mục [uploads] …/bizcity-vault/9/documents/", error: { code: "MCP_QUERY_INVALID", message: "Kho bản đọc: không tạo được thư mục [uploads] …/bizcity-vault/9/documents/", retryable: false } } } } as HubMcpResult;
          return ok({ entry_id: 9, ref_code: "TL-9", rev: 1 });
        },
      },
    };
    const scan: DocRead = finishRead("pdf", [page(1, "Văn bản scan đủ dài để đọc được")], 1, [], [], "m", 1, 5);
    const out = await runEntryMetaJob({ scope: SCOPE, ref: "TL-9", title: "a.pdf", who: WHO }, { ...refusing, readFile: async () => scan, generate: async () => JSON.stringify({ about: "x", doc: { type: "other" } }) });
    assert.equal(out.status, "done");
    assert.equal(r.journal.filter((c) => c.name === JOURNAL_TOOL.vaultMaterialize).length, 2, "tried twice (the second lighter)");
    assert.equal(r.logs[0]!.status, "full");
    assert.match(String(r.logs[0]!.reason), /^vault: Kho bản đọc: không tạo được thư mục \[uploads\]/);
  });
});

// [2026-10-26 10:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 HOTFIX-IDEM — production: the retry used the same idempotency key (turnId:tool:1) so the Hub replayed the refusal; the retry MUST carry another turn id
describe("retries never reuse the idempotency key of the first call", () => {
  it("1.0 fallback of journal.meta.set and the lighter vault.materialize go out under their own turn ids", async () => {
    const seen: { name: string; turnId: string }[] = [];
    let metaCalls = 0;
    const refusedMeta = (): HubMcpResult => ({ ok: true, result: { isError: true, content: [{ type: "text", text: "x" }], structuredContent: { success: false, message: "Thông tin của dòng chưa đúng hình dạng: unknown_field:doc, unknown_field:points.", error: { code: "query_invalid", message: "Thông tin của dòng chưa đúng hình dạng: unknown_field:doc, unknown_field:points.", retryable: false } } } });
    const refusedVault = (): HubMcpResult => ({ ok: true, result: { isError: true, content: [{ type: "text", text: "x" }], structuredContent: { success: false, message: "Kho bản đọc: không ghi được", error: { code: "query_invalid", message: "Kho bản đọc: không ghi được", retryable: false } } } });
    const base = rig("application/pdf", "a.pdf");
    const deps = {
      ...base.deps,
      brain: {
        ...base.deps.brain,
        call: async (s: { turnId: string }, name: string) => {
          seen.push({ name, turnId: s.turnId });
          if (name === JOURNAL_TOOL.metaSet) return ++metaCalls === 1 ? refusedMeta() : ok({ entry_id: 9 });
          if (name === JOURNAL_TOOL.vaultMaterialize) return refusedVault();
          return ok({ entry_id: 9, ref_code: "TL-9" });
        },
      },
    };
    const scan: DocRead = finishRead("pdf", [page(1, "Văn bản scan đủ dài để đọc được")], 1, [], [], "m", 1, 5);
    await runEntryMetaJob({ scope: { ...SCOPE, keyId: 88 }, ref: "TL-9", title: "a.pdf", who: WHO }, { ...deps, readFile: async () => scan, generate: async () => JSON.stringify({ about: "x", doc: { type: "other" }, points: ["a"] }) });
    const metas = seen.filter((c) => c.name === JOURNAL_TOOL.metaSet);
    assert.equal(metas.length, 2);
    assert.notEqual(metas[0]!.turnId, metas[1]!.turnId, "meta.set retry needs its own key");
    const vaults = seen.filter((c) => c.name === JOURNAL_TOOL.vaultMaterialize);
    assert.equal(vaults.length, 2);
    assert.notEqual(vaults[0]!.turnId, vaults[1]!.turnId, "vault retry needs its own key");
  });
});
