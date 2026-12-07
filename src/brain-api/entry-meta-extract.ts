/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 06:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-V3 (= S133-Mb, ONE extraction path) — new file: read ONE saved row in the background and write
// what was read back to the site: journal.meta.set (entry-meta@1, source cell_auto) + vault.materialize (body_md = the source's own words, ai_notes = the model's).
//   image    ⇒ the gateway vision op (purpose `vision`, sidecar fallback, one `llm` ledger row per provider call — R-TOKEN-LEDGER-CELL)
//   document ⇒ the site's extracted text (document.text.read; none ⇒ the signed link + the cell parser) + ONE JSON call (purpose `summary`)
// Vision not configured ⇒ status `skipped` with the reason (never silent). Any failure ⇒ status `failed` with code · message · hint. Never throws.
// [2026-10-25 09:49 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B4 / B9 / B11 / B12 / B7 / B8 / B32 (doc 10, 20) — the same one path, read better:
//   · a document with NO text (a scanned PDF / a photo saved as a file) is no longer `skipped no_text`: the original goes through the read ladder (documents/doc-read.ts) — OCR page by
//     page, 30 pages at once, the rest in rounds of 30 with `read.progress` written between rounds (D140-3/17); only an unreadable file is still skipped / failed, with the reason;
//   · an image that IS a paper (doc.type ≠ photo/other) whose vision text came back short gets one more OCR pass (purpose ocr, cut in halves when weak);
//   · the same one model call also returns `doc` (DOC-TYPES-v1 type + fields) ⇒ code gates (doc-gates.ts) ⇒ entry-meta@1.1 doc · read · points (a site still on 1.0 ⇒ the 1.0 part is resent);
//   · the vault Markdown is md-reading@1 (source words by page; summary / key facts / unclear pages in ai_notes);
//   · every pass leaves one row in the cell read log (cell_doc_reads: no text, the counts of menu "Đọc tài liệu") and OCR pages are metered (tool "ocr");
//   · all model / tool ledger rows of the pass carry the file's ref (bizcityWithUsageSubject ⇒ token_ledger.subject_ref, D140-16).
import { createHash } from "node:crypto";
import { callSiteTool, listSiteTools, type SiteToolScope } from "../brain-core/mcp/site-tools.js";
import type { HubMcpResult } from "../brain-core/mcp/hub-mcp-client.js";
import { interpretMcpResult } from "../agent/tools/mcp-result.js";
import { createLogger } from "../shared/logger.js";
import { byOf, clipEntryMeta, clipPoints, clipQuestions, confidenceOf, errorMeta, isUnknown11, meta10, ocrTextOf, parseModelJson, salvageModelJson, withMeta11, withRereadKeywords, type EntryMeta } from "./entry-meta.js";
import { documentExtractPrompt, ENTRY_META_PROMPT_VERSION, imageExtractPrompt } from "./entry-meta-prompts.js";
import { clipDoc, clipPoints11, readMetaOf, type DocMeta, type ReadMeta } from "./doc-meta.js";
import { runDocGates } from "./doc-gates.js";
import { bizcityMdReading } from "./md-reading.js";
import { clockOf as recClock, isRecordingExtension, recordingDuration, type RecordingTranscript } from "../voice/recording-transcribe.js"; // [2026-11-14 01:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-C4 — voice recordings are read by STT
import { autoFolderOf } from "./auto-folder.js"; // [2026-10-26 12:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 — file the read paper into its Kho tri thức folder
import { get } from "./get.js";
import { metaSet, vaultMaterialize } from "./meta.js";
import type { BrainOpts } from "./types.js";
import { meterRead, readPlanGate, type PlanGate, type PlanGateInput, type ReadKind } from "./entry-meta-plan.js"; // [2026-12-07 10:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q3
import { bizcityReadDocument, bizcityReadImage, docReadText, finishRead, DOC_READ_AUTO_PAGES, type DocRead, type DocReadDeps, type DocReadOpts } from "../documents/doc-read.js";

const log = createLogger("entry-meta");

export const FILE_LINK_TOOL = "document.file.link";
export const TEXT_READ_TOOL = "document.text.read";
/** chars the model reads; the vault keeps more of the source (it is the source's own words) */
export const MODEL_READ_CHARS = 12_000;
export const VAULT_READ_CHARS = 60_000;
const PAGE = 6000;
/** [PHASE-0.140] an image text shorter than this, on a paper, gets one more OCR pass */
export const SHORT_IMAGE_TEXT = 40;
/** [PHASE-0.140] a site that answered "unknown_field:doc" is asked in 1.0 for this long */
const SITE_V10_TTL_MS = 60 * 60_000;

export type EntryMetaJob = { scope: SiteToolScope; ref: string; title: string; who: { accountId: string; threadId: string } };
export type VisionCall = (a: { tenantId: number; ref: string; b64: string; mime: string; prompt: string }) => Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; code: string; message: string }>;
/** [PHASE-0.140] one row of the cell read log (documents/doc-read-log.ts `bizcityLogDocRead` shape, loosely typed so brain-api does not import the DB layer) */
export type ReadLogRow = Record<string, unknown> & { tenantId: number; accountId: string; subjectRef: string; media: string };
export type ExtractDeps = {
  callSite?: (scope: SiteToolScope, name: string, args: Record<string, unknown>, readOnly: boolean) => Promise<HubMcpResult>;
  brain?: BrainOpts;
  visionReady?: () => boolean | Promise<boolean>;
  vision?: VisionCall;
  generate?: (prompt: string, ctx: { accountId: string; threadId: string }) => Promise<string>;
  downloadImage?: (url: string) => Promise<{ data: Buffer; mediaType: string } | null>;
  downloadDoc?: (url: string) => Promise<{ data: Buffer; fileName: string } | null>;
  extract?: (data: Buffer, ext: string, maxChars: number) => Promise<string>;
  now?: () => Date;
  /** [PHASE-0.140] the read ladder (tests inject); default documents/doc-read.ts */
  readFile?: (file: { data: Buffer; ext: string; mime?: string }, o: DocReadOpts) => Promise<DocRead>;
  readImage?: (data: Buffer, mime: string, o: DocReadOpts) => Promise<DocRead>;
  ocrReady?: () => boolean | Promise<boolean>;
  /** [PHASE-0.140] the read log + the OCR meter; default = the cell DB (null = off, tests) */
  logRead?: ((row: ReadLogRow) => Promise<unknown>) | null;
  meterOcr?: ((a: { tenantId: number; accountId: string; threadId: string; ref: string; units: number; model: string }) => Promise<void>) | null;
  /** [PHASE-0.140] file the paper into a Kho tri thức folder by NAME (site vault.move); null = off (tests); default = the site tool */
  autoFile?: ((ref: string, folderName: string) => Promise<boolean>) | null;
  /**
   * [2026-10-27 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B7 (doc 90 §1 EXTRACTING) — ONE journal.meta.set {status: pending, by.op: extract} when a real read starts (after the row
   * was found not done and the file readable), so the site can tell "đang đọc" from "chờ". Default = that site call; an injected `brain` (tests) ⇒ off unless given; null = off.
   */
  markExtracting?: ((scope: SiteToolScope, ref: string, at: Date) => Promise<unknown>) | null;
  /** [2026-11-14 01:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-C4 — STT of one recording (tests inject); default = the account's agent ⇒ voice/recording-transcribe.ts (gói + meter + segments with [m:ss]) */
  transcribe?: (job: EntryMetaJob, file: { data: Buffer; fileName: string; ext: string }) => Promise<RecordingTranscript>;
  /** seconds of a recording (tests inject); default = read from the file itself */
  recordingSeconds?: (data: Buffer, ext: string) => number;
  /** [2026-12-07 10:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q3 — the plan gate (entry-meta-plan.ts) and the per-file meter; an injected `brain` (tests) ⇒ off unless given; null = off */
  planGate?: ((i: PlanGateInput) => Promise<PlanGate>) | null;
  meterRead?: ((i: { tenantId: number; accountId: string; threadId: string; ref: string; kind: ReadKind }) => Promise<void>) | null;
};
// [2026-10-24 06:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-V3 — one model call per text document (with session 3f): the job answers what it read so a caller (auto-summary) can reuse it instead of a 2nd call.
// `points` (≤ 5, ≤ 600 chars) ride ONLY in this result — never to journal.meta.set (entry-meta@1 is strict). Codes: already · not_file · no_text · vision_not_configured ·
// image_download_failed · summary_empty · meta_set_failed · entry_meta_error · <vision code>; queue codes (extractEntryMetaNow): duplicate · daily_cap · off · mcp_not_configured.
// [2026-10-25 09:49 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 — points DO go to journal.meta.set now (entry-meta@1.1, ≤ 5 × 300; a 1.0 site gets them dropped); + `doc` / `read` / `media`
// on a done result so the delivery can decide the book offer (book-intent@1) without reading the row again. New codes: ocr_not_configured · pdf_unreadable · unreadable.
export type EntryMetaResult = { status: "done" | "skipped" | "failed"; ref: string; about?: string; /** [2026-10-28 01:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.145: the name + the 5–10 keywords just written, for the "đọc xong" message */ title?: string; keywords?: string[]; points?: string[]; code?: string; doc?: DocMeta; read?: ReadMeta; media?: "image" | "document" };

const defaultVision: VisionCall = async (a) => {
  const { runVision } = await import("../llm-gateway/ops/vision.js");
  const { imageRefOf } = await import("../llm-gateway/ops/shared.js");
  const ref = imageRefOf({ b64: a.b64, mime: a.mime });
  if (!ref) return { ok: false, code: "invalid_image", message: "Ảnh không hợp lệ." };
  const r = await runVision({ prompt: a.prompt, images: [ref], model: "", maxTokens: 2400 }, { keyId: a.tenantId, caller: "entry_meta", idempotencyKey: `em:${a.ref}`, strict: false });
  const body = (r.body ?? {}) as Record<string, unknown>;
  if (r.status === 200 && body.success === true) return { ok: true, body };
  const e = (body.error ?? {}) as Record<string, unknown>;
  return { ok: false, code: String(e.code ?? `vision_${r.status}`), message: String(e.message ?? "Đọc ảnh lỗi.").slice(0, 200) };
};
/** the gateway module is loaded lazily (brain-api is imported everywhere; the gateway pulls the provider stack) */
const defaultVisionReady = async (): Promise<boolean> => {
  try {
    return (await import("../llm-gateway/ops/vision.js")).visionReady();
  } catch {
    return false;
  }
};
const defaultOcrReady = async (): Promise<boolean> => {
  try {
    return (await import("../llm-gateway/ops/vision.js")).ocrReady();
  } catch {
    return false;
  }
};
const defaultLog = async (row: ReadLogRow): Promise<unknown> => {
  try {
    const { bizcityLogDocRead } = await import("../documents/doc-read-log.js");
    return await bizcityLogDocRead(row as never);
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Không ghi được nhật ký đọc tệp");
    return null;
  }
};
const defaultMeter = async (a: { tenantId: number; accountId: string; threadId: string; ref: string; units: number; model: string }): Promise<void> => {
  if (a.tenantId <= 0 || a.units <= 0) return;
  try {
    const { meterTool } = await import("../brain-core/usage/tool-usage.js");
    // unit "image": one OCR page = one page image sent to the model (doc 10 §6 `ocr_page`)
    await meterTool({ tenantId: a.tenantId, accountId: a.accountId, threadId: a.threadId, callId: `ocr-${a.ref}-${Date.now().toString(36)}`, tool: "ocr", provider: "cell", model: a.model, unit: "image" }, async () => ({ value: null, units: a.units, providerCostUsd: null }));
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Không ghi được số trang đọc chữ");
  }
};
/** run `fn` with every ledger row tagged with the file's ref (token_ledger.subject_ref); the module missing ⇒ just run */
async function withSubject<T>(ref: string, fn: () => Promise<T>): Promise<T> {
  try {
    const { bizcityWithUsageSubject } = await import("../brain-core/usage/subject-context.js");
    return await bizcityWithUsageSubject(ref, fn);
  } catch (err) {
    if (err instanceof Error && /Cannot find module|ERR_MODULE_NOT_FOUND/.test(err.message)) return fn();
    throw err;
  }
}

const isImageMime = (m: string): boolean => /^image\//i.test(m);
const isMediaMime = (m: string): boolean => /^(audio|video)\//i.test(m);
// [2026-11-14 01:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-C4 (Q149-3) — a recording ≤ 30 minutes is transcribed on its own; a longer one waits for a person's "Chép lời lại" (a reread)
export const STT_AUTO_MAX_SEC = 30 * 60;
const isVideoMime = (m: string): boolean => /^video\//i.test(m);
/** a voice recording: audio/* or, without a mime, a recording extension. Pure. */
export function isRecordingFile(mime: string, fileName: string): boolean {
  if (/^audio\//i.test(mime)) return true;
  // the private file store keeps .m4a as video/mp4 and .ogg / .opus as application/ogg: for those (and octet-stream / no mime) the recording extension decides
  if (mime && !/^(application\/(octet-stream|ogg)|video\/mp4)$/i.test(mime)) return false;
  return isRecordingExtension(extOf(fileName));
}
const STT_HINT: Record<string, string> = {
  stt_off: "Bật chuyển giọng nói thành chữ (STT) cho trợ lý ở trang Cấu hình rồi bấm Chép lời lại.",
  stt_unavailable: "Gói hoặc cấu hình chưa có dịch vụ chép lời — nhờ quản trị viên bật STT rồi bấm Chép lời lại.",
  too_long: "Cắt bản ghi âm thành các phần ngắn hơn 3 giờ rồi tải lên lại.",
  split_failed: "Xuất lại tệp sang m4a hoặc mp3 rồi tải lên lại.",
  empty: "Kiểm tra bản ghi có tiếng rõ, rồi bấm Chép lời lại.",
};
async function defaultTranscribe(job: EntryMetaJob, file: { data: Buffer; fileName: string; ext: string }): Promise<RecordingTranscript> {
  const { getAccount } = await import("../config/account-store.js");
  const { getAgentForAccount } = await import("../config/agent-store.js");
  const { transcribeRecording } = await import("../voice/recording-transcribe.js");
  const acc = await getAccount(job.who.accountId);
  if (!acc) return { ok: false, code: "stt_unavailable", message: "Không thấy số Zalo của kho này để chép lời.", sec: 0 };
  const agent = await getAgentForAccount(acc.agentId);
  return transcribeRecording({ tenantId: acc.tenantId, agent }, file, { accountId: acc.id, threadId: job.who.threadId, callId: `stt-${job.ref}-${Date.now().toString(36)}` });
}
const extOf = (name: string): string => (/\.([a-z0-9]{1,8})$/i.exec(name.trim())?.[1] ?? "").toLowerCase();
const v10Until = new Map<number, number>();

/** Pure: entry-meta of an image from the model JSON + the gateway body (summary / ocr_text / entities as fallbacks). */
export function imageMetaOf(body: Record<string, unknown>, now: Date): { meta: EntryMeta; ocr: string; about: string } {
  const model = parseModelJson(typeof body.raw_text === "string" ? body.raw_text : "") ?? {};
  const ocr = ocrTextOf(model, body);
  const merged: Record<string, unknown> = {
    ...model,
    about: typeof model.about === "string" && model.about.trim() ? model.about : body.summary,
    ocr: { text: ocr, lang: (model.ocr as Record<string, unknown> | undefined)?.lang ?? "", pages: 1 },
    entities: Array.isArray(model.entities) ? model.entities : body.entities,
  };
  const meta = clipEntryMeta(merged);
  const conf = confidenceOf(model.confidence ?? body.confidence);
  return { meta: { ...meta, status: "done", by: byOf(String(body.model ?? ""), "vision.analyze", now, conf) }, ocr, about: meta.about ?? "" };
}

/** Pure: entry-meta of a text document from the model answer (not JSON ⇒ the plain answer becomes `about`, nothing else is guessed). */
export function documentMetaOf(answer: string, now: Date): EntryMeta {
  // [2026-10-24 06:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-V3 — a JSON cut by the output cap is salvaged (about + whole points), never stored as raw JSON text
  const model = parseModelJson(answer) ?? salvageModelJson(answer);
  const meta = model ? clipEntryMeta({ ...model, ocr: undefined }) : clipEntryMeta({ about: answer.replace(/\s+/g, " ") });
  return { ...meta, status: "done", by: byOf("", "document.summary", now, model ? confidenceOf(model.confidence) : 0.4) };
}

/** Pure: the summary points of a document answer (JSON `points`), clipped; [] when absent / not JSON. Never part of entry-meta@1. */
export function documentPointsOf(answer: string): string[] {
  return clipPoints((parseModelJson(answer) ?? salvageModelJson(answer))?.points);
}

/** [PHASE-0.140] Pure: the `doc` of a model answer (JSON `doc`), clipped and gated; null when absent. */
export function documentDocOf(answer: string, now: Date): { doc: DocMeta | null; gates: Record<string, boolean> } {
  const raw = (parseModelJson(answer) ?? {}).doc;
  const doc = clipDoc(raw);
  if (!doc) return { doc: null, gates: {} };
  return runDocGates(doc, now);
}

export async function runEntryMetaJob(job: EntryMetaJob, d: ExtractDeps = {}): Promise<EntryMetaResult> {
  return withSubject(job.ref.toUpperCase(), () => runEntryMetaJobInner(job, d));
}

async function runEntryMetaJobInner(job: EntryMetaJob, d: ExtractDeps): Promise<EntryMetaResult> {
  const now = d.now ?? (() => new Date());
  const t0 = now().getTime();
  const call = d.callSite ?? ((s: SiteToolScope, n: string, a: Record<string, unknown>, ro: boolean) => callSiteTool(s, n, a, { readOnly: ro }));
  const listed = d.brain ? null : await listSiteTools(job.scope).catch(() => null);
  const bo: BrainOpts = d.brain ?? { axis: { siteTools: listed?.ok ? listed.tools : undefined } };
  const ref = job.ref.toUpperCase();
  // [PHASE-0.140] one read-log row per pass (no text); filled along the way, written once at the end (not for "already" / not a file)
  const logRow: ReadLogRow = { tenantId: job.scope.keyId, accountId: job.who.accountId, threadId: job.who.threadId, channel: "zalo", journalRef: ref, subjectRef: ref, media: "text", contractVersion: "entry-meta@1.1", promptVersion: ENTRY_META_PROMPT_VERSION, attempt: 1 };
  let logIt = false;
  let meterKind: ReadKind | null = null; // PHASE-0.153 S153-Q3: set once the plan gate passed; a done read counts one unit of read_image / read_document
  const settle = async (r: EntryMetaResult): Promise<EntryMetaResult> => {
    if (r.status === "done" && meterKind) {
      const m = d.meterRead !== undefined ? d.meterRead : d.brain ? null : meterRead;
      if (m) await m({ tenantId: job.scope.keyId, accountId: job.who.accountId, threadId: job.who.threadId, ref, kind: meterKind }).catch(() => undefined);
    }
    if (logIt && d.logRead !== null) {
      logRow.status = r.status === "done" ? (logRow.status === "partial" ? "partial" : "full") : r.status;
      if (r.status !== "done") logRow.reason = r.code ?? null;
      logRow.ms = now().getTime() - t0;
      await (d.logRead ?? defaultLog)(logRow).catch(() => undefined);
    }
    return r;
  };
  // [2026-10-25 06:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.137 — a refused write used to leave the row "pending" with NO trace; say why (code + message of the site), so a stuck file can be diagnosed from the log
  // [PHASE-0.140] entry-meta@1.1 first; a 1.0 site ("unknown_field:doc") ⇒ the 1.0 part again, and 1.0 for this site for an hour
  // [2026-10-27 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B8 (B-12) — a person's "Đọc lại": an empty keyword list is sent explicitly so the old keywords do not survive
  let reread = false;
  const write = async (metaIn: EntryMeta): Promise<boolean> => {
    const meta = withRereadKeywords(metaIn, reread);
    const v10 = (v10Until.get(job.scope.keyId) ?? 0) > Date.now();
    let r = await metaSet(job.scope, { ref, meta: (v10 ? meta10(meta) : meta) as Record<string, unknown>, source: "cell_auto" }, bo);
    if (!r.ok && !v10 && isUnknown11(r.code, r.message) && (meta.doc || meta.read || meta.points || meta.questions)) {
      v10Until.set(job.scope.keyId, Date.now() + SITE_V10_TTL_MS);
      log.info({ ref }, "Site còn entry-meta@1.0 - gửi lại phần 1.0");
      // [2026-10-26 10:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 HOTFIX-IDEM — the site call's idempotency key is `turnId:tool:1`: the retry inside the SAME read used the SAME key, so the Hub answered with the cached
      // refusal (the log kept saying "unknown_field:doc, unknown_field:points" and the row stayed failed). A different turn id ⇒ a real second call. Production proof: 25 meta_set_failed rows on 4 tenants.
      r = await metaSet({ ...job.scope, turnId: `${job.scope.turnId}-v10` }, { ref, meta: meta10(meta) as Record<string, unknown>, source: "cell_auto" }, bo);
    }
    if (!r.ok) log.warn({ ref, code: r.code, message: String(r.message ?? "").slice(0, 200) }, "Site từ chối ghi thông tin đọc - hàng vẫn ở trạng thái chờ");
    return r.ok;
  };
  const fail = async (status: "failed" | "skipped", code: string, message: string, hint: string, op: string): Promise<EntryMetaResult> => {
    await write(errorMeta(status, code, message, hint, byOf("", op, now())));
    log.info({ ref, status, code, reason: message.slice(0, 200) }, "Đọc lúc lưu: không xong"); // [2026-10-28 12:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 runtime trace — provider_error on every tenant said nothing about WHY; the message (already clipped, no content) joins the log
    return settle({ status, ref, code });
  };
  /** what was read, even when the site refused the write (the caller may still use it) */
  const result = (ok: boolean, about: string | undefined, points?: string[], extra: Pick<EntryMetaResult, "doc" | "read" | "media" | "title" | "keywords"> = {}): Promise<EntryMetaResult> =>
    settle({ status: ok ? "done" : "failed", ref, ...(about ? { about } : {}), ...(points?.length ? { points } : {}), ...(ok ? {} : { code: "meta_set_failed" }), ...extra });
  // [2026-10-25 11:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 — production: vault.materialize answered MCP_QUERY_INVALID for TL-7257 and nothing said why (no log, "Bản đọc: chưa có").
  // Now the code + message of the site are logged, and ONE retry goes out lighter (no sidecar, AI notes ≤ 2 400 chars) so the reading is saved even when the extras are what the door refuses.
  const saveVault = async (scope: SiteToolScope, args: Parameters<typeof vaultMaterialize>[1], opts: BrainOpts): Promise<Awaited<ReturnType<typeof vaultMaterialize>>> => {
    let r = await vaultMaterialize(scope, args, opts);
    if (r.ok) return r;
    log.warn({ ref, code: r.code, message: String(r.message ?? "").slice(0, 240), bodyChars: args.body_md.length, notesChars: (args.ai_notes ?? "").length }, "Site từ chối lưu bản đọc - thử lại gọn hơn");
    const { sidecar: _drop, ...rest } = args;
    r = await vaultMaterialize({ ...scope, turnId: `${scope.turnId}-lite` }, { ...rest, ai_notes: (args.ai_notes ?? "").slice(0, 2400) }, opts); // a new idempotency key, or the Hub replays the first answer
    // [2026-10-26 09:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 — two environments (the bizcity.vn multisite + client sites that installed the plugin): the READ LOG says WHICH tenant could not save its reading and why
    // (the status stays full / partial — the reading itself was fine), so the dashboard shows a tenant on an old plugin or with an unwritable vault folder without digging through logs
    if (!r.ok) logRow.reason = `vault: ${String(r.message ?? r.code ?? "refused").slice(0, 160)}`;
    if (!r.ok) log.warn({ ref, code: r.code, message: String(r.message ?? "").slice(0, 240) }, "Site vẫn từ chối bản đọc - bỏ qua (meta đã ghi)");
    return r;
  };
  // [2026-10-26 12:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 — the paper's kind ⇒ its folder, only when the row has none yet (the owner's own choice wins); vault.move takes a NAME, so the owner's numbering does not matter
  const autoFile = async (doc: DocMeta | null, alreadyFiled: boolean): Promise<void> => {
    if (d.autoFile === null || alreadyFiled) return;
    const name = autoFolderOf(doc);
    if (!name) return;
    try {
      const ok = d.autoFile
        ? await d.autoFile(ref, name)
        : interpretMcpResult(await call(job.scope, "vault.move", { id: `src:${ref}`, folder: name }, false)).kind === "ok";
      log.info({ ref, folder: name, docType: doc?.type, ok }, ok ? "Tự xếp tệp vào thư mục theo loại tài liệu" : "Site không xếp được tệp vào thư mục (tên chưa có trong danh sách của chủ?) - để nguyên");
    } catch (err) {
      log.warn({ ref, folder: name, err: err instanceof Error ? err.message : String(err) }, "Tự xếp thư mục lỗi - bỏ qua");
    }
  };
  const noteDoc = (doc: DocMeta | null, gates: Record<string, boolean>): void => {
    if (!doc) return;
    logRow.docType = doc.type;
    logRow.docTypeConf = doc.type_conf ?? null;
    logRow.sensitive = !!doc.sensitive;
    logRow.gates = gates;
    if (Object.values(gates).some((g) => g === false) || (doc.uncertain?.length ?? 0) > 0) logRow.hardCase = true;
  };
  const noteRead = (r: DocRead): void => {
    logRow.pagesTotal = r.pages_total;
    logRow.pagesRead = r.pages_read;
    logRow.pagesFailed = r.pages_failed;
    logRow.method = r.method === "none" ? "none" : r.method;
    logRow.units = { ocr_page: r.units.ocr_page };
    if (r.model) logRow.model = r.model;
    if (r.status === "partial") {
      logRow.status = "partial";
      logRow.hardCase = true;
    }
  };
  const meter = async (units: number, model: string): Promise<void> => {
    if (units > 0 && d.meterOcr !== null) await (d.meterOcr ?? defaultMeter)({ tenantId: job.scope.keyId, accountId: job.who.accountId, threadId: job.who.threadId, ref, units, model });
  };
  try {
    const row = await get(job.scope, { ref }, bo);
    const stored = row.ok && row.row.meta && typeof row.row.meta === "object" ? (row.row.meta as Record<string, unknown>) : null;
    // [2026-10-28 03:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 (chủ 28/10: "việc vào kho của những tài liệu khác cũng bị kẹt" — Vào kho cam "bản đọc mới hơn bản đã học", chờ bấm "Học lại bản mới")
    // A file that was ALREADY learned (L2, the graph was built from the raw text) gets a newer readable copy ⇒ the site marks its index stale. The cell asks the same door as the button
    // (document.learn.set L2) ONCE after the copy is saved — only for a row that is already at L2 (never raises a file to L2 on its own). A refusal / error is logged, never fails the read.
    const learned = row.ok && String((row.row as { learning?: { level?: unknown } }).learning?.level ?? "") === "L2";
    const relearn = async (): Promise<void> => {
      if (!learned) return;
      try {
        const r = interpretMcpResult(await call(job.scope, "document.learn.set", { doc_code: ref, level: "L2" }, false));
        log.info({ ref, ok: r.kind === "ok" }, "Đọc lúc lưu: học lại bản đọc mới (tài liệu đã học L2)");
      } catch (err) {
        log.warn({ ref, err: err instanceof Error ? err.message : String(err) }, "Đọc lúc lưu: không yêu cầu học lại được - bỏ qua");
      }
    };
    if (stored?.status === "done") return { status: "done", ref, code: "already", ...(typeof stored.about === "string" && stored.about ? { about: stored.about } : {}) };
    const link = interpretMcpResult(await call(job.scope, FILE_LINK_TOOL, { doc_code: ref }, true));
    if (link.kind !== "ok") return { status: "skipped", ref, code: "not_file" }; // a note / sheet row: nothing to read here
    const mime = String(link.data.mime ?? "");
    const url = typeof link.data.url === "string" ? link.data.url : "";
    const fileName = String(link.data.file_name ?? job.title);
    // [2026-11-14 01:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-C4 — a video used to return here WITHOUT writing, so a video uploaded on the web stayed "pending" (swept again and again); now it says "skipped" once.
    // A voice recording is no longer skipped: it is transcribed below (after the reread stamp is read).
    if (isVideoMime(mime) && !isRecordingFile(mime, fileName)) return fail("skipped", "video_not_read", "Video chưa được đọc thành chữ — bản gốc vẫn xem và tải được.", "Tải video về để xem; cần lời thoại thì gửi riêng tệp âm thanh.", "doc.read");
    if (isMediaMime(mime) && !isRecordingFile(mime, fileName)) return { status: "skipped", ref, code: "not_file" };
    // [2026-12-07 10:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q3 — the key's plan decides BEFORE any download / model call (owner 07/12: Free inside its limits reads, expired / over the limit
    // does not); a refusal is written as `failed plan_*` with the four fields, so the row says why and the sweep retries it when the plan reopens. A recording keeps its own STT gate.
    if (!isRecordingFile(mime, fileName)) {
      const kind: ReadKind = isImageMime(mime) || (!mime && /^(jpe?g|png|webp|gif|heic)$/.test(extOf(fileName))) ? "image" : "document";
      const gate = d.planGate !== undefined ? d.planGate : d.brain ? null : readPlanGate;
      if (gate) {
        const g = await gate({ tenantId: job.scope.keyId, accountId: job.who.accountId, threadId: job.who.threadId, kind, now: now() });
        if (!g.ok) return fail("failed", g.code, g.message, g.hint, "plan");
      }
      meterKind = kind;
    }
    const runId = `em_${ref}_${now().getTime().toString(36)}`.slice(0, 64);
    logIt = true;
    logRow.mime = mime;
    // [2026-10-27 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B7/B8 — read the reread stamp BEFORE the start mark overwrites `by`; then ONE cheap start mark (own turn id: the Hub
    // keys a site call by turnId:tool, the final write must not be answered with this one's cached reply). A failed mark never stops the read.
    reread = String((stored?.by as Record<string, unknown> | undefined)?.op ?? "") === "reread";
    const mark = d.markExtracting !== undefined ? d.markExtracting : d.brain ? null : (s: SiteToolScope, r: string, at: Date) => metaSet({ ...s, turnId: `${s.turnId}-x` }, { ref: r, meta: { status: "pending", by: byOf("", "extract", at) }, source: "cell_auto" }, bo);
    if (mark) await mark(job.scope, ref, now()).catch(() => undefined);

    // [2026-11-14 01:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-C4 (doc 10 §3) — a voice recording: the reading is the transcript with [m:ss] marks; title / about / keywords from the same reading prompt as a text document
    if (isRecordingFile(mime, fileName)) {
      logRow.media = "audio";
      const file = url ? await (d.downloadDoc ?? (await import("../shared/download-document.js")).downloadDocument)(url).catch(() => null) : null;
      if (!file) return fail("failed", "audio_download_failed", "Không tải được bản ghi âm để chép lời.", "Thử Chép lời lại sau ít phút.", "stt");
      const ext = extOf(file.fileName) || extOf(fileName) || extOf(job.title) || "m4a";
      const sec = (d.recordingSeconds ?? ((b: Buffer, e: string) => recordingDuration(b, e).sec))(file.data, ext);
      if (sec > STT_AUTO_MAX_SEC && !reread) return fail("skipped", "stt_long", `Ghi âm dài ${recClock(sec)} (hơn 30 phút) nên chưa tự chép lời.`, "Bấm Chép lời lại để chép lời tệp này (tính phí theo phút).", "stt");
      const tr = await (d.transcribe ?? defaultTranscribe)(job, { data: file.data, fileName: file.fileName || fileName, ext });
      if (!tr.ok) return fail(tr.code === "stt_off" || tr.code === "stt_unavailable" ? "skipped" : "failed", tr.code, tr.message, STT_HINT[tr.code] ?? "Thử Chép lời lại sau ít phút.", "stt");
      logRow.method = "stt";
      const gen = d.generate ?? (await import("./entry-meta-generate.js")).generateDocumentReading;
      const answer = await gen(documentExtractPrompt(ref, job.title, tr.text.slice(0, MODEL_READ_CHARS), tr.text.length > MODEL_READ_CHARS), job.who);
      const base: EntryMeta = answer.trim() ? documentMetaOf(answer, now()) : { status: "done", about: tr.text.replace(/\[[0-9:]+[^\]]*\]\s*/g, "").slice(0, 280), by: byOf("", "stt", now()) };
      const points = answer.trim() ? documentPointsOf(answer) : [];
      const read: ReadMeta = { status: tr.failedSegments > 0 ? "partial" : "full", method: "stt", pages: tr.segments, pages_read: tr.segments - tr.failedSegments, pages_failed: [] };
      if (!(await write(withMeta11(base, { read, points })))) return result(false, base.about, points, { media: "document" });
      const md = bizcityMdReading({ about: base.about, points, text: tr.text });
      await saveVault(job.scope, { ref, body_md: md.body_md, ai_notes: md.ai_notes, extraction: { kind: "audio_transcript", engine: "cell_stt", status: "completed", reviewed: false, run_id: runId }, sidecar: { chars: tr.text.length, seconds: Math.round(sec), segments: tr.segments, segments_failed: tr.failedSegments } }, bo);
      log.info({ ref, sec: Math.round(sec), segments: tr.segments, failed: tr.failedSegments, chars: tr.text.length }, "Đọc lúc lưu: chép lời ghi âm xong");
      await relearn();
      return result(true, base.about, points, { read, ...(base.keywords?.length ? { keywords: base.keywords.slice(0, 10) } : {}), media: "document" });
    }
    if (isImageMime(mime) || (!mime && /^(jpe?g|png|webp|gif|heic)$/.test(extOf(fileName)))) {
      logRow.media = "image";
      if (!(await (d.visionReady ?? defaultVisionReady)())) return fail("skipped", "vision_not_configured", "Chưa cấu hình model đọc ảnh nên chưa đọc được ảnh này.", "Đặt model mục đích vision (hoặc sidecar đọc ảnh) ở trang Cấu hình rồi bấm Đọc lại.", "vision.analyze");
      const img = url ? await (d.downloadImage ?? (await import("../shared/download-image.js")).downloadImage)(url) : null;
      if (!img) return fail("failed", "image_download_failed", "Không tải được ảnh gốc để đọc.", "Thử Đọc lại sau ít phút.", "vision.analyze");
      logRow.bytes = img.data.length;
      const v = await (d.vision ?? defaultVision)({ tenantId: job.scope.keyId, ref, b64: img.data.toString("base64"), mime: img.mediaType, prompt: imageExtractPrompt(job.title) });
      if (!v.ok) return fail("failed", v.code || "vision_failed", v.message || "Đọc ảnh lỗi.", "Thử Đọc lại sau ít phút; còn lỗi thì kiểm tra model vision.", "vision.analyze");
      const got = imageMetaOf(v.body, now());
      const model = parseModelJson(typeof v.body.raw_text === "string" ? v.body.raw_text : "") ?? {};
      let { doc, gates } = (() => {
        const c = clipDoc(model.doc);
        return c ? runDocGates(c, now()) : { doc: null as DocMeta | null, gates: {} as Record<string, boolean> };
      })();
      let ocr = got.ocr;
      let read: ReadMeta | null = ocr ? { status: "full", method: "ocr", pages: 1, pages_read: 1, pages_failed: [] } : null;
      logRow.method = "ocr";
      logRow.model = String(v.body.model ?? "");
      // a PAPER whose text came back short / cut ⇒ one more OCR pass (purpose ocr, halves when weak); the better reading wins
      if (doc && doc.type !== "photo" && doc.type !== "other" && (ocr.length < SHORT_IMAGE_TEXT || got.meta.ocr?.truncated)) {
        const rr = await (d.readImage ?? ((b: Buffer, m: string, o: DocReadOpts) => bizcityReadImage(b, m, o)))(img.data, img.mediaType, { tenantId: job.scope.keyId, ref });
        noteRead(rr);
        await meter(rr.units.ocr_page, rr.model);
        const better = rr.pages[0]?.text ?? "";
        if (better.length > ocr.length) {
          ocr = better;
          got.meta.ocr = { text: better.slice(0, 4000), chars: better.length, truncated: better.length > 4000, lang: "vi", pages: 1 };
          read = readMetaOf(rr);
          // the facts were read from the short text: read them again from the better one (one JSON call)
          const gen = d.generate ?? (await import("./entry-meta-generate.js")).generateDocumentReading;
          const answer = await gen(documentExtractPrompt(ref, job.title, better.slice(0, MODEL_READ_CHARS), better.length > MODEL_READ_CHARS), job.who).catch(() => "");
          const again = documentDocOf(answer, now());
          if (again.doc) ({ doc, gates } = again);
        }
      }
      noteDoc(doc, gates);
      const points = clipPoints11(model.points);
      const meta = withMeta11(got.meta, { doc, read, points });
      const sha = createHash("sha256").update(img.data).digest("hex");
      if (!(await write(meta))) return result(false, got.about, undefined, { ...(doc ? { doc } : {}), media: "image" });
      await autoFile(doc, !!stored?.folder);
      if (ocr) {
        // [2026-10-28 08:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 — the model's structured transcription (IMAGE_MD_RULE) is the readable copy when it is real; the raw OCR stays in meta.ocr
        const structured = typeof model.reading_md === "string" ? model.reading_md.trim().slice(0, 8000) : "";
        const md = bizcityMdReading({ about: got.about, points, doc, text: structured.length >= 80 ? structured : ocr });
        await saveVault(job.scope, { ref, body_md: md.body_md, ai_notes: md.ai_notes, extraction: { kind: "image_ocr", engine: "vision", status: "completed", reviewed: false, run_id: runId }, sidecar: { sha256: sha, chars: ocr.length } }, bo);
      } else if (got.about || got.meta.title) {
        // [2026-10-28 02:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 runtime fix (T145-2, TL-7277 "Vào kho: đang ghi .md…" mãi) — a PHOTO WITHOUT TEXT (ocr 0) never got its readable copy, so the
        // Kho tri thức row stayed "đang ghi .md". The reading of a photo is what the model SAW: its name, what it shows, the keywords (kind image_vision = a real extraction kind of brain-markdown@1)
        const kw = (got.meta.keywords ?? []).slice(0, 10);
        const seen = [`# ${got.meta.title ?? job.title}`, "", got.about, ...(kw.length ? ["", `**Từ khoá:** ${kw.join(", ")}`] : [])].join("\n").trim();
        await saveVault(job.scope, { ref, body_md: seen, ai_notes: got.about, extraction: { kind: "image_vision", engine: "vision", status: "completed", reviewed: false, run_id: runId }, sidecar: { sha256: sha, chars: seen.length } }, bo);
      }
      log.info({ ref, ocr: ocr.length, keywords: got.meta.keywords?.length ?? 0, docType: doc?.type ?? null }, "Đọc lúc lưu: ảnh xong");
      await relearn();
      return result(true, got.about, undefined, { ...(doc ? { doc } : {}), ...(read ? { read } : {}), ...(got.meta.title ? { title: got.meta.title } : {}), ...(got.meta.keywords?.length ? { keywords: got.meta.keywords.slice(0, 10) } : {}), media: "image" });
    }

    logRow.media = extOf(fileName) === "pdf" || mime === "application/pdf" ? "pdf" : ["docx", "xlsx", "pptx", "doc", "xls", "ppt"].includes(extOf(fileName)) ? "office" : "text";
    const text = await readDocText(job, url, fileName, call, d);
    let pages: DocRead | null = null;
    let body = text.text;
    // [PHASE-0.140] no text: a scan ⇒ the read ladder on the original (already downloaded by readDocText when the site had no text)
    if (!body && text.file) {
      const ext = extOf(text.file.fileName) || extOf(fileName) || extOf(job.title);
      const ocrOk = await (d.ocrReady ?? defaultOcrReady)();
      if (!ocrOk && (ext === "pdf" || /^(jpe?g|png|webp|gif|heic|tiff?)$/.test(ext))) return fail("skipped", "ocr_not_configured", "Tài liệu là bản scan nhưng chưa có model đọc chữ (OCR).", "Đặt model mục đích ocr (hoặc vision) ở trang Cấu hình rồi bấm Đọc lại.", "doc.read");
      pages = await readAllPages(job, { data: text.file.data, ext, mime }, d, async (partial) => {
        const rm = readMetaOf(partial);
        if (rm) await write(withMeta11({ status: "pending" }, { read: rm }));
      });
      noteRead(pages);
      await meter(pages.units.ocr_page, pages.model);
      body = docReadText(pages, VAULT_READ_CHARS);
      if (!body) return fail(pages.reason === "pdf_unreadable" ? "failed" : "skipped", pages.reason === "pdf_unreadable" ? "pdf_unreadable" : "no_text", pages.reason === "pdf_unreadable" ? "Tệp PDF hỏng hoặc có mật khẩu nên chưa mở được." : "Tài liệu chưa có chữ đọc được (bản scan quá mờ hoặc ảnh không có chữ).", pages.reason === "pdf_unreadable" ? "Gửi lại bản PDF không khoá, hoặc ảnh chụp từng trang." : "Chụp lại rõ hơn (đủ sáng, thẳng trang) rồi gửi lại.", "doc.read");
    } else if (text.text) logRow.method = "text_layer";
    if (!body) return fail("skipped", "no_text", "Tài liệu chưa có chữ đọc được (có thể là bản scan).", "Gửi ảnh chụp từng trang hoặc nhờ trợ lý đọc chữ (OCR) trang cần.", "document.summary");
    // [2026-10-25 07:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.137 — own generator (reasoning off, 3 000 tokens, one retry on fast/router): the chat-summary one returned empty (summary_empty) on reasoning models
    const gen = d.generate ?? (await import("./entry-meta-generate.js")).generateDocumentReading;
    const answer = await gen(documentExtractPrompt(ref, job.title, body.slice(0, MODEL_READ_CHARS), body.length > MODEL_READ_CHARS || text.truncated), job.who);
    if (!answer.trim()) return fail("failed", "summary_empty", "Model không trả lời khi đọc tài liệu.", "Thử Đọc lại sau ít phút.", "document.summary");
    const base = documentMetaOf(answer, now());
    const points = documentPointsOf(answer);
    const { doc, gates } = documentDocOf(answer, now());
    if (!doc) log.warn({ ref, answerChars: answer.length, tail: answer.slice(-60).replace(/s+/g, " ") }, "Lượt hiểu tài liệu không có khối doc (câu trả lời bị cắt hay model bỏ qua?) - không có loại tài liệu, không mời ghi sổ");
    noteDoc(doc, gates);
    // a scan: its OCR text is what journal_find can search (meta.ocr ≤ 4 000 chars; the site already indexes a text document itself)
    if (pages) base.ocr = { text: body.slice(0, 4000), chars: body.length, truncated: body.length > 4000, lang: "vi", pages: pages.pages_total };
    const read = pages ? readMetaOf(pages) : null;
    const meta = withMeta11(base, { doc, read, points: clipPoints11((parseModelJson(answer) ?? salvageModelJson(answer))?.points), questions: clipQuestions((parseModelJson(answer) ?? salvageModelJson(answer))?.questions) }); // PHASE-0.143 S143-B4: + questions (the welcome card)
    if (!(await write(meta))) return result(false, base.about, points, { ...(doc ? { doc } : {}), media: "document" });
    await autoFile(doc, !!stored?.folder);
    const md = bizcityMdReading({ about: base.about, points, doc, ...(pages ? { pages: pages.pages, pagesTotal: pages.pages_total, pagesFailed: pages.pages_failed, pending: pages.pending } : { text: body }) });
    await saveVault(job.scope, { ref, body_md: md.body_md, ai_notes: md.ai_notes, extraction: { kind: pages ? "ocr" : "text", engine: pages ? "cell_ocr" : text.engine, status: "completed", reviewed: false, run_id: runId }, sidecar: { chars: body.length, truncated: text.truncated, ...(pages ? { pages: pages.pages_total, pages_failed: pages.pages_failed } : {}) } }, bo);
    log.info({ ref, chars: body.length, engine: pages ? "cell_ocr" : text.engine, points: points.length, docType: doc?.type ?? null, ocrPages: pages?.units.ocr_page ?? 0 }, "Đọc lúc lưu: tài liệu xong");
    await relearn();
    return result(true, base.about, points, { ...(doc ? { doc } : {}), ...(read ? { read } : {}), ...(base.keywords?.length ? { keywords: base.keywords.slice(0, 10) } : {}), media: "document" }); // PHASE-0.145 — keywords for the "đọc xong" message
  } catch (err) {
    return fail("failed", "entry_meta_error", err instanceof Error ? err.message.slice(0, 160) : "Lỗi không rõ.", "Thử Đọc lại sau ít phút.", "entry_meta");
  }
}

/**
 * [PHASE-0.140 D140-3 / D140-17] the whole file through the ladder: 30 pages, then rounds of 30 for the rest (≤ 300), `onRound` after each round (read.progress on the row ⇒ the
 * "Đọc 30/60 trang" step of the 0.137 bar). The result is ONE DocRead of all rounds. Never throws.
 */
export async function readAllPages(job: EntryMetaJob, file: { data: Buffer; ext: string; mime?: string }, d: ExtractDeps, onRound?: (partial: DocRead) => Promise<void>): Promise<DocRead> {
  const read = d.readFile ?? ((f: { data: Buffer; ext: string; mime?: string }, o: DocReadOpts) => bizcityReadDocument(f, o, {} as DocReadDeps));
  const base: DocReadOpts = { tenantId: job.scope.keyId, ref: job.ref.toUpperCase(), autoPages: DOC_READ_AUTO_PAGES };
  let r = await read(file, base);
  let pending = r.pending;
  let rounds = 0;
  while (pending.length && rounds < 10) {
    rounds++;
    await onRound?.({ ...r, pending }).catch(() => undefined);
    const next = pending.slice(0, DOC_READ_AUTO_PAGES);
    const more = await read(file, { ...base, onlyPages: next });
    const byN = new Map(r.pages.map((p) => [p.n, p]));
    for (const p of more.pages) byN.set(p.n, p);
    const failed = [...r.pages_failed.filter((n) => !next.includes(n)), ...more.pages_failed];
    pending = pending.slice(DOC_READ_AUTO_PAGES);
    r = finishRead(r.media, [...byN.values()].sort((a, b) => a.n - b.n), r.pages_total, failed, pending, more.model || r.model, r.units.ocr_page + more.units.ocr_page, r.ms + more.ms, null);
  }
  return r;
}

/** the source text: the site's pages first (≤ VAULT_READ_CHARS), else the original through the signed link + the cell parser */
// [PHASE-0.140] + `file`: the original when it was downloaded and the parser found no text (a scan) — the ladder reads it without a second download
async function readDocText(job: EntryMetaJob, linkUrl: string, fileName: string, call: NonNullable<ExtractDeps["callSite"]>, d: ExtractDeps): Promise<{ text: string; truncated: boolean; engine: string; file?: { data: Buffer; fileName: string } }> {
  let text = "";
  let total = 0;
  for (let offset = 0, page = 0; page < VAULT_READ_CHARS / PAGE && offset < VAULT_READ_CHARS; page++) {
    const o = interpretMcpResult(await call(job.scope, TEXT_READ_TOOL, { doc_code: job.ref, offset, limit: PAGE }, true));
    if (o.kind !== "ok") break;
    if (o.data.text_ready === false) {
      if (page > 0) break;
      const url = typeof o.data.url === "string" && o.data.url ? o.data.url : linkUrl;
      const ext = extOf(fileName) || extOf(job.title);
      if (!url || !ext) return { text: "", truncated: false, engine: "none" };
      const file = await (d.downloadDoc ?? (await import("../shared/download-document.js")).downloadDocument)(url);
      if (!file?.data.length) return { text: "", truncated: false, engine: "none" };
      const extract = d.extract ?? (async (data: Buffer, e: string, max: number) => (await import("../documents/extract-document-text.js")).extractDocumentText(data, e, undefined, false, max));
      const all = (await extract(file.data, ext, VAULT_READ_CHARS + 1).catch(() => "")).trim();
      if (!all) return { text: "", truncated: false, engine: "none", file: { data: file.data, fileName: file.fileName || fileName } };
      return { text: all.slice(0, VAULT_READ_CHARS), truncated: all.length > VAULT_READ_CHARS, engine: "cell_parser" };
    }
    const chunk = typeof o.data.text === "string" ? o.data.text : "";
    text += chunk;
    total = typeof o.data.total_chars === "number" ? o.data.total_chars : text.length;
    const next = typeof o.data.next_offset === "number" ? o.data.next_offset : null;
    if (next === null || !chunk) break;
    offset = next;
  }
  text = text.trim();
  // [PHASE-0.140] the site has the row but an EMPTY text (its own parser met a scan) ⇒ the original through the signed link, for the ladder
  if (!text && linkUrl) {
    const file = await (d.downloadDoc ?? (await import("../shared/download-document.js")).downloadDocument)(linkUrl).catch(() => null);
    if (file?.data.length) return { text: "", truncated: false, engine: "none", file: { data: file.data, fileName: file.fileName || fileName } };
  }
  return { text: text.slice(0, VAULT_READ_CHARS), truncated: total > text.length, engine: "site_text" };
}
