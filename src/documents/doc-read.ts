/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B2 / B3 / B5 / B7 (doc 10, D140-1/2/3) — new file: the read ladder `doc-read@1`.
// Every file the owner sends comes out as numbered pages with a method and a quality score — or says which pages could not be read and why. Never "" in silence.
//   image ⇒ OCR (gateway op, purpose ocr ⇒ vision ⇒ sidecar) ⇒ low quality ⇒ the image cut in two halves (8 % overlap), each read again
//   pdf   ⇒ the text layer per page; a page with < 150 chars (0 included — the scanned PDF that used to come back empty) ⇒ rendered at 2.0 ⇒ OCR; ≤ autoPages now, the rest `pending`
//   office / text ⇒ the existing extractors (+ old .doc/.xls/.ppt through LibreOffice when that module is present)
// One OCR call = one page / one tile (R-PROMPT-CHAIN PC-1). Page results are cached by the sha256 of the rendered image (`ocr:` keys in the image description store).
import { createHash } from "node:crypto";
import { createLogger } from "../shared/logger.js";

const log = createLogger("doc-read");

export const DOC_READ_CONTRACT = "doc-read@1";
/** pages read by OCR right away for one file (D140-3, Q140-2 = 30); the rest are returned as `pending` for the background pass */
export const DOC_READ_AUTO_PAGES = 30;
/** a PDF longer than this is never OCR'd past it (D140-3) */
export const DOC_READ_MAX_PAGES = 300;
/** a page with fewer chars than this in its text layer is read as an image (same mark as the old sparse-page rule; 0 chars now included) */
export const DOC_READ_SPARSE_CHARS = 150;
export const DOC_READ_OCR_SCALE = 2.0;
export const DOC_READ_CONCURRENCY = 3;
/** below this the image is cut and read again (doc 10 §2 nấc 2) */
export const DOC_READ_RETRY_QUALITY = 0.6;
/** the longest side sent to the OCR model; bigger images are scaled down (never refused) */
export const DOC_READ_MAX_SIDE = 3000;
const MAX_SEND_BYTES = 7 * 1024 * 1024;

export type DocReadMedia = "image" | "pdf" | "office" | "text";
export type DocReadMethod = "text_layer" | "ocr" | "ocr_retry";
export type DocReadPage = { n: number; method: DocReadMethod; chars: number; text: string; quality: number; unclear: number; ms: number; cached: boolean; /** the model answered [NO_TEXT_DETECTED]: a blank / picture-only page — read, not failed */ blank?: boolean };
export type DocRead = {
  contract: typeof DOC_READ_CONTRACT;
  media: DocReadMedia;
  pages: DocReadPage[];
  pages_total: number;
  pages_read: number;
  pages_failed: number[];
  /** pages the model saw as having no text (blank / picture only): neither read text nor a failure */
  pages_blank?: number[];
  /** pages left for the background pass (beyond autoPages) */
  pending: number[];
  method: "text_layer" | "ocr" | "mixed" | "none";
  status: "full" | "partial" | "failed" | "skipped";
  reason: string | null;
  model: string;
  units: { ocr_page: number };
  ms: number;
};

/** one OCR call: text + the served model; `null` text = the call failed (never throws) */
export type OcrCall = (a: { tenantId: number; b64: string; mime: string; hint: string; key: string }) => Promise<{ text: string; model: string } | { error: string }>;
export type DocReadDeps = {
  ocr?: OcrCall;
  cacheGet?: (key: string) => Promise<string | null>;
  cacheSet?: (key: string, text: string, model: string) => Promise<void>;
  /** page renderer (tests inject); default @napi-rs/canvas */
  prepareImage?: (data: Buffer, mime: string) => Promise<{ data: Buffer; mime: string; width: number; height: number } | null>;
  cutImage?: (data: Buffer, mime: string) => Promise<{ data: Buffer; mime: string }[]>;
  extractOffice?: (data: Buffer, ext: string, maxChars: number) => Promise<string>;
  convertLegacy?: (data: Buffer, ext: string) => Promise<{ data: Buffer; ext: string } | null>;
  now?: () => number;
};
export type DocReadOpts = { tenantId: number; ref?: string; ocrAllowed?: boolean; autoPages?: number; onlyPages?: readonly number[]; maxChars?: number };

/** the OCR hint every page gets (doc 10 §2: verbatim, tables with " | ", handwriting kept per line, unsure parts marked) */
export const OCR_HINT =
  "Tài liệu tiếng Việt (hoá đơn, phiếu thu chi, hợp đồng, bản vẽ, chữ viết tay…). Chép NGUYÊN VĂN từng dòng, giữ số và dấu như in. " +
  "Bảng: mỗi hàng một dòng, các ô cách nhau bằng \" | \". Chữ viết tay hoặc chỗ mờ không chắc: ghi [không rõ] hoặc [không rõ: <đoán>] — không bịa. " +
  "Bản vẽ kỹ thuật: chép khung tên, kích thước, ghi chú; không mô tả hình vẽ.";

const UNCLEAR_RE = /\[không rõ[^\]]{0,80}\]/giu;

/**
 * Quality of one OCR answer, by code (the model's own score is not trusted). 0 = nothing read; [không rõ] marks lower it; a very short
 * answer for a whole page is suspicious. Pure.
 */
export function ocrQuality(text: string): { quality: number; unclear: number } {
  const t = String(text ?? "").trim();
  if (!t || /^\[NO_TEXT_DETECTED\]$/i.test(t)) return { quality: 0, unclear: 0 };
  const unclear = (t.match(UNCLEAR_RE) ?? []).length;
  const lines = Math.max(1, t.split(/\n/).filter((l) => l.trim()).length);
  let q = 1 - Math.min(0.8, (unclear / lines) * 1.5);
  if (t.length < 20) q = Math.min(q, 0.5);
  return { quality: Math.round(Math.max(0, q) * 100) / 100, unclear };
}

/** "[NO_TEXT_DETECTED]" ⇒ "" ; trims. Pure. */
export const cleanOcrText = (t: string): string => (/^\s*\[NO_TEXT_DETECTED\]\s*$/i.test(t ?? "") ? "" : String(t ?? "").replace(/\r/g, "").trim());

/** The pages as one text with the page markers the rest of the cell already reads ("=== Trang i/N ==="). Pure. */
export function docReadText(r: Pick<DocRead, "pages" | "pages_total" | "media">, maxChars = 400_000): string {
  if (r.media !== "pdf" && r.pages.length === 1) return r.pages[0]!.text.slice(0, maxChars);
  const out = r.pages
    .filter((p) => p.text.trim())
    .map((p) => `=== Trang ${p.n}/${r.pages_total}${p.method === "text_layer" ? "" : " (đọc chữ từ ảnh)"} ===\n${p.text}`)
    .join("\n\n");
  return out.length > maxChars ? `${out.slice(0, maxChars)}\n\n[... đã cắt bớt, tài liệu dài hơn]` : out;
}

/** The summary of a read: status, method, failed pages. Pure. */
export function finishRead(media: DocReadMedia, pages: DocReadPage[], total: number, failed: number[], pending: number[], model: string, units: number, ms: number, reason: string | null = null, blank: number[] = []): DocRead {
  const read = pages.filter((p) => p.text.trim()).length;
  const methods = new Set(pages.map((p) => (p.method === "text_layer" ? "text_layer" : "ocr")));
  const method: DocRead["method"] = methods.size === 0 ? "none" : methods.size > 1 ? "mixed" : (methods.values().next().value as "text_layer" | "ocr");
  const weak = pages.filter((p) => p.method !== "text_layer" && p.quality < DOC_READ_RETRY_QUALITY).map((p) => p.n);
  const failedAll = [...new Set([...failed.filter((n) => !blank.includes(n)), ...weak])].sort((a, b) => a - b).slice(0, 50);
  const status: DocRead["status"] = read === 0 ? (reason ? "skipped" : blank.length ? "skipped" : "failed") : failedAll.length || pending.length ? "partial" : "full";
  return { contract: DOC_READ_CONTRACT, media, pages, pages_total: total, pages_read: read, pages_failed: failedAll, pending, method, status, reason: read === 0 && !reason ? (blank.length ? "no_text_on_pages" : "unreadable") : reason, model, units: { ocr_page: units }, ms, ...(blank.length ? { pages_blank: blank } : {}) };
}

// ── default deps (lazy: the gateway pulls the provider stack) ───────────────────────────────────────────────────────────────
const defaultOcr: OcrCall = async (a) => {
  try {
    const { runOcr } = await import("../llm-gateway/ops/vision.js");
    const { imageRefOf } = await import("../llm-gateway/ops/shared.js");
    const image = imageRefOf({ b64: a.b64, mime: a.mime });
    if (!image) return { error: "invalid_image" };
    const r = await runOcr({ image, lang: "vi", promptHint: a.hint, model: "", maxTokens: 6000 }, { keyId: a.tenantId, caller: "doc_read", idempotencyKey: `dr:${a.key}`.slice(0, 200), strict: false });
    const body = (r.body ?? {}) as Record<string, unknown>;
    if (r.status === 200 && body.success === true) return { text: String(body.text ?? ""), model: String(body.model ?? "") };
    const e = (body.error ?? {}) as Record<string, unknown>;
    return { error: String(e.code ?? `ocr_${r.status}`) };
  } catch (err) {
    return { error: err instanceof Error ? err.message.slice(0, 80) : "ocr_error" };
  }
};
const defaultCacheGet = async (key: string): Promise<string | null> => (await import("../conversation/image-description-store.js")).getImageDescription(key).catch(() => null);
const defaultCacheSet = async (key: string, text: string, model: string): Promise<void> => {
  await (await import("../conversation/image-description-store.js")).saveImageDescription(key, text, model).catch(() => undefined);
};

/** decode ⇒ scale the longest side to ≤ DOC_READ_MAX_SIDE ⇒ JPEG/PNG the OCR op accepts; null when the image cannot be decoded */
async function defaultPrepare(data: Buffer, mime: string): Promise<{ data: Buffer; mime: string; width: number; height: number } | null> {
  try {
    const { createCanvas, loadImage } = await import("@napi-rs/canvas");
    const img = await loadImage(data);
    const w = img.width;
    const h = img.height;
    const ok = ["image/png", "image/jpeg", "image/jpg", "image/webp"].includes(mime.toLowerCase());
    const scale = Math.min(1, DOC_READ_MAX_SIDE / Math.max(w, h));
    if (ok && scale === 1 && data.length <= MAX_SEND_BYTES) return { data, mime, width: w, height: h };
    const cw = Math.max(1, Math.round(w * scale));
    const ch = Math.max(1, Math.round(h * scale));
    const canvas = createCanvas(cw, ch);
    canvas.getContext("2d").drawImage(img, 0, 0, cw, ch);
    return { data: canvas.toBuffer("image/jpeg", 88), mime: "image/jpeg", width: cw, height: ch };
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err), mime }, "Không giải mã được ảnh để đọc chữ");
    return null;
  }
}

/** two halves along the longest side with an 8 % overlap (doc 10 §2 nấc 2) */
async function defaultCut(data: Buffer, _mime: string): Promise<{ data: Buffer; mime: string }[]> {
  try {
    const { createCanvas, loadImage } = await import("@napi-rs/canvas");
    const img = await loadImage(data);
    const tall = img.height >= img.width;
    const full = tall ? img.height : img.width;
    const half = Math.ceil(full / 2);
    const over = Math.round(full * 0.08);
    const parts: { data: Buffer; mime: string }[] = [];
    for (const [start, len] of [[0, half + over], [half - over, full - (half - over)]] as const) {
      const cw = tall ? img.width : len;
      const ch = tall ? len : img.height;
      const canvas = createCanvas(cw, ch);
      const ctx = canvas.getContext("2d");
      if (tall) ctx.drawImage(img, 0, start, img.width, len, 0, 0, cw, ch);
      else ctx.drawImage(img, start, 0, len, img.height, 0, 0, cw, ch);
      parts.push({ data: canvas.toBuffer("image/jpeg", 90), mime: "image/jpeg" });
    }
    return parts;
  } catch {
    return [];
  }
}

const sha = (b: Buffer): string => createHash("sha256").update(b).digest("hex");

/** OCR one image (already a page / a photo): cache ⇒ OCR ⇒ (weak) two halves. Never throws. */
export async function bizcityOcrImage(data: Buffer, mime: string, n: number, o: DocReadOpts, d: DocReadDeps = {}): Promise<{ page: DocReadPage; model: string; calls: number; error?: string }> {
  const now = d.now ?? Date.now;
  const t0 = now();
  const prepared = await (d.prepareImage ?? defaultPrepare)(data, mime);
  if (!prepared) return { page: { n, method: "ocr", chars: 0, text: "", quality: 0, unclear: 0, ms: now() - t0, cached: false }, model: "", calls: 0, error: "image_decode_failed" };
  const key = `ocr:${sha(prepared.data)}`;
  const cached = await (d.cacheGet ?? defaultCacheGet)(key);
  if (cached) {
    const q = ocrQuality(cached);
    return { page: { n, method: "ocr", chars: cached.length, text: cached, quality: q.quality, unclear: q.unclear, ms: now() - t0, cached: true }, model: "", calls: 0 };
  }
  const ocr = d.ocr ?? defaultOcr;
  const first = await ocr({ tenantId: o.tenantId, b64: prepared.data.toString("base64"), mime: prepared.mime, hint: OCR_HINT, key: `${o.ref ?? "x"}:${n}:${key.slice(4, 16)}` });
  let calls = 1;
  if ("error" in first) {
    log.warn({ ref: o.ref, page: n, reason: first.error }, "Đọc chữ trang lỗi");
    return { page: { n, method: "ocr", chars: 0, text: "", quality: 0, unclear: 0, ms: now() - t0, cached: false }, model: "", calls, error: first.error };
  }
  const blank = /^\s*\[NO_TEXT_DETECTED\]\s*$/i.test(first.text ?? "");
  let text = cleanOcrText(first.text);
  let q = ocrQuality(text);
  let method: DocReadMethod = "ocr";
  // weak but not empty-because-blank ⇒ two halves, keep the better reading
  if (blank) return { page: { n, method: "ocr", chars: 0, text: "", quality: 0, unclear: 0, ms: now() - t0, cached: false, blank: true }, model: first.model, calls };
  if (text && q.quality < DOC_READ_RETRY_QUALITY) {
    const parts = await (d.cutImage ?? defaultCut)(prepared.data, prepared.mime);
    const texts: string[] = [];
    for (const [i, part] of parts.entries()) {
      const r = await ocr({ tenantId: o.tenantId, b64: part.data.toString("base64"), mime: part.mime, hint: OCR_HINT, key: `${o.ref ?? "x"}:${n}:h${i}:${key.slice(4, 14)}` });
      calls++;
      if (!("error" in r)) texts.push(cleanOcrText(r.text));
    }
    const joined = texts.filter(Boolean).join("\n");
    const q2 = ocrQuality(joined);
    if (joined && q2.quality > q.quality) {
      text = joined;
      q = q2;
      method = "ocr_retry";
    }
  }
  if (text && q.quality >= DOC_READ_RETRY_QUALITY) await (d.cacheSet ?? defaultCacheSet)(key, text, first.model);
  return { page: { n, method, chars: text.length, text, quality: q.quality, unclear: q.unclear, ms: now() - t0, cached: false }, model: first.model, calls };
}

/** an image file (photo of an invoice, handwriting, a drawing): one page */
export async function bizcityReadImage(data: Buffer, mime: string, o: DocReadOpts, d: DocReadDeps = {}): Promise<DocRead> {
  const now = d.now ?? Date.now;
  const t0 = now();
  if (o.ocrAllowed === false) return finishRead("image", [], 1, [], [], "", 0, now() - t0, "ocr_not_allowed");
  const r = await bizcityOcrImage(data, mime, 1, o, d);
  return finishRead("image", r.page.text ? [r.page] : [], 1, r.page.text ? [] : [1], [], r.model, r.page.cached ? 0 : r.calls > 0 ? 1 : 0, now() - t0, r.page.text ? null : (r.error ?? null));
}

type PdfDoc = { numPages: number; getPage: (n: number) => Promise<PdfPage> };
type PdfPage = {
  getTextContent: () => Promise<{ items: unknown[] }>;
  getViewport: (o: { scale: number }) => { width: number; height: number };
  render: (p: unknown) => { promise: Promise<void> };
  cleanup: () => void;
};
export type PdfOpen = (data: Buffer) => Promise<{ doc: PdfDoc; destroy: () => Promise<void> }>;

const defaultPdfOpen: PdfOpen = async (data) => {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(data) });
  const doc = (await task.promise) as unknown as PdfDoc;
  return { doc, destroy: () => task.destroy() };
};

/** text items of one pdf.js page ⇒ lines (item.hasEOL, as extract-document-text.ts) */
export function pageLines(items: readonly unknown[]): string {
  const lines: string[] = [];
  let cur = "";
  for (const it of items) {
    if (!it || typeof it !== "object" || !("str" in it)) continue;
    const s = String((it as { str: unknown }).str ?? "");
    cur += (cur && !cur.endsWith(" ") ? " " : "") + s;
    if ((it as { hasEOL?: boolean }).hasEOL) {
      lines.push(cur);
      cur = "";
    }
  }
  if (cur) lines.push(cur);
  return lines.join("\n").trim();
}

async function renderPage(page: PdfPage): Promise<Buffer> {
  const { createCanvas } = await import("@napi-rs/canvas");
  let scale = DOC_READ_OCR_SCALE;
  const base = page.getViewport({ scale: 1 });
  if (Math.max(base.width, base.height) * scale > DOC_READ_MAX_SIDE) scale = DOC_READ_MAX_SIDE / Math.max(base.width, base.height);
  const viewport = page.getViewport({ scale });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;
  return canvas.toBuffer("image/png");
}

/**
 * A PDF: text layer per page; sparse / empty pages ⇒ rendered ⇒ OCR (≤ autoPages now, the rest `pending`). `onlyPages` = the background pass / "đọc lại trang 7, 12".
 * Never throws: a broken file ⇒ status failed + reason.
 */
export async function bizcityReadPdf(data: Buffer, o: DocReadOpts, d: DocReadDeps & { open?: PdfOpen; render?: (page: PdfPage) => Promise<Buffer> } = {}): Promise<DocRead> {
  const now = d.now ?? Date.now;
  const t0 = now();
  let opened: Awaited<ReturnType<PdfOpen>>;
  try {
    opened = await (d.open ?? defaultPdfOpen)(data);
  } catch (err) {
    log.warn({ ref: o.ref, err: err instanceof Error ? err.message : String(err) }, "Không mở được PDF");
    return finishRead("pdf", [], 0, [], [], "", 0, now() - t0, "pdf_unreadable");
  }
  const { doc } = opened;
  try {
    const total = Math.min(doc.numPages, DOC_READ_MAX_PAGES);
    const only = o.onlyPages?.length ? new Set(o.onlyPages) : null;
    const pages: DocReadPage[] = [];
    const toOcr: number[] = [];
    for (let n = 1; n <= total; n++) {
      if (only && !only.has(n)) continue;
      const page = await doc.getPage(n);
      try {
        const text = pageLines((await page.getTextContent()).items);
        if (text) pages.push({ n, method: "text_layer", chars: text.length, text, quality: 1, unclear: 0, ms: 0, cached: false });
        if (text.length < DOC_READ_SPARSE_CHARS || only) toOcr.push(n); // "đọc lại trang 7" = OCR even when the page has a text layer
      } finally {
        page.cleanup();
      }
    }
    if (o.ocrAllowed === false) {
      const reason = pages.length ? null : "ocr_not_allowed";
      return finishRead("pdf", pages, total, toOcr.filter((n) => !pages.some((p) => p.n === n)), [], "", 0, now() - t0, reason);
    }
    const auto = o.onlyPages?.length ? toOcr.length : Math.max(0, o.autoPages ?? DOC_READ_AUTO_PAGES);
    const now_ = toOcr.slice(0, auto);
    const pending = toOcr.slice(auto);
    const failed: number[] = [];
    const blank: number[] = [];
    let units = 0;
    let model = "";
    for (let i = 0; i < now_.length; i += DOC_READ_CONCURRENCY) {
      const chunk = now_.slice(i, i + DOC_READ_CONCURRENCY);
      const results = await Promise.all(
        chunk.map(async (n) => {
          const page = await doc.getPage(n);
          try {
            const png = await (d.render ?? renderPage)(page);
            return await bizcityOcrImage(png, "image/png", n, o, d);
          } catch (err) {
            log.warn({ ref: o.ref, page: n, err: err instanceof Error ? err.message : String(err) }, "Không dựng được ảnh trang PDF");
            return { page: { n, method: "ocr" as const, chars: 0, text: "", quality: 0, unclear: 0, ms: 0, cached: false }, model: "", calls: 0, error: "render_failed" };
          } finally {
            page.cleanup();
          }
        }),
      );
      for (const r of results) {
        if (r.model) model = r.model;
        if (!r.page.cached && r.calls > 0) units++;
        if (!r.page.text) (r.page.blank ? blank : failed).push(r.page.n);
        // a text-layer fragment of the same page is replaced by the OCR reading (the scan holds the whole page)
        const idx = pages.findIndex((p) => p.n === r.page.n);
        if (r.page.text) {
          if (idx >= 0) pages[idx] = r.page;
          else pages.push(r.page);
        }
      }
    }
    pages.sort((a, b) => a.n - b.n);
    return finishRead("pdf", pages, doc.numPages, failed, pending, model, units, now() - t0, doc.numPages > DOC_READ_MAX_PAGES ? "too_many_pages" : null, blank);
  } finally {
    await opened.destroy().catch(() => undefined);
  }
}

const IMAGE_EXT = new Set(["jpg", "jpeg", "png", "webp", "gif", "bmp", "heic", "heif", "tif", "tiff"]);
const LEGACY = new Set(["doc", "xls", "ppt", "rtf"]);

/** Dispatch by extension / mime. Office and plain text keep the existing extractors (no OCR). Never throws. */
export async function bizcityReadDocument(file: { data: Buffer; ext: string; mime?: string }, o: DocReadOpts, d: DocReadDeps = {}): Promise<DocRead> {
  const now = d.now ?? Date.now;
  const t0 = now();
  let ext = file.ext.toLowerCase().replace(/^\./, "");
  const mime = (file.mime ?? "").toLowerCase();
  if (IMAGE_EXT.has(ext) || mime.startsWith("image/")) return bizcityReadImage(file.data, mime || `image/${ext === "jpg" ? "jpeg" : ext}`, o, d);
  if (ext === "pdf" || mime === "application/pdf") return bizcityReadPdf(file.data, o, d);
  let data = file.data;
  if (LEGACY.has(ext)) {
    const conv = d.convertLegacy ?? (async (b: Buffer, e: string) => {
      try {
        const mod = (await import("./legacy-office.js")) as { bizcityConvertLegacyOffice?: (b: Buffer, e: "doc" | "xls" | "ppt" | "rtf") => Promise<{ data: Buffer; ext: string } | null> };
        return mod.bizcityConvertLegacyOffice ? await mod.bizcityConvertLegacyOffice(b, e as "doc") : null;
      } catch {
        return null;
      }
    });
    const c = await conv(data, ext);
    if (!c) return finishRead("office", [], 1, [], [], "", 0, now() - t0, "legacy_office_unconverted");
    data = c.data;
    ext = c.ext;
  }
  try {
    const extract = d.extractOffice ?? (async (b: Buffer, e: string, max: number) => (await import("./extract-document-text.js")).extractDocumentText(b, e, undefined, false, max));
    const text = (await extract(data, ext, o.maxChars ?? 400_000)).trim();
    const media: DocReadMedia = ["docx", "xlsx", "pptx"].includes(ext) ? "office" : "text";
    return finishRead(media, text ? [{ n: 1, method: "text_layer", chars: text.length, text, quality: 1, unclear: 0, ms: now() - t0, cached: false }] : [], 1, text ? [] : [1], [], "", 0, now() - t0, text ? null : "empty_text");
  } catch (err) {
    return finishRead("office", [], 1, [], [], "", 0, now() - t0, `extract_failed:${err instanceof Error ? err.message.slice(0, 60) : "error"}`);
  }
}
