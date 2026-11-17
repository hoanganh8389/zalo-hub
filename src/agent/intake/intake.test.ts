import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { bootWpTest, type WpTestContext } from "../../wp-surface/wp-test-harness.js";

/** PHASE-0.127 W2 — S127-B10 job-request@1 · B23 the format slot · B24 new session after idle · B11 session-compact@1 (doc 53 §6 W2-1…W2-9). */
// [2026-10-21 09:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 W2 — new file.

let ctx: WpTestContext;
let R: typeof import("./job-request.js");
let G: typeof import("./session-gate.js");
let C: typeof import("../../conversation/session-compact.js");
let Db: typeof import("../../db/index.js");

before(async () => {
  ctx = await bootWpTest({});
  R = await import("./job-request.js");
  G = await import("./session-gate.js");
  C = await import("../../conversation/session-compact.js");
  Db = await import("../../db/index.js");
});
after(async () => ctx.close());

// [2026-10-24 06:07 PM Johnny Chu - Chu Hoàng Anh] R-DIRECT-FIRST (supreme, owner 18:0x) — which multi requests the chat turn makes at once instead of the planner
describe("R-DIRECT-FIRST — the planner door", () => {
  it("DF-1 look up · read · write · make a document only ⇒ direct; anything that sends / posts / pays / books / schedules ⇒ the planner; > 4 tasks ⇒ the planner", () => {
    assert.equal(R.directFirstOnly(["contract", "document"]), true, "soạn hợp đồng (tìm mẫu + soạn)");
    assert.equal(R.directFirstOnly(["research", "document"]), true, "nghiên cứu rồi làm Word");
    assert.equal(R.directFirstOnly(["notebook", "contract", "document"]), true, "tìm mẫu trong sổ + soạn + Word");
    for (const g of ["zalo_chat", "social", "ledger", "schedule", "website", "commerce", "contacts", "apps", "media"]) assert.equal(R.directFirstOnly(["document", g]), false, g);
    assert.equal(R.directFirstOnly(["research", "research", "document", "document", "document"]), false, "> 4 tasks");
    assert.equal(R.directFirstOnly([]), false);
    assert.equal(R.suggestFormat("lập kế hoạch marketing tháng 11"), "Word");
    assert.equal(R.suggestFormat("lập bảng chi phí quý 4"), "Excel");
  });
});

describe("PHASE-0.127 job-request@1 + the format slot", () => {
  it("W2-8 the record has kind + decision, never the words or a phone", () => {
    const r = R.buildJobRequest({ at: "2026-10-21T14:00:00.000Z", text: "gọi 0912345678 rồi làm báo cáo", role: "owner", intentKind: "multi", intentSource: "model", conf: 0.8, groups: ["contacts", "document", "document"], decision: "open_quest" });
    assert.equal(r.kind, "multi");
    assert.equal(r.decision, "open_quest");
    assert.deepEqual(r.intent.groups, ["contacts", "document"]);
    assert.ok(!JSON.stringify(r).includes("0912345678"));
    assert.equal(r.text_chars, "gọi 0912345678 rồi làm báo cáo".length);
    assert.equal(R.buildJobRequest({ at: "x", text: "", role: "owner", intentKind: null, intentSource: "none", conf: null, groups: [], decision: "answer_gate" }).kind, "answer");
    assert.equal(R.buildJobRequest({ at: "x", text: "", role: "owner", intentKind: "do", intentSource: "model", conf: 1, groups: [], decision: "single_tool" }).kind, "single");
    assert.equal(R.buildJobRequest({ at: "x", text: "", role: "owner", intentKind: "status", intentSource: "model", conf: 1, groups: [], decision: "status" }).kind, "status");
  });

  it("the <yeu_cau> block keeps the words as data (tags escaped) + known slots + the previous session", () => {
    const x = R.jobRequestXml({ kind: "multi", slots: { deliverable: { value: "Excel", source: "asked" } } }, "làm <b>báo cáo</b>", "<phien_truoc>…</phien_truoc>");
    assert.match(x, /^<yeu_cau kind="multi">/);
    assert.ok(x.includes("‹b›báo cáo‹/b›"));
    assert.ok(x.includes('<o ten="deliverable" nguon="asked">Excel</o>'));
    assert.ok(x.includes("<ngu_canh_phien>\n<phien_truoc>"));
  });

  it("W2-1/W2-2 a document step without a format (and no file) is missing; said / attached is not", () => {
    assert.equal(R.deliverableMissing({ text: "làm file báo cáo doanh thu tháng 9", groups: ["ledger", "document"], hasFile: false }), true);
    assert.equal(R.deliverableMissing({ text: "tìm nghiên cứu rồi làm Word", groups: ["research", "document"], hasFile: false }), false);
    assert.equal(R.deliverableMissing({ text: "làm báo cáo từ file này", groups: ["document"], hasFile: true }), false);
    assert.equal(R.deliverableMissing({ text: "tìm rồi tóm tắt", groups: ["research", "notebook"], hasFile: false }), false);
    assert.equal(R.deliverableMissing({ text: "tìm hợp đồng của chị Lan rồi gửi file cho chị ấy", groups: ["notebook", "document"], hasFile: false }), false, "sending an existing file asks nothing");
    assert.equal(R.suggestFormat("báo cáo doanh thu tháng 9"), "Excel");
    assert.equal(R.suggestFormat("bài viết về dinh dưỡng"), "Word");
  });

  it("the question: option 1 = suggestion, 0 = stop; 'ok' / '1' = suggestion, a number / a name picks, '0' stops, a long sentence is not an answer", () => {
    const q = R.formatQuestion("báo cáo doanh thu");
    assert.equal(q.options[0], "Excel");
    assert.match(q.text, /1\. em đề xuất: Excel/);
    assert.match(q.text, /0\. thôi/);
    assert.equal(R.resolveFormatReply("ok", q.options), "Excel");
    assert.equal(R.resolveFormatReply("1", q.options), "Excel");
    assert.equal(R.resolveFormatReply("2", q.options), q.options[1]);
    assert.equal(R.resolveFormatReply("pdf nhé", q.options), "PDF");
    assert.equal(R.resolveFormatReply("0", q.options), "stop");
    assert.equal(R.resolveFormatReply("thôi khỏi", q.options), "stop");
    assert.equal(R.resolveFormatReply("à mà em xem giúp anh lịch họp chiều mai có gì không nhé", q.options), null);
  });

  it("the open question lives 15 minutes, one per chat", () => {
    const t0 = 1_000_000;
    R.rememberSlotAsk("a:1", { text: "x", recent: [], tasks: [], options: ["Excel"], round: 1 }, t0);
    assert.ok(R.peekSlotAsk("a:1", t0 + 60_000));
    assert.equal(R.peekSlotAsk("a:1", t0 + R.SLOT_ASK_TTL_MS + 1), undefined);
    R.rememberSlotAsk("a:2", { text: "y", recent: [], tasks: [], options: ["Word"], round: 1 }, t0);
    R.takeSlotAsk("a:2");
    assert.equal(R.peekSlotAsk("a:2", t0), undefined);
  });
});

describe("PHASE-0.127 new session after idle (D127-13)", () => {
  it("W2-5/W2-6 ≥ 6 h is a new session, 5 h 59 is not, a first message ever is not", () => {
    const now = Date.parse("2026-10-21T14:00:00.000Z");
    assert.equal(G.isIdleGap("2026-10-21T07:50:00.000Z", now, 6), true);
    assert.equal(G.isIdleGap("2026-10-21T08:01:00.000Z", now, 6), false);
    assert.equal(G.isIdleGap(null, now, 6), false);
    assert.equal(G.sessionIdleHours(), 6);
  });

  it("the notice is one line written by code, with the last job when there is one", () => {
    assert.equal(G.idleNotice(6, "JB-918"), "(Đã hơn 6 giờ từ lần trước — em mở phiên mới; việc cũ em vẫn nhớ ở sổ: JB-918.)");
    assert.equal(G.idleNotice(6, null), "(Đã hơn 6 giờ từ lần trước — em mở phiên mới.)");
  });

  it("reads the newest stored message (a boundary counts as already new) and the last job of THIS chat", async () => {
    const db = Db.getDb();
    await db.run("INSERT INTO messages (account_id, thread_id, role, content, created_at) VALUES ('acc-s', '777', 'user', 'chào', '2026-10-21T01:00:00.000Z')");
    assert.deepEqual(await G.lastMessageOf("acc-s", "777"), { at: "2026-10-21T01:00:00.000Z", boundary: false });
    await db.run("INSERT INTO messages (account_id, thread_id, role, content, created_at) VALUES ('acc-s', '777', 'assistant', '[PHIÊN MỚI]', '2026-10-21T02:00:00.000Z')");
    assert.equal((await G.lastMessageOf("acc-s", "777"))?.boundary, true);
    assert.equal(await G.lastMessageOf("acc-s", "nope"), null);
    const c = (thread: string) => JSON.stringify({ origin: { account_id: "acc-s" }, inputs: { thread_id: thread, plan: { goal: "Tìm rồi viết Word" } } });
    const now = new Date().toISOString();
    await db.run("INSERT INTO assistant_jobs (job_id, tenant_id, owner_user_ref, idempotency_key, skill_id, skill_version, skill_hash, contract_json, status, event_seq, created_at, updated_at) VALUES ('job_sess_other0', 9, 'u', 'k1', 'plan:p', 1, '', ?, 'completed_verified', 0, ?, ?)", [c("888"), now, now]);
    await db.run("INSERT INTO assistant_jobs (job_id, tenant_id, owner_user_ref, idempotency_key, skill_id, skill_version, skill_hash, contract_json, status, event_seq, created_at, updated_at) VALUES ('job_sess_mine00', 9, 'u', 'k2', 'plan:p', 1, '', ?, 'completed_partial', 0, ?, ?)", [c("777"), now, now]);
    assert.equal(await G.lastJobRefOf(9, "acc-s", "777"), "«Tìm rồi viết Word»", "S127-OR7: the goal in words, never the raw cell job id");
  });
});

// @scoreboard:session_compact — the agentic flag AGENTIC_STATIC.session_compact is backed by these cases
describe("PHASE-0.127 session-compact@1", () => {
  it("W2-9 ≤ 1 200 chars: the summary is cut first, then the oldest jobs; ids are never cut", () => {
    const jobs = Array.from({ length: 6 }, (_, k) => ({ job_id: `job_${String(k).padStart(12, "0")}`, status: "completed_verified", goal: "g".repeat(200) }));
    const x = C.compactXml({ from: "2026-10-20T10:00:00.000Z", to: "2026-10-21T10:00:00.000Z", messages: 40, summary: "s".repeat(2000), jobs, files: ["bao-cao - v2.docx"], open: ["Giữ bảng tổng quát?"] });
    assert.ok(x.length <= C.SESSION_COMPACT_MAX, String(x.length));
    assert.match(x, /^<phien_truoc tu="2026-10-20T10:00" den="2026-10-21T10:00" so_tin="40">/);
    for (const m of x.matchAll(/ma="([^"]+)"/g)) assert.match(m[1]!, /^job_\d{12}$/);
    assert.ok(x.includes("<tep>bao-cao - v2.docx</tep>"));
    assert.ok(x.endsWith("</phien_truoc>"));
  });

  it("compactSession reads the ending session BEFORE the boundary clears it, stores it (059), readSessionCompact gives it back; nothing worth carrying ⇒ nothing stored", async () => {
    const db = Db.getDb();
    await db.run("INSERT INTO threads (account_id, thread_id, thread_type, summary) VALUES ('acc-c', '555', 0, 'Chủ cần báo cáo doanh thu tháng 9 bằng Excel')");
    await db.run("INSERT INTO messages (account_id, thread_id, role, content, created_at) VALUES ('acc-c', '555', 'user', 'làm báo cáo', '2026-10-21T01:00:00.000Z')");
    const xml = await C.compactSession(9, "acc-c", "555", "2026-10-21T09:00:00.000Z");
    assert.match(xml, /<muc_tieu>Chủ cần báo cáo doanh thu tháng 9 bằng Excel<\/muc_tieu>/);
    // [2026-11-15 08:17 PM Johnny Chu - Chu Hoàng Anh] owner 15/11: session resume is OFF by default (SESSION_ROLLOVER) ⇒ nothing is read back
    const { env } = await import("../../config/env.js");
    assert.equal(G.sessionRolloverOn(), false, "default off");
    assert.equal(await C.readSessionCompact("acc-c", "555", Date.parse("2026-10-21T10:00:00.000Z")), null, "off ⇒ the old session is not carried into the next request");
    (env as { SESSION_ROLLOVER: boolean }).SESSION_ROLLOVER = true;
    try {
      assert.equal(G.sessionRolloverOn(), true);
      assert.equal(await C.readSessionCompact("acc-c", "555", Date.parse("2026-10-21T10:00:00.000Z")), xml);
      assert.equal(await C.readSessionCompact("acc-c", "555", Date.parse("2026-10-30T10:00:00.000Z")), null, "older than 7 days ⇒ not used");
    } finally {
      (env as { SESSION_ROLLOVER: boolean }).SESSION_ROLLOVER = false;
    }
    await db.run("INSERT INTO threads (account_id, thread_id, thread_type, summary) VALUES ('acc-c', '556', 0, '')");
    assert.equal(await C.compactSession(9, "acc-c", "556"), "");
  });
});

// [2026-10-22 04:47 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S127-SK6 (G-SK-10) — the request says which skill it matched / loaded / why not
describe("PHASE-0.128 S127-SK6 job-request@1 skill slot", () => {
  it("loaded ⇒ its name, no reason · matched but dropped ⇒ the drop code · nothing matched ⇒ no_match · the skill block did not run ⇒ no slot", () => {
    const p = (matched: string | null, loaded: string | null, dropped: string | null) => ({ matched: matched ? { name: matched } : null, loaded: loaded ? { name: loaded } : null, dropped: dropped ? { reason: dropped } : null });
    assert.deepEqual(R.skillSlotOf(p("ghi-so", "ghi-so", null)), { candidates: ["ghi-so"], loaded: "ghi-so", reason: null });
    assert.deepEqual(R.skillSlotOf(p("hoc-tu-vung", null, "denied")), { candidates: ["hoc-tu-vung"], loaded: null, reason: "denied" });
    assert.deepEqual(R.skillSlotOf(p(null, null, null)), { candidates: [], loaded: null, reason: "no_match" });
    assert.equal(R.skillSlotOf(null), undefined);
    const rec = R.buildJobRequest({ at: "2026-10-22T09:47:00.000Z", text: "ghi khoản thu 2 triệu", role: "owner", intentKind: "do", intentSource: "model", conf: 0.9, groups: ["ledger"], decision: "single_tool", skill: R.skillSlotOf(p("ghi-so", "ghi-so", null)) });
    assert.deepEqual(rec.skill, { candidates: ["ghi-so"], loaded: "ghi-so", reason: null });
    assert.deepEqual(R.jobRequestProblems(rec as unknown as Record<string, unknown>), [], "names and codes only — still no words, no phone");
    assert.equal("skill" in R.buildJobRequest({ at: "2026-10-22T09:47:00.000Z", text: "chào em", role: "owner", intentKind: null, intentSource: "none", conf: null, groups: [], decision: "chat" }), false);
  });
});
