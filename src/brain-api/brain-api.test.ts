/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 12:57 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B1/B4/B6/B7 — brain-api@1: find (site · pack · door missing) · get by layer · record (job required in a
// step) · door 4 states · say 3 sentences · trace. Fakes carry EVERY production field of a tools/call result and of a HubMcpResult (PC-10).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setupTestEnv } from "../shared/test-env-setup.js";

setupTestEnv();
const { brainApi, doorOf, doorSay, sayLine, sayOpening, bothEmpty, cleanFindText, findInPack, layerOfRef, layerOfRow, recordPrecheck, hasJobLink, drainBrainApiTrace, peekBrainApiTrace, resetBrainApiTraceForTest, JOURNAL_TOOL } = await import("./index.js");
const { replacePack } = await import("../brain-core/packs/store.js");
const { resetSiteToolsCacheForTest } = await import("../brain-core/mcp/site-tools.js");
type HubMcpResult = import("../brain-core/mcp/hub-mcp-client.js").HubMcpResult;

const U = "a".repeat(64);
const scope = { keyId: 7, accountId: "100001", principalHash: U, turnId: "cell-t1" };
const ok = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { content: [{ type: "text", text: JSON.stringify({ success: true, data }) }], structuredContent: { success: true, data }, isError: false } });
const toolErr = (code: string, message = "lỗi", hint = ""): HubMcpResult => ({ ok: true, result: { isError: true, content: [{ type: "text", text: message }], structuredContent: { success: false, code, message, hint, error: { code, message, hint, retryable: false } } } });
const transport = (kind: "timeout" | "network"): HubMcpResult => ({ ok: false, kind, status: 0, code: kind === "timeout" ? "cell_timeout" : "hub_unreachable", message: kind === "timeout" ? "Hết thời gian chờ website" : "Không kết nối được Hub" });
const ROW = { entry_id: 45, ref_code: "TL-45", kind: "biz.contract", title: "Hợp đồng Grok Labs", doc_date: "2026-10-20", summary: "Thuê API", layer: "document", state: "captured", version: { n: 1, of: 1, root_ref: "TL-45" } };
const fakeCall = (answer: (name: string, args: Record<string, unknown>) => HubMcpResult) => {
  const calls: { name: string; args: Record<string, unknown>; readOnly: boolean | undefined }[] = [];
  const call = async (_s: unknown, name: string, args: Record<string, unknown>, o: { readOnly?: boolean }) => (calls.push({ name, args, readOnly: o.readOnly }), answer(name, args));
  return { calls, call };
};
const LISTED = [{ name: "knowledge.search" }, { name: JOURNAL_TOOL.find }, { name: JOURNAL_TOOL.get }, { name: JOURNAL_TOOL.record }, { name: JOURNAL_TOOL.void }];

describe("brain-api door (S131-B1, doc 20 §1 + §6)", () => {
  it("four states from the names; the site's flag wins; one fixed sentence per state with the code", () => {
    assert.equal(doorOf(undefined, null).state, "unread");
    assert.equal(doorOf([], null).state, "unread");
    assert.deepEqual(doorOf([{ name: "knowledge.search" }], null), { state: "missing", reason: "journal_not_loaded", as_of: null, from_site: false });
    assert.deepEqual(doorOf([{ name: "journal.find" }], null, JOURNAL_TOOL.record), { state: "old", reason: "journal_door_old", as_of: null, from_site: false });
    assert.equal(doorOf(LISTED, null, JOURNAL_TOOL.record).state, "ready");
    // the flag: missing + reason beats a list that still shows journal.* (stale "last good list")
    const flagged = doorOf(LISTED, { journal: "missing", reason: "journal_index_absent", since: "0.100.0", as_of: "2026-10-24T00:00:00Z" }, JOURNAL_TOOL.record);
    assert.deepEqual(flagged, { state: "missing", reason: "journal_index_absent", as_of: "2026-10-24T00:00:00Z", from_site: true });
    assert.equal(doorOf([{ name: "journal.find" }], { journal: "ready" }, JOURNAL_TOOL.record).state, "old", "ready flag but an old build without journal.record");
    assert.match(doorSay(flagged), /sổ \(Journal\) chưa được nạp trên website.*\(mã: journal_index_absent\)/);
    assert.match(doorSay(doorOf([], null)), /Chưa đọc được danh sách công cụ.*\(mã: site_tools_unread\)/);
    assert.match(doorSay(doorOf([{ name: "journal.find" }], null, JOURNAL_TOOL.record)), /bản cũ.*\(mã: journal_door_old\)/);
    assert.equal(doorSay(doorOf(LISTED, null)), "");
    for (const s of Object.values({ a: doorSay(doorOf([], null)), b: doorSay(flagged) })) assert.match(s, /KHÔNG tạo file Excel/);
  });
});

describe("brain-api say (Q131-2, doc 20 §4)", () => {
  it("three sentences: index only · index + content · both empty; the pack adds the time", () => {
    assert.equal(sayOpening({ index: { rows: 3, source: "site" } }), "Em tra chỉ mục (3 dòng khớp)");
    assert.equal(sayOpening({ index: { rows: 1, source: "site" }, content: { notebooks: 2, passages: 0 } }), "Em tra chỉ mục (1 dòng khớp) và nội dung (2 sổ)");
    assert.match(sayOpening({ index: { rows: 0, source: "pack", as_of: "2026-10-23T16:39:00Z" } }), /^Em tra chỉ mục \(0 dòng khớp, theo chỉ mục lúc 23:39\)$/);
    const empty = { index: { rows: 0, source: "site" as const }, content: { notebooks: 1, passages: 0 } };
    assert.equal(bothEmpty(empty), true);
    assert.match(sayLine(empty), /chỉ mục không có dòng nào khớp; nội dung 1 sổ cũng không/);
    assert.equal(bothEmpty({ index: { rows: 0, source: "site" } }), false, "one layer only is never 'both empty'");
    assert.match(sayLine({ index: { rows: 0, source: "site" } }), /chưa được kết luận "không có"/);
    assert.match(sayLine({ index: { rows: 1, source: "site" }, content: { notebooks: 1, passages: 0 } }), /Chỉ mục CÓ dòng khớp.*KHÔNG kết luận "không có"/);
  });
});

describe("brain-api find (S131-B1, Q131-1)", () => {
  it("site answers ⇒ source site + rows; context_scope rides along; the trace keeps one line", async () => {
    resetBrainApiTraceForTest();
    const site = fakeCall(() => ok({ items: [ROW], total: 1 }));
    const r = await brainApi.find(scope, { text: "grok", layers: ["document", "notebook", "output"], limit: 10 }, { call: site.call, axis: { siteTools: LISTED } });
    assert.ok(r.ok && r.source === "site" && r.total === 1 && r.items[0]!.ref_code === "TL-45");
    assert.deepEqual(site.calls[0]!.args, { q: "grok", limit: 10, context_scope: { layers: ["document", "notebook", "output"] } });
    assert.equal(site.calls[0]!.readOnly, true);
    const tr = peekBrainApiTrace(scope.turnId);
    assert.deepEqual(tr.map((t) => [t.fn, t.tool, t.rows, t.source, t.door, t.gate]), [["find", "journal.find", 1, "site", "ready", "pass"]]);
    assert.deepEqual(drainBrainApiTrace(scope.turnId).length, 1);
    assert.deepEqual(drainBrainApiTrace(scope.turnId), []);
  });
  it("MCP_TOOL_NOT_FOUND ⇒ door missing (journal_not_loaded), answered — never a pack", async () => {
    const site = fakeCall(() => toolErr("MCP_TOOL_NOT_FOUND", "Unknown tool"));
    const r = await brainApi.find(scope, { text: "grok" }, { call: site.call, axis: { siteTools: LISTED, role: "owner", modes: ["notebook"], userHash: U } });
    assert.ok(!r.ok);
    assert.equal(r.code, "journal_not_loaded");
    assert.equal(r.door, "missing");
    assert.equal(r.answered, true);
    assert.equal(r.help_code, "journal_find");
    assert.match(r.hint, /^Kiểm tra/);
  });
  it("a door known missing from the list ⇒ no byte goes to the site", async () => {
    const site = fakeCall(() => ok({ items: [], total: 0 }));
    const r = await brainApi.find(scope, { text: "x" }, { call: site.call, axis: { siteTools: [{ name: "knowledge.search" }] } });
    assert.ok(!r.ok && r.code === "journal_not_loaded");
    assert.equal(site.calls.length, 0);
  });
  it("site slow ⇒ the person's doc_index pack answers (source pack + as_of); word-by-word match on title + summary", async () => {
    await replacePack(7, "100001", { kind: "doc_index", userHash: U, version: "v1", asOf: "2026-10-23T16:00:00Z", items: [
      { row: "meta", contract: "doc-index@3", rev: "r1", principal: "owner" },
      { row: "doc", code: "TL-45", entry_id: 45, kind: "biz.contract", title: "Hợp đồng Grok Labs", doc_date: "2026-10-20", state: "captured", summary: "Thuê API", layer: "document", tier: "L1" },
      { row: "doc", code: "TL-46", entry_id: 46, kind: "biz.contract", title: "Hợp đồng thuê kho", doc_date: "2026-10-21", state: "captured", summary: "Kho Bình Dương", layer: "document", tier: "L2" },
      { row: "job", ref: "JB-3", entry_id: 90, goal: "Soạn hợp đồng Grok", status: "reviewing", steps: [1, 2], output_refs: ["TL-45"] },
    ] });
    const site = fakeCall(() => transport("timeout"));
    const r = await brainApi.find(scope, { text: "grok", layers: ["document", "notebook", "output"], limit: 10 }, { call: site.call, axis: { siteTools: LISTED, role: "owner", modes: ["notebook"], userHash: U } });
    assert.ok(r.ok);
    assert.equal(r.source, "pack");
    assert.equal(r.as_of, "2026-10-23T16:00:00Z");
    assert.deepEqual(r.items.map((i) => i.ref_code), ["TL-45"], "the job row is outside the asked layers");
    const all = await brainApi.find(scope, { text: "grok" }, { call: site.call, axis: { siteTools: LISTED, role: "owner", modes: ["notebook"], userHash: U } });
    assert.ok(all.ok && all.items.map((i) => i.ref_code).sort().join() === "JB-3,TL-45");
    const none = await brainApi.find(scope, { text: "grok" }, { call: site.call, axis: { siteTools: LISTED } });
    assert.ok(!none.ok && none.code === "journal_unreachable" && none.answered === false, "no reader facts ⇒ no pack ⇒ the transport error");
  });
  it("cleanFindText drops the verbs / fillers, keeps the subject", () => {
    assert.equal(cleanFindText("tìm tài liệu liên quan đến grok cho anh"), "grok");
    assert.equal(cleanFindText("Hợp đồng Cty A ở đâu?"), "hợp đồng cty");
    assert.equal(cleanFindText("tìm giúp anh"), "");
    assert.deepEqual(findInPack([{ row: "doc", code: "TL-1", entry_id: 1, kind: "x", title: "A", doc_date: "", state: "captured" }], { text: "zzz" }), { items: [], total: 0 });
  });
});

describe("brain-api get (S131-B1 — row + layer, no content guessed)", () => {
  it("journal.get ⇒ row + layer; the layer from the row, the kind, or the ref prefix", async () => {
    const site = fakeCall(() => ok(ROW));
    const r = await brainApi.get(scope, { ref: "tl-45", version: "TL-45@1" }, { call: site.call, axis: { siteTools: LISTED } });
    assert.ok(r.ok && r.layer === "document" && r.row.ref_code === "TL-45");
    assert.deepEqual(site.calls[0]!.args, { ref: "TL-45", context_scope: { version: "TL-45@1" } });
    assert.equal(layerOfRef("NB-3"), "notebook");
    assert.equal(layerOfRef("TC-12"), "twin_sheet");
    assert.equal(layerOfRef("JB-1"), "job");
    assert.equal(layerOfRef("KN-9"), "skill");
    assert.equal(layerOfRef("XX-1"), null);
    assert.equal(layerOfRow({ kind: "fin.cash", ref_code: "TC-1" }), "twin_sheet");
    assert.equal(layerOfRow({ kind: "post.output" }), "output");
    const miss = await brainApi.get(scope, { ref: "TL-9" }, { call: fakeCall(() => toolErr("journal_not_found", "Không có dòng")).call, axis: { siteTools: LISTED } });
    assert.ok(!miss.ok && miss.code === "journal_not_found" && miss.answered);
    const bad = await brainApi.get(scope, {}, { call: site.call });
    assert.ok(!bad.ok && bad.code === "query_invalid");
  });
});

describe("brain-api record (S131-B6 — job required in a background-job step)", () => {
  const entry = { kind: "fin.cash", title: "Thu 2 triệu", summary: "", doc_date: "2026-10-24", card: { type: "income", amount: 2000000 }, idempotency_key: "job:job_abc123def:ghi_so:cashbook:1", source_ref: "job:job_abc123def:ghi_so" };
  it("inside a step (axis.quest) an entry without job{job_id, step_ref, role} is refused BEFORE the site (query_invalid, hint 'thiếu job')", async () => {
    const site = fakeCall(() => ok({ entries: [] }));
    const r = await brainApi.record(scope, { entries: [entry] }, { call: site.call, axis: { siteTools: LISTED, quest: { jobId: "job_abc123def", stepId: "ghi_so", role: "ledger" } } });
    assert.ok(!r.ok && r.code === "query_invalid");
    assert.match(r.hint, /thiếu job/);
    assert.equal(site.calls.length, 0, "no byte to the site");
    const linked = { ...entry, ...brainApi.link({ quest: { jobId: "job_abc123def", stepId: "ghi_so" } }, { role: "output", derived_from: ["journal:45", 0, "x"] }) };
    assert.deepEqual(linked.job, { job_id: "job_abc123def", role: "output", step_ref: "ghi_so" });
    assert.deepEqual(linked.derived_from, [45]);
    assert.equal(hasJobLink(linked), true);
    assert.equal(recordPrecheck({ entries: [linked] }, { axis: { quest: { jobId: "job_abc123def", stepId: "ghi_so" } } }), null);
    const site2 = fakeCall(() => ok({ entries: [{ idempotency_key: linked.idempotency_key, entry_id: 101, ref_code: "TC-101", status: "created" }] }));
    const r2 = await brainApi.record(scope, { entries: [linked] }, { call: site2.call, axis: { siteTools: LISTED, quest: { jobId: "job_abc123def", stepId: "ghi_so" } } });
    assert.ok(r2.ok);
    assert.deepEqual(r2.entries, [{ idempotency_key: linked.idempotency_key, entry_id: 101, ref_code: "TC-101", status: "created" }]);
    assert.equal(site2.calls[0]!.readOnly, false);
    assert.equal(site2.calls[0]!.name, "journal.record");
  });
  it("a chat turn (no quest) needs no job; keys are passed through untouched; policy ⇒ access_denied; unread list ⇒ fail-closed for a write", async () => {
    const site = fakeCall(() => ok({ entries: [{ idempotency_key: "chat:abcd", entry_id: 5, ref_code: "TC-5", status: "exists" }] }));
    const r = await brainApi.record(scope, { entries: [{ ...entry, idempotency_key: "chat:abcd" }] }, { call: site.call, axis: { siteTools: LISTED } });
    assert.ok(r.ok && r.entries[0]!.status === "exists");
    assert.equal((site.calls[0]!.args.entries as { idempotency_key: string }[])[0]!.idempotency_key, "chat:abcd");
    const denied = await brainApi.record(scope, { entries: [entry] }, { call: fakeCall(() => toolErr("MCP_ROLE_GROUP_DENIED", "no")).call, axis: { siteTools: LISTED } });
    assert.ok(!denied.ok && denied.code === "access_denied" && denied.site_code === "MCP_ROLE_GROUP_DENIED");
    const unread = fakeCall(() => ok({ entries: [] }));
    const u = await brainApi.record(scope, { entries: [entry] }, { call: unread.call, axis: { siteTools: [] } });
    assert.ok(!u.ok && u.code === "site_tools_unread" && u.door === "unread");
    assert.equal(unread.calls.length, 0);
    resetSiteToolsCacheForTest();
  });
});
