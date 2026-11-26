/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 06:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-V3 (LANE-BC test list: "materializer: ảnh ⇒ about + ocr tách, PDF text không OCR, lỗi ⇒ status
// failed") — one saved row read in the background, every site call faked with the production shapes (tools/call result, HubMcpResult).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { s133Dir } from "../../contracts/checksum.js";
import { setupTestEnv } from "../shared/test-env-setup.js";

setupTestEnv();
const { runEntryMetaJob } = await import("./entry-meta-extract.js");
const { JOURNAL_TOOL } = await import("./types.js");
type HubMcpResult = import("../brain-core/mcp/hub-mcp-client.js").HubMcpResult;

const FX = JSON.parse(readFileSync(path.join(s133Dir(), "entry-meta.v1.json"), "utf8")) as { vision_body: Record<string, unknown>; document_answer: string };
const ok = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { content: [{ type: "text", text: JSON.stringify({ success: true, data }) }], structuredContent: { success: true, data }, isError: false } });
const toolErr = (code: string): HubMcpResult => ({ ok: true, result: { isError: true, content: [{ type: "text", text: "x" }], structuredContent: { success: false, code, message: "x", hint: "", error: { code, message: "x", hint: "", retryable: false } } } });
const U = "a".repeat(64);
const SCOPE = { keyId: 7, accountId: "100001", principalHash: U, turnId: "em-TL-5" };
const LISTED = [JOURNAL_TOOL.get, JOURNAL_TOOL.metaSet, JOURNAL_TOOL.vaultMaterialize].map((name) => ({ name }));
const NOW = () => new Date("2026-10-24T11:00:00Z");

function rig(o: { mime: string; meta?: Record<string, unknown>; text?: Record<string, unknown>; linkFails?: boolean; learned?: boolean }) {
  const journal: { name: string; args: Record<string, unknown> }[] = [];
  const site: { name: string; args: Record<string, unknown> }[] = [];
  const brainCall = async (_s: unknown, name: string, args: Record<string, unknown>) => {
    journal.push({ name, args });
    if (name === JOURNAL_TOOL.get) return ok({ entry_id: 5, ref_code: "TL-5", kind: "common.photo", ...(o.meta ? { meta: o.meta } : {}), ...(o.learned ? { learning: { level: "L2" } } : {}) });
    return ok({ entry_id: 5, ref_code: "TL-5", ref: "vault://TL-5/v1/r1", rev: 1 });
  };
  const callSite = async (_s: unknown, name: string, args: Record<string, unknown>) => {
    site.push({ name, args });
    if (name === "document.file.link") return o.linkFails ? toolErr("not_found") : ok({ doc_code: "TL-5", file_name: o.mime.startsWith("image/") ? "a.jpg" : "hd.pdf", mime: o.mime, url: "https://site.test/signed/5" });
    return ok(o.text ?? { doc_code: "TL-5", text_ready: true, text: "HỢP ĐỒNG THUÊ KHO …", next_offset: null, total_chars: 19 });
  };
  return { journal, site, deps: { brain: { call: brainCall, axis: { siteTools: LISTED } }, callSite, now: NOW } };
}
const metaOf = (j: { name: string; args: Record<string, unknown> }[]) => j.filter((c) => c.name === JOURNAL_TOOL.metaSet).map((c) => c.args);
const vaultOf = (j: { name: string; args: Record<string, unknown> }[]) => j.filter((c) => c.name === JOURNAL_TOOL.vaultMaterialize).map((c) => c.args);
const JOB = { scope: SCOPE, ref: "tl-5", title: "a.jpg", who: { accountId: "100001", threadId: "u1" } };

describe("read-at-save (S133-V3)", () => {
  it("image ⇒ vision ⇒ meta.set (cell_auto, done, about + ocr) + vault.materialize (body = OCR verbatim, ai_notes = about)", async () => {
    const r = rig({ mime: "image/jpeg" });
    let visionArgs: Record<string, unknown> | null = null;
    const out = await runEntryMetaJob(JOB, {
      ...r.deps,
      visionReady: () => true,
      downloadImage: async () => ({ data: Buffer.from("img"), mediaType: "image/jpeg" }),
      vision: async (a) => ((visionArgs = a), { ok: true, body: FX.vision_body }),
    });
    assert.deepEqual([out.status, out.ref, out.code, out.points], ["done", "TL-5", undefined, undefined], "an image has no summary points");
    assert.match(out.about ?? "", /họp phụ huynh/);
    assert.equal(visionArgs!.tenantId, 7);
    assert.equal(visionArgs!.b64, Buffer.from("img").toString("base64"));
    const [m] = metaOf(r.journal);
    assert.equal(m!.ref, "TL-5");
    assert.equal(m!.source, "cell_auto");
    const meta = m!.meta as Record<string, unknown>;
    assert.equal(meta.status, "done");
    assert.match(String(meta.about), /họp phụ huynh/);
    assert.equal((meta.ocr as Record<string, unknown>).text, "THÔNG BÁO\nHọp phụ huynh lớp 3A lúc 8h00 thứ Bảy 26/10/2026");
    assert.ok(!("colour" in meta) && !("confidence" in meta), "only entry-meta@1 keys reach the strict site door");
    const [v] = vaultOf(r.journal);
    assert.equal(v!.body_md, "THÔNG BÁO\nHọp phụ huynh lớp 3A lúc 8h00 thứ Bảy 26/10/2026");
    assert.equal(v!.ai_notes, meta.about);
    assert.deepEqual((v!.extraction as Record<string, unknown>).status, "completed");
  });

  // [2026-10-28 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 (TL-7277: "Vào kho: đang ghi .md…" mãi) — a photo WITHOUT text still gets its readable copy: name · what it shows · keywords
  it("a photo with no text (ocr 0) ⇒ done + the model's name + keywords in the result, and a readable .md from what the model SAW (image_vision)", async () => {
    const r = rig({ mime: "image/jpeg" });
    const raw = JSON.stringify({ title: "Cô gái giữa đồng cỏ", about: "Người mặc trang phục trắng đứng giữa đồng cỏ, bao quanh là hàng thông.", ocr: { text: "", lang: "vi" }, keywords: ["rừng thông", "đồng cỏ", "váy trắng", "du lịch", "thiên nhiên"], confidence: "high" });
    const out = await runEntryMetaJob(JOB, {
      ...r.deps,
      visionReady: () => true,
      downloadImage: async () => ({ data: Buffer.from("img"), mediaType: "image/jpeg" }),
      vision: async () => ({ ok: true, body: { raw_text: raw, summary: "", entities: [], model: "m" } }),
    });
    assert.equal(out.status, "done");
    assert.equal(out.title, "Cô gái giữa đồng cỏ");
    assert.deepEqual(out.keywords, ["rừng thông", "đồng cỏ", "váy trắng", "du lịch", "thiên nhiên"]);
    const meta = metaOf(r.journal)[0]!.meta as Record<string, unknown>;
    assert.equal(meta.title, "Cô gái giữa đồng cỏ");
    const [v] = vaultOf(r.journal);
    assert.ok(v, "the readable copy is written even without OCR text");
    assert.ok(String(v!.body_md).startsWith("# Cô gái giữa đồng cỏ\n\nNgười mặc trang phục trắng"));
    assert.ok(String(v!.body_md).includes("**Từ khoá:** rừng thông, đồng cỏ"));
    assert.equal((v!.extraction as Record<string, unknown>).kind, "image_vision");
  });

  // [2026-10-28 03:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 (chủ 28/10: "Vào kho kẹt" = bản đọc mới hơn bản đã học) — a row ALREADY learned (L2) gets ONE document.learn.set L2 after its newer copy is saved
  it("a file already learned at L2 asks the site to learn the new reading once; a file not learned asks nothing", async () => {
    const raw = JSON.stringify({ about: "Ảnh cây.", ocr: { text: "", lang: "vi" }, keywords: ["cây"], title: "Cây" });
    const run = async (learned: boolean) => {
      const r = rig({ mime: "image/jpeg", learned });
      await runEntryMetaJob(JOB, { ...r.deps, visionReady: () => true, downloadImage: async () => ({ data: Buffer.from("img"), mediaType: "image/jpeg" }), vision: async () => ({ ok: true, body: { raw_text: raw, summary: "", entities: [], model: "m" } }) });
      return r.site.filter((c) => c.name === "document.learn.set");
    };
    const yes = await run(true);
    assert.equal(yes.length, 1);
    assert.deepEqual(yes[0]!.args, { doc_code: "TL-5", level: "L2" });
    assert.equal((await run(false)).length, 0, "never raises a file to L2 on its own");
  });

  it("vision not configured ⇒ status skipped with the reason (never silent), no download, no vault", async () => {
    const r = rig({ mime: "image/png" });
    let downloaded = false;
    const out = await runEntryMetaJob(JOB, { ...r.deps, visionReady: () => false, downloadImage: async () => ((downloaded = true), null) });
    assert.deepEqual(out, { status: "skipped", ref: "TL-5", code: "vision_not_configured" });
    assert.equal(downloaded, false);
    const meta = metaOf(r.journal)[0]!.meta as Record<string, unknown>;
    assert.equal(meta.status, "skipped");
    assert.equal((meta.error as Record<string, unknown>).code, "vision_not_configured");
    assert.ok((meta.error as Record<string, unknown>).hint);
    assert.equal(vaultOf(r.journal).length, 0);
  });

  it("vision error ⇒ status failed with code · message · hint", async () => {
    const r = rig({ mime: "image/jpeg" });
    const out = await runEntryMetaJob(JOB, { ...r.deps, visionReady: () => true, downloadImage: async () => ({ data: Buffer.from("x"), mediaType: "image/jpeg" }), vision: async () => ({ ok: false, code: "provider_error", message: "nhà cung cấp lỗi" }) });
    assert.deepEqual(out, { status: "failed", ref: "TL-5", code: "provider_error" });
    const meta = metaOf(r.journal)[0]!.meta as Record<string, unknown>;
    assert.deepEqual(Object.keys(meta.error as object).sort(), ["code", "hint", "message"]);
    assert.equal((meta.error as Record<string, unknown>).code, "provider_error");
  });

  it("text document ⇒ the site's text + ONE JSON call ⇒ meta without OCR; vault body = the source text", async () => {
    const r = rig({ mime: "application/pdf" });
    const prompts: string[] = [];
    const out = await runEntryMetaJob({ ...JOB, title: "hd.pdf" }, { ...r.deps, generate: async (p) => (prompts.push(p), FX.document_answer) });
    assert.equal(out.status, "done");
    assert.match(out.about ?? "", /Hợp đồng thuê kho/);
    assert.equal(prompts.length, 1);
    assert.match(prompts[0]!, /HỢP ĐỒNG THUÊ KHO/);
    const meta = metaOf(r.journal)[0]!.meta as Record<string, unknown>;
    assert.equal(meta.ocr, undefined, "a text PDF is never OCR");
    assert.match(String(meta.about), /Hợp đồng thuê kho/);
    const [v] = vaultOf(r.journal);
    assert.equal(v!.body_md, "HỢP ĐỒNG THUÊ KHO …");
    assert.equal((v!.extraction as Record<string, unknown>).engine, "site_text");
  });

  it("no text (scan) ⇒ skipped no_text; a row already done ⇒ nothing; not a file / voice ⇒ nothing", async () => {
    const scan = rig({ mime: "application/pdf", text: { doc_code: "TL-5", text_ready: false, url: "" } });
    let fetched = 0;
    assert.deepEqual(await runEntryMetaJob({ ...JOB, title: "scan" }, { ...scan.deps, generate: async () => "x", downloadDoc: async () => (fetched++, null) }), { status: "skipped", ref: "TL-5", code: "no_text" });
    assert.equal(fetched, 1, "no site text ⇒ the original through the signed link once");
    assert.equal(((metaOf(scan.journal)[0]!.meta as Record<string, unknown>).error as Record<string, unknown>).code, "no_text");
    const done = rig({ mime: "image/jpeg", meta: { status: "done", about: "x" } });
    assert.deepEqual(await runEntryMetaJob(JOB, done.deps), { status: "done", ref: "TL-5", code: "already", about: "x" });
    assert.equal(done.site.length, 0);
    const note = rig({ mime: "", linkFails: true });
    assert.deepEqual(await runEntryMetaJob(JOB, note.deps), { status: "skipped", ref: "TL-5", code: "not_file" });
    assert.equal(metaOf(note.journal).length, 0);
    // [2026-11-14 01:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-C4 — a voice recording is no longer "not a file": it goes to STT (see the block below); a video says skipped ONCE instead of staying pending
    const video = rig({ mime: "video/mp4" });
    assert.deepEqual(await runEntryMetaJob(JOB, video.deps), { status: "skipped", ref: "TL-5", code: "video_not_read" });
    assert.equal(((metaOf(video.journal).at(-1)!.meta as Record<string, unknown>).error as Record<string, unknown>).code, "video_not_read");
  });

  it("a thrown dependency ⇒ failed meta, never a throw", async () => {
    const r = rig({ mime: "application/pdf" });
    const out = await runEntryMetaJob({ ...JOB, title: "hd.pdf" }, { ...r.deps, generate: async () => { throw new Error("model down"); } });
    assert.deepEqual(out, { status: "failed", ref: "TL-5", code: "entry_meta_error" });
    assert.equal(((metaOf(r.journal)[0]!.meta as Record<string, unknown>).error as Record<string, unknown>).code, "entry_meta_error");
  });
});

// [2026-11-14 01:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-C4 (doc 10 §3, Q149-3) — a voice recording: transcript with [m:ss] marks is the reading;
// ≤ 30 min automatic, longer waits for a person's "Chép lời lại" (reread); STT unavailable ⇒ skipped with the 4 R-ERROR-UX fields.
describe("voice recording ⇒ STT (S149-C4)", () => {
  const TR = "[0:00] Bắt đầu họp giao ban.\n[10:00] Chốt gửi báo cáo thứ Năm.";
  const file = async () => ({ data: Buffer.from("m4a"), fileName: "hop.m4a" });
  it("≤ 30 min ⇒ transcribed: meta read.method stt, vault body = transcript, extraction audio_transcript", async () => {
    const r = rig({ mime: "audio/mp4" });
    let calls = 0;
    const out = await runEntryMetaJob({ ...JOB, title: "hop.m4a" }, {
      ...r.deps, downloadDoc: file, recordingSeconds: () => 760, generate: async () => FX.document_answer,
      transcribe: async () => (calls++, { ok: true, text: TR, sec: 760, exact: true, segments: 2, failedSegments: 0 }),
    });
    assert.equal(out.status, "done");
    assert.equal(calls, 1);
    const meta = metaOf(r.journal).at(-1)!.meta as Record<string, unknown>;
    assert.equal(meta.status, "done");
    assert.deepEqual(meta.read, { status: "full", method: "stt", pages: 2, pages_read: 2, pages_failed: [] });
    const [v] = vaultOf(r.journal);
    assert.match(String(v!.body_md), /\[0:00\] Bắt đầu họp giao ban\./);
    assert.match(String(v!.body_md), /\[10:00\] Chốt/);
    assert.equal((v!.extraction as Record<string, unknown>).kind, "audio_transcript");
  });
  it("> 30 min ⇒ skipped stt_long (no STT call); the same file after a person's reread ⇒ transcribed", async () => {
    const r = rig({ mime: "audio/mpeg" });
    let calls = 0;
    const deps = { ...r.deps, downloadDoc: file, recordingSeconds: () => 45 * 60, generate: async () => FX.document_answer, transcribe: async () => (calls++, { ok: true as const, text: TR, sec: 2700, exact: true, segments: 5, failedSegments: 1 }) };
    const out = await runEntryMetaJob({ ...JOB, title: "hop.mp3" }, deps);
    assert.deepEqual([out.status, out.code, calls], ["skipped", "stt_long", 0]);
    const err = (metaOf(r.journal).at(-1)!.meta as Record<string, unknown>).error as Record<string, unknown>;
    assert.match(String(err.message), /45:00/);
    assert.match(String(err.hint), /^Bấm Chép lời lại/);
    const rr = rig({ mime: "audio/mpeg", meta: { status: "pending", by: { op: "reread", at: "2026-10-24T10:59:00Z" } } });
    const again = await runEntryMetaJob({ ...JOB, title: "hop.mp3" }, { ...deps, ...rr.deps, downloadDoc: file, recordingSeconds: () => 45 * 60, generate: async () => FX.document_answer, transcribe: deps.transcribe });
    assert.equal(again.status, "done");
    assert.equal(calls, 1);
    assert.equal(((metaOf(rr.journal).at(-1)!.meta as Record<string, unknown>).read as Record<string, unknown>).status, "partial", "one segment not heard ⇒ partial");
  });
  it("STT off / not downloaded ⇒ a stated reason on the row, never pending", async () => {
    const off = rig({ mime: "audio/ogg" });
    const a = await runEntryMetaJob(JOB, { ...off.deps, downloadDoc: file, recordingSeconds: () => 30, transcribe: async () => ({ ok: false, code: "stt_off", message: "STT đang tắt.", sec: 30 }) });
    assert.deepEqual([a.status, a.code], ["skipped", "stt_off"]);
    assert.match(String(((metaOf(off.journal).at(-1)!.meta as Record<string, unknown>).error as Record<string, unknown>).hint), /^Bật/);
    const nofile = rig({ mime: "audio/ogg" });
    const b = await runEntryMetaJob(JOB, { ...nofile.deps, downloadDoc: async () => null });
    assert.deepEqual([b.status, b.code], ["failed", "audio_download_failed"]);
  });
});

// [2026-11-14 01:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-C4 — the private file store keeps .m4a as video/mp4: the extension decides, it is a recording, not a video
describe("isRecordingFile (S149-C4)", async () => {
  const { isRecordingFile } = await import("./entry-meta-extract.js");
  it("audio/* · m4a as video/mp4 · ogg as application/ogg · no mime + recording ext ⇒ recording; a real video / a pdf ⇒ not", () => {
    assert.equal(isRecordingFile("audio/mpeg", "x.bin"), true);
    assert.equal(isRecordingFile("video/mp4", "hop.m4a"), true);
    assert.equal(isRecordingFile("application/ogg", "a.opus"), true);
    assert.equal(isRecordingFile("", "ghi-am.amr"), true);
    assert.equal(isRecordingFile("video/mp4", "clip.mp4"), false);
    assert.equal(isRecordingFile("application/pdf", "hd.pdf"), false);
  });
});
