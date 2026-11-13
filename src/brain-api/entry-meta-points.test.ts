/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 06:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-V3 — one model call per text document (with session 3f): `points` clipped (≤ 5, ≤ 600 chars) and kept
// OUT of journal.meta.set; the EntryMetaResult shape; extractEntryMetaNow awaited through the same queue (cap, dedupe, join in flight, answer again from memory).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { s133Dir } from "../../contracts/checksum.js";
import { clipPoints, POINTS_MAX_CHARS, salvageModelJson } from "./entry-meta.js";
import { documentExtractPrompt } from "./entry-meta-prompts.js";
import { setupTestEnv } from "../shared/test-env-setup.js";

setupTestEnv();
const { documentMetaOf, documentPointsOf, runEntryMetaJob } = await import("./entry-meta-extract.js");
const { extractEntryMetaNow, bizcityQueueEntryMeta, resetEntryMetaQueueForTest, entryMetaQueueIdle } = await import("./entry-meta-receipt.js");
const brainIndex = await import("./index.js");
const { JOURNAL_TOOL } = await import("./types.js");
type HubMcpResult = import("../brain-core/mcp/hub-mcp-client.js").HubMcpResult;

const FX = JSON.parse(readFileSync(path.join(s133Dir(), "entry-meta.v1.json"), "utf8")) as { document_answer: string; document_answer_points: string; document_answer_cut: string };
const ok = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { content: [{ type: "text", text: JSON.stringify({ success: true, data }) }], structuredContent: { success: true, data }, isError: false } });
const refused = (code: string): HubMcpResult => ({ ok: true, result: { isError: true, content: [{ type: "text", text: "x" }], structuredContent: { success: false, code, message: "x", hint: "", error: { code, message: "x", hint: "", retryable: false } } } });
const refusedMsg = (code: string, message: string): HubMcpResult => ({ ok: true, result: { isError: true, content: [{ type: "text", text: message }], structuredContent: { success: false, code, message, hint: "", error: { code, message, hint: "", retryable: false } } } });
const SCOPE = { keyId: 7, accountId: "100001", principalHash: "a".repeat(64), turnId: "sb-1" };
const WHO = { accountId: "100001", threadId: "u1" };
const NOW = new Date("2026-10-24T11:00:00Z");

/** a site with one text document TL-5; `metaWrite` decides the journal.meta.set answer */
function rig(metaWrite: () => HubMcpResult = () => ok({ entry_id: 5 })) {
  const journal: { name: string; args: Record<string, unknown> }[] = [];
  let gens = 0;
  const deps = {
    brain: {
      axis: { siteTools: [JOURNAL_TOOL.get, JOURNAL_TOOL.metaSet, JOURNAL_TOOL.vaultMaterialize].map((name) => ({ name })) },
      call: async (_s: unknown, name: string, args: Record<string, unknown>) => (journal.push({ name, args }), name === JOURNAL_TOOL.metaSet ? metaWrite() : ok({ entry_id: 5, ref_code: "TL-5", kind: "common.document", rev: 1 })),
    },
    callSite: async (_s: unknown, name: string) =>
      name === "document.file.link" ? ok({ doc_code: "TL-5", file_name: "hd.pdf", mime: "application/pdf", url: "https://site.test/s/5" }) : ok({ doc_code: "TL-5", text_ready: true, text: "HỢP ĐỒNG THUÊ KHO …", next_offset: null, total_chars: 19 }),
    generate: async () => (gens++, FX.document_answer_points),
    now: () => NOW,
  };
  return { journal, deps, gens: () => gens };
}

describe("points (≤ 5, ≤ 600 chars, never in entry-meta@1)", () => {
  it("clipPoints: bullets stripped, duplicates dropped, 5 at most, total ≤ 600 (the last cut with …), string with lines accepted", () => {
    assert.deepEqual(clipPoints(["- Một.", "• Hai.", "3) Ba.", "**Bốn**", "- Một.", "", 7, "Năm.", "Sáu."]), ["Một.", "Hai.", "Ba.", "Bốn", "7"]);
    const long = clipPoints(Array.from({ length: 5 }, (_, i) => `Ý ${i} ${"x".repeat(200)}`));
    assert.ok(long.length <= 5);
    assert.ok(long.reduce((n, p) => n + p.length, 0) <= POINTS_MAX_CHARS);
    assert.ok(long[long.length - 1]!.endsWith("…"));
    assert.deepEqual(clipPoints("- a\n- b\r\n"), ["a", "b"]);
    assert.deepEqual(clipPoints(undefined), []);
    assert.deepEqual(clipPoints({ a: 1 }), []);
  });

  it("the document prompt asks for points; documentPointsOf reads them; documentMetaOf never carries them", () => {
    assert.match(documentExtractPrompt("TL-5", "hd.pdf", "x", false), /"points": string\[\] = TỐI ĐA 5 ý chính/);
    assert.deepEqual(documentPointsOf(FX.document_answer_points), ["Thời hạn thuê 12 tháng từ 01/11/2026.", "Tiền thuê 15.000.000đ/tháng, trả trước ngày 5.", "Đặt cọc 2 tháng.", "Bên thuê lo điện nước.", "Chấm dứt sớm báo trước 30 ngày."]);
    assert.ok(!("points" in documentMetaOf(FX.document_answer_points, NOW)));
    assert.deepEqual(documentPointsOf(FX.document_answer), [], "an answer without points ⇒ []");
    assert.deepEqual(documentPointsOf("không phải JSON"), []);
  });

  it("a JSON cut by the output cap: about + the complete points are salvaged, never raw JSON as about", () => {
    assert.deepEqual(salvageModelJson(FX.document_answer_cut), { about: "Biên bản họp quý 3 của phòng kinh doanh.", points: ["Doanh số đạt 92% kế hoạch.", "Tuyển thêm 2 nhân sự."] });
    assert.equal(documentMetaOf(FX.document_answer_cut, NOW).about, "Biên bản họp quý 3 của phòng kinh doanh.");
    assert.deepEqual(documentPointsOf(FX.document_answer_cut), ["Doanh số đạt 92% kế hoạch.", "Tuyển thêm 2 nhân sự."]);
    assert.equal(salvageModelJson("văn bản thường"), null);
  });
});

describe("EntryMetaResult", () => {
  // [2026-10-25 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B11 — contract change (D140-5, entry-meta@1.1): `points` now DO reach journal.meta.set (≤ 5 × 300);
  // a site still on 1.0 answers unknown_field:points ⇒ the 1.0 part is resent (next test). The result also says which media it was (for the book offer).
  it("text document ⇒ { status done, ref, about, points, media }; meta.set carries points (entry-meta@1.1)", async () => {
    const r = rig();
    const out = await runEntryMetaJob({ scope: SCOPE, ref: "TL-5", title: "hd.pdf", who: WHO }, { ...r.deps, logRead: null, meterOcr: null });
    assert.deepEqual(Object.keys(out).sort(), ["about", "keywords", "media", "points", "ref", "status"]); // [2026-10-28 08:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 — a document result also carries its keywords (the "đọc xong" message lists them)
    assert.equal(out.status, "done");
    assert.equal(out.media, "document");
    assert.equal(out.points?.length, 5);
    const sent = r.journal.find((c) => c.name === JOURNAL_TOOL.metaSet)!.args.meta as Record<string, unknown>;
    assert.equal((sent.points as unknown[]).length, 5);
  });

  it("a site still on entry-meta@1.0 (unknown_field:points) ⇒ the 1.0 part is resent once, the row is done", async () => {
    let calls = 0;
    const r = rig(() => (++calls === 1 ? refusedMsg("entry_meta_invalid", "Thông tin của dòng chưa đúng hình dạng: unknown_field:points.") : ok({ entry_id: 5 })));
    const out = await runEntryMetaJob({ scope: { ...SCOPE, keyId: 70 }, ref: "TL-5", title: "hd.pdf", who: WHO }, { ...r.deps, logRead: null, meterOcr: null });
    assert.equal(out.status, "done");
    const sets = r.journal.filter((c) => c.name === JOURNAL_TOOL.metaSet).map((c) => c.args.meta as Record<string, unknown>);
    assert.equal(sets.length, 2);
    assert.ok("points" in sets[0]! && !("points" in sets[1]!));
  });

  it("the site refuses the write ⇒ failed + meta_set_failed, but what was read still comes back", async () => {
    const r = rig(() => refused("entry_meta_invalid"));
    const out = await runEntryMetaJob({ scope: SCOPE, ref: "TL-5", title: "hd.pdf", who: WHO }, r.deps);
    assert.equal(out.status, "failed");
    assert.equal(out.code, "meta_set_failed");
    assert.ok(out.about && out.points?.length === 5);
  });
});

describe("extractEntryMetaNow (awaitable, same queue)", () => {
  it("done with about + points; a second ask answers from memory (no second model call)", async () => {
    assert.equal(brainIndex.extractEntryMetaNow, extractEntryMetaNow, "exported from brain-api/index");
    const r = rig();
    resetEntryMetaQueueForTest(r.deps, null, () => true);
    const a = await extractEntryMetaNow(SCOPE, { ref: "tl-5", title: "hd.pdf" }, WHO);
    assert.equal(a.status, "done");
    assert.equal(a.ref, "TL-5");
    assert.equal(a.points?.length, 5);
    const b = await extractEntryMetaNow(SCOPE, { ref: "TL-5", title: "hd.pdf" }, WHO);
    assert.deepEqual(b, a);
    assert.equal(r.gens(), 1, "ONE model call for the document");
    resetEntryMetaQueueForTest();
  });

  it("joins a job the receipt hook already queued (whichever runs first, one call)", async () => {
    const r = rig();
    resetEntryMetaQueueForTest(r.deps, null, () => true);
    assert.deepEqual(bizcityQueueEntryMeta({ summarize: [{ doc_code: "TL-5", title: "hd.pdf" }] }, SCOPE, WHO), { "TL-5": "queued" });
    const a = await extractEntryMetaNow(SCOPE, { ref: "TL-5", title: "hd.pdf" }, WHO);
    assert.equal(a.status, "done");
    assert.equal(a.points?.length, 5);
    await entryMetaQueueIdle();
    assert.equal(r.gens(), 1);
    resetEntryMetaQueueForTest();
  });

  it("skipped with a code: invalid_ref · mcp_not_configured · daily_cap · off", async () => {
    const r = rig();
    resetEntryMetaQueueForTest(r.deps, null, () => true);
    assert.deepEqual(await extractEntryMetaNow(SCOPE, { ref: "JE-3", title: "x" }, WHO), { status: "skipped", ref: "JE-3", code: "invalid_ref" });
    resetEntryMetaQueueForTest(r.deps, null, () => false);
    assert.deepEqual(await extractEntryMetaNow(SCOPE, { ref: "TL-5", title: "x" }, WHO), { status: "skipped", ref: "TL-5", code: "mcp_not_configured" });
    const prev = process.env.ENTRY_META_DAILY_MAX;
    try {
      process.env.ENTRY_META_DAILY_MAX = "1";
      resetEntryMetaQueueForTest(r.deps, null, () => true);
      assert.equal((await extractEntryMetaNow(SCOPE, { ref: "TL-5", title: "a.pdf" }, WHO)).status, "done");
      assert.deepEqual(await extractEntryMetaNow(SCOPE, { ref: "TL-6", title: "b.pdf" }, WHO), { status: "skipped", ref: "TL-6", code: "daily_cap" });
      process.env.ENTRY_META_DAILY_MAX = "0";
      assert.deepEqual(await extractEntryMetaNow(SCOPE, { ref: "TL-7", title: "c.pdf" }, WHO), { status: "skipped", ref: "TL-7", code: "off" });
    } finally {
      if (prev === undefined) delete process.env.ENTRY_META_DAILY_MAX;
      else process.env.ENTRY_META_DAILY_MAX = prev;
      resetEntryMetaQueueForTest();
    }
  });

  it("a dependency that throws ⇒ a failed result, never a throw", async () => {
    const r = rig();
    resetEntryMetaQueueForTest({ ...r.deps, generate: async () => { throw new Error("model down"); } }, null, () => true);
    const out = await extractEntryMetaNow(SCOPE, { ref: "TL-8", title: "d.pdf" }, WHO);
    assert.deepEqual([out.status, out.code], ["failed", "entry_meta_error"]);
    resetEntryMetaQueueForTest();
  });
});

// [2026-10-25 11:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 HOTFIX — production answered the 1.1 keys with code `query_invalid` (not entry_meta_invalid) and no site_code: the fallback must still resend the 1.0 part
describe("1.0 fallback by message (production shape)", () => {
  it("query_invalid + unknown_field:doc, unknown_field:points ⇒ resent in 1.0, row done", async () => {
    const refusedPlain = (message: string): HubMcpResult => ({ ok: true, result: { isError: true, content: [{ type: "text", text: message }], structuredContent: { success: false, message, error: { code: "query_invalid", message, retryable: false } } } });
    let calls = 0;
    const r = rig(() => (++calls === 1 ? refusedPlain("Thông tin của dòng chưa đúng hình dạng: unknown_field:doc, unknown_field:points.") : ok({ entry_id: 5 })));
    const out = await runEntryMetaJob({ scope: { ...SCOPE, keyId: 71 }, ref: "TL-5", title: "hd.pdf", who: WHO }, { ...r.deps, logRead: null, meterOcr: null });
    assert.equal(out.status, "done");
    assert.equal(r.journal.filter((c) => c.name === JOURNAL_TOOL.metaSet).length, 2);
  });
});
