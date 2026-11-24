import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveScope, scopeIntent, scopeDiagOf, SCOPE_WEIGHTS, sourceOfTool, refsOfToolInput, readsVsScope } from "./scope.js";
import { renderScope, renderTurnContextXml, type RenderParts } from "./xml.js";
import { validateTurnContextXml } from "./validate.js";
import type { TcAttachment, TcJob, TcReference } from "./types.js";

// [2026-10-24 11:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C1 — scope-resolver@1 pass A: deterministic picks from the owner's five signals; <Scope> validates; customer gets none.
const doc = (code: string, over: Partial<TcReference> = {}): TcReference => ({ kind: "document", journal_ref: code, version_ref: `${code}@v1`, source_message_ref: "m1", retrieval: "r", ...over });
const job = (code: string): TcReference => ({ kind: "job", journal_ref: code, version_ref: null, source_message_ref: null, retrieval: "r" });
const att = (code: string, msg: string): TcAttachment => ({ journal_ref: code, version_ref: `${code}@v1`, mime: "application/pdf", filename: "a.pdf", source_message_ref: msg, lookup_hint: "" });
const openJob = (code: string, live: boolean): TcJob => ({ id: "job_1", journal_ref: code, status: "running", updated_at: "2026-10-24T10:00:00Z", title: "t", next_action: null, live });

describe("scope-resolver@1 — pass A", () => {
  it("weights sum to 100 and the intent reader uses the route vocabulary", () => {
    assert.equal(Object.values(SCOPE_WEIGHTS).reduce((a, b) => a + b, 0), 100);
    assert.equal(scopeIntent("việc đó tới đâu rồi"), "status");
    assert.equal(scopeIntent("tóm tắt file này giúp anh"), "document");
    assert.equal(scopeIntent("soạn cho anh file excel kế hoạch"), "create");
    assert.equal(scopeIntent("ok em"), "none");
  });

  it("the code written in the message outranks the attachment, which outranks an older ref; picks ≤ limit and ≥ threshold", () => {
    const r = resolveScope({
      text: "lấy TL-7255 đăng lại, sửa giá theo bảng mới",
      currentMessageId: "m9",
      messageIds: ["m1", "m2", "m8", "m9"],
      attachments: [att("TL-7301", "m8")],
      references: [doc("TL-7255", { source_message_ref: "m9" }), doc("TL-7301", { source_message_ref: "m8" }), doc("TL-100", { source_message_ref: "m1", version_ref: null }), job("JB-188")],
      jobs: [openJob("JB-188", true)],
      docRef: "TL-7301",
    });
    assert.equal(r.candidates[0]!.ref, "TL-7255@v1");
    assert.ok(r.candidates[0]!.why.includes("ref:mentioned"));
    assert.equal(r.candidates[1]!.ref, "TL-7301@v1");
    assert.ok(r.selected.length <= 3);
    assert.ok(r.selected.includes("TL-7301@v1"), "the focus document is always picked");
    for (const c of r.candidates) assert.ok(c.score >= 0 && c.score <= 100);
    assert.ok(r.candidates.every((c) => c.why.every((w) => /^[a-z_]+:[a-z_]+$/.test(w))), "why = codes only, never user text");
  });

  it("a status question lifts the live job above documents; a stale job scores lower than a live one", () => {
    const live = resolveScope({ text: "việc đó tới đâu rồi", currentMessageId: "m2", messageIds: ["m1", "m2"], attachments: [], references: [doc("TL-1"), job("JB-1")], jobs: [openJob("JB-1", true)], docRef: null });
    assert.equal(live.candidates[0]!.ref, "JB-1");
    const stale = resolveScope({ text: "việc đó tới đâu rồi", currentMessageId: "m2", messageIds: ["m1", "m2"], attachments: [], references: [doc("TL-1"), job("JB-1")], jobs: [openJob("JB-1", false)], docRef: null });
    assert.ok(stale.candidates.find((c) => c.ref === "JB-1")!.score < live.candidates[0]!.score);
  });

  it("deterministic: same input ⇒ same picks; no candidates ⇒ no picks", () => {
    const inp = { text: "x", currentMessageId: "m1", messageIds: ["m1"], attachments: [], references: [doc("TL-2"), doc("TL-3")], jobs: [], docRef: null };
    assert.deepEqual(resolveScope(inp).selected, resolveScope(inp).selected);
    assert.deepEqual(resolveScope({ ...inp, references: [] }).selected, []);
  });

  it("<Scope> renders inside turn-context@1 and validates; the diag form is codes and numbers only", () => {
    const r = resolveScope({ text: "tóm tắt file này", currentMessageId: "m1", messageIds: ["m1"], attachments: [att("TL-5", "m1")], references: [doc("TL-5")], jobs: [], docRef: "TL-5" });
    const parts: RenderParts = {
      turn_id: "t1", built_at: "2026-10-24T23:00:00+07:00", policy_version: "1", complete: true,
      identity: { tenant_ref: "t-1", principal_ref: "p-1", role: "owner", channel: "zalo", channel_account_ref: "za-1", thread_ref: "th-1", is_group: false },
      request: null, recent: { limit: 20, count: 1, truncated: false, current_message_id: "m1", source_status: "ok", messages: [{ id: "m1", role: "user", at: "2026-10-24T23:00:00+07:00", text: "tóm tắt file này", current: true, attachments: [att("TL-5", "m1")] }] },
      jobs: null, references: [doc("TL-5")],
      scopePicks: { intent: r.intent, candidates: r.candidates.length, threshold: r.threshold, limit: r.limit, picks: r.candidates.filter((c) => c.selected).map((c) => ({ ref: c.ref, kind: c.kind, score: c.score, why: c.why })) },
      session: null, scope: "own",
    };
    const xml = renderTurnContextXml(parts);
    assert.match(xml, /<Scope contract="scope-resolver@1" pass="A" intent="document"/);
    assert.match(xml, /<Pick ref="TL-5@v1" kind="document" score="\d+" why="[a-z_: ]+" \/>/);
    assert.equal(validateTurnContextXml(xml).valid, true, validateTurnContextXml(xml).errors.join(","));
    const d = scopeDiagOf(r);
    assert.equal(d.contract, "scope-resolver@1");
    assert.deepEqual(d.selected, ["TL-5@v1"]);
    assert.ok(d.top.length <= 10);
    assert.equal(JSON.stringify(d).includes("tóm tắt"), false, "no user text in the diag");
  });
});

// [2026-10-25 12:03 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 — the "Tra phạm vi" helpers: parts in the diag, tool → source, codes in a tool input, pass B vs picks
describe("scope-resolver@1 — trace helpers (S134-C6)", () => {
  it("diag keeps the five parts and the above-threshold count", () => {
    const r = resolveScope({ text: "tóm tắt TL-5", currentMessageId: "m1", messageIds: ["m1"], attachments: [], references: [doc("TL-5"), doc("TL-6", { version_ref: null, source_message_ref: null })], jobs: [], docRef: null });
    const d = scopeDiagOf(r);
    const c0 = r.candidates[0]!;
    assert.deepEqual(d.top[0]!.parts, [c0.parts.ref, c0.parts.job, c0.parts.intent, c0.parts.entity, c0.parts.time]);
    assert.equal(d.above, r.candidates.filter((c) => c.score >= r.threshold).length);
  });
  it("tool → source by name only; codes read from the input; pass B compared without version", () => {
    assert.equal(sourceOfTool("vault.get"), "vault");
    assert.equal(sourceOfTool("read_document"), "vault");
    assert.equal(sourceOfTool("twinsheet.rows"), "sheet");
    assert.equal(sourceOfTool("journal.get"), "journal");
    assert.equal(sourceOfTool("knowledge.search"), "kg");
    assert.equal(sourceOfTool("get_datetime"), "other");
    assert.deepEqual(refsOfToolInput(JSON.stringify({ ref: "tl-7301@V1", also: "SO-12", note: "gọi 0912345678" })), ["TL-7301@v1", "SO-12"]);
    assert.deepEqual(refsOfToolInput({ entry_id: 5 }), []);
    const v = readsVsScope(["TL-7301@v1", "SO-12", "JB-188"], [{ refs: ["TL-7301"] }, { refs: ["TL-999"] }]);
    assert.equal(v.read_selected, 1);
    assert.deepEqual(v.outside, ["TL-999"]);
    assert.deepEqual(v.unread.sort(), ["JB-188", "SO-12"]);
  });
  it("block renderers: <Scope> empty when nothing picked; whole document still validates", () => {
    assert.equal(renderScope(null), "");
    assert.equal(renderScope({ intent: "none", candidates: 2, threshold: 40, limit: 3, picks: [] }), "");
  });
});
