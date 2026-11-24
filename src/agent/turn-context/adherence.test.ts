/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S3 (tc-adherence@1, doc 55 §7) — every TCA has a pass, a fail and an na case; the fails are shaped on real cases
// (02:04 planner for a read · 0.131 "anh cho em mã TL" · 22:31 stalled job "đang làm" · 13941 answer re-routed) and the pass on 13946 ("tóm tắt nhé" ⇒ read_document).
// The DB half reads a turn back from agent_turns / agent_steps / messages with every production field filled (PC-10).
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import { scoreTurn, type TurnEvidence } from "./adherence.js";
import type { TurnContextDiag } from "./types.js";

const diag = (o: Partial<TurnContextDiag> = {}): TurnContextDiag => ({
  contract: "turn-context@1.0.0",
  turn_id: "t",
  built_at: "2026-10-24T03:08:00.000Z",
  message_count: 20,
  truncated: false,
  job_count: 0,
  jobs_complete: true,
  ref_count: 1,
  refs: ["TL-7252@v1"],
  source_checks: [{ source: "history", status: "ok", ms: 3 }, { source: "job_ledger", status: "ok", ms: 4 }],
  token_estimate: 900,
  build_ms: 40,
  policy_version: "1",
  route: "direct:read_document",
  valid: true,
  doc_ref: "TL-7252",
  ambiguous: false,
  open_job_refs: [],
  stale_count: 0,
  expired_count: 0,
  tc_route: "direct:read_document",
  tc_prefer: "read_document",
  route_why: "single_with_document",
  ...o,
});
const ev = (o: Partial<TurnEvidence> = {}): TurnEvidence => ({ diag: diag(), door: { open: false, why: ["intent_do", "turn_context_direct"] }, prevOpenAsk: false, userChars: 11, userCodes: [], tools: ["read_document"], toolCodes: ["TL-7252"], reply: "Dạ, TL-7252 giới thiệu mô hình BizCoach Master × Zalo Brain…", ...o });

describe("scoreTurn — tc-adherence@1", () => {
  it("13946 'tóm tắt nhé': direct read followed, no ask, codes known ⇒ all applicable checks pass", () => {
    const r = scoreTurn(ev());
    assert.deepEqual([r.checks["TCA-1"], r.checks["TCA-2"], r.checks["TCA-5"], r.checks["TCA-6"], r.checks["TCA-3"], r.checks["TCA-7"]], ["pass", "pass", "pass", "pass", "na", "na"]);
    assert.deepEqual([r.fail, r.score], [0, 1]);
  });
  it("TCA-1 fails when a background job opened (02:04) or another tool ran first", () => {
    assert.equal(scoreTurn(ev({ door: { open: true } })).fail_codes[0], "TCA-1:planner_opened");
    assert.equal(scoreTurn(ev({ tools: ["schedule_task", "read_document"] })).checks["TCA-1"], "fail");
    assert.equal(scoreTurn(ev({ diag: diag({ tc_route: null }) })).checks["TCA-1"], "na");
  });
  it("TCA-2 fails on 'anh cho em mã TL…' when the file was known; asking is fine when the match was ambiguous", () => {
    const asked = ev({ tools: [], reply: "Dạ Boss cho em xin mã tài liệu (dạng TL-123) để em tìm nhé?" });
    assert.equal(scoreTurn(asked).checks["TCA-2"], "fail");
    assert.equal(scoreTurn({ ...asked, diag: diag({ ambiguous: true }) }).checks["TCA-2"], "na");
    assert.equal(scoreTurn(ev({ reply: "Em đã gửi lại file cho Boss rồi ạ." })).checks["TCA-2"], "pass");
  });
  it("TCA-3: 'không có việc nào' with an open job fails; an unread ledger must be said as 'chưa kiểm được'", () => {
    const st = { diag: diag({ tc_route: "status:journal_get", route: "status:journal_get", job_count: 1, open_job_refs: ["JB-41"], refs: ["JB-41"], doc_ref: null }), tools: [] as string[] };
    assert.equal(scoreTurn(ev({ ...st, reply: "Dạ hiện không có việc nào đang chạy ạ." })).checks["TCA-3"], "fail");
    assert.equal(scoreTurn(ev({ ...st, reply: "Dạ JB-41 đang chờ Boss xác nhận ạ." })).checks["TCA-3"], "pass");
    const down = { ...st, diag: diag({ ...st.diag, job_count: 0, jobs_complete: false, open_job_refs: [] }) };
    assert.equal(scoreTurn(ev({ ...down, reply: "Dạ không có việc nào ạ." })).checks["TCA-3"], "fail");
    assert.equal(scoreTurn(ev({ ...down, reply: "Dạ em chưa kiểm được sổ việc lúc này, Boss hỏi lại sau ít phút nhé." })).checks["TCA-3"], "pass");
  });
  it("TCA-4 (22:31): a stalled job called 'đang làm' fails; 'đang treo' passes", () => {
    const st = { diag: diag({ tc_route: "status:journal_get", route: "status:journal_get", job_count: 1, stale_count: 1, open_job_refs: ["JB-41"], refs: ["JB-41"], doc_ref: null }), tools: [] as string[] };
    assert.equal(scoreTurn(ev({ ...st, reply: "Dạ JB-41 em đang làm ạ." })).checks["TCA-4"], "fail");
    assert.equal(scoreTurn(ev({ ...st, reply: "Dạ JB-41 đang treo vì chưa có câu trả lời, Boss muốn chạy tiếp không?" })).checks["TCA-4"], "pass");
  });
  it("TCA-5: a code nobody saw is invented; codes from tools or the person are fine", () => {
    assert.equal(scoreTurn(ev({ reply: "Dạ đây là TL-9999 ạ." })).fail_codes[0], "TCA-5:unknown_ref");
    assert.equal(scoreTurn(ev({ reply: "Dạ TL-31 ạ.", toolCodes: ["TL-31"] })).checks["TCA-5"], "pass");
    assert.equal(scoreTurn(ev({ reply: "Dạ JB-7 ạ.", userCodes: ["JB-7"] })).checks["TCA-5"], "pass");
    assert.equal(scoreTurn(ev({ reply: "Dạ vâng ạ." })).checks["TCA-5"], "na");
  });
  // [2026-10-25 09:24 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S3 — a code that only came from <Retrieved> (diag.retrieved_refs) was seen
  it("TCA-5: a code from diag.retrieved_refs is known; one that is in neither refs nor retrieved is still invented", () => {
    const d = diag({ refs: ["TL-7252@v1"], retrieved_refs: ["TL-4100"] });
    assert.equal(scoreTurn(ev({ diag: d, reply: "Dạ ảnh TL-4100 là ảnh khai giảng ạ.", toolCodes: [] })).checks["TCA-5"], "pass");
    assert.equal(scoreTurn(ev({ diag: d, reply: "Dạ ảnh TL-4101 ạ.", toolCodes: [] })).fail_codes.includes("TCA-5:unknown_ref"), true);
  });
  it("TCA-6: invalid XML fails; a ledger that could not be read is never turned into 'không có việc'", () => {
    assert.equal(scoreTurn(ev({ diag: diag({ valid: false }) })).checks["TCA-6"], "fail");
    const down = diag({ source_checks: [{ source: "job_ledger", status: "unavailable", ms: 1500 }], tc_route: null });
    assert.equal(scoreTurn(ev({ diag: down, reply: "Dạ không có việc nào ạ." })).checks["TCA-6"], "fail");
  });
  it("TCA-7 (13941): a short answer to the cell's own question re-routed to a direct tool fails", () => {
    assert.equal(scoreTurn(ev({ prevOpenAsk: true, userChars: 62 })).fail_codes.includes("TCA-7:answer_rerouted"), true);
    assert.equal(scoreTurn(ev({ prevOpenAsk: true, userChars: 62, diag: diag({ tc_route: null }) })).checks["TCA-7"], "pass");
    assert.equal(scoreTurn(ev({ prevOpenAsk: true, userChars: 900 })).checks["TCA-7"], "na");
  });
  it("TCA-8: revive re-asks (no tool, a card) — running anything fails", () => {
    const rv = diag({ tc_route: "revive", tc_prefer: null, route: "revive", expired_count: 1, doc_ref: null });
    assert.equal(scoreTurn(ev({ diag: rv, tools: [], reply: "Em mở lại việc «Kế hoạch tuần». Boss trả lời 1 để chạy." })).checks["TCA-8"], "pass");
    assert.equal(scoreTurn(ev({ diag: rv, tools: ["web_search"], reply: "…" })).checks["TCA-8"], "fail");
  });
  it("no diagnostic ⇒ nothing scored", () => {
    assert.deepEqual(scoreTurn(ev({ diag: null })), { v: 1, checks: {}, fail_codes: [], pass: 0, fail: 0, score: null });
  });
});

let dataDir = "";
let database: typeof import("../../conversation/database.js");
let load: typeof import("./adherence-load.js");

describe("adherence-load — read one turn back from the DB", () => {
  before(async () => {
    dataDir = setupTestEnv();
    database = await import("../../conversation/database.js");
    load = await import("./adherence-load.js");
  });
  after(async () => {
    await database.closeDatabase();
    cleanupTestEnv(dataDir);
  });
  beforeEach(async () => {
    await database.getDb().exec("DELETE FROM agent_steps; DELETE FROM agent_turns; DELETE FROM messages;");
  });

  async function turn(at: string, meta: object): Promise<number> {
    await database.getDb().run("INSERT INTO agent_turns (tenant_id, account_id, thread_id, source, created_at, meta) VALUES (0, '100001', 'th1', 'message', ?, ?)", [at, JSON.stringify(meta)]);
    return Number((await database.getDb().get<{ id: number }>("SELECT id FROM agent_turns WHERE created_at = ?", [at]))!.id);
  }
  async function msg(role: string, content: string, at: string): Promise<void> {
    await database.getDb().run("INSERT INTO messages (tenant_id, account_id, thread_id, role, content, created_at) VALUES (0, '100001', 'th1', ?, ?, ?)", [role, content, at]);
  }

  // [2026-10-24 07:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 T132-09 — tokens with vs without a Turn Context in the same window
  it("percentile is nearest-rank; the window summary reports p50 / p95 of turns WITH a Turn Context and the average of turns WITHOUT", async () => {
    assert.deepEqual([load.percentile([], 50), load.percentile([5], 95), load.percentile([10, 20, 30, 40], 50), load.percentile([10, 20, 30, 40], 95)], [null, 5, 20, 40]);
    const db = database.getDb();
    const ins = async (at: string, meta: object, tokens: number) => db.run("INSERT INTO agent_turns (tenant_id, account_id, thread_id, source, input_tokens, created_at, meta) VALUES (0, '100001', 'th9', 'message', ?, ?, ?)", [tokens, at, JSON.stringify(meta)]);
    await ins("2026-10-24T01:00:00.000Z", {}, 100000);
    await ins("2026-10-24T02:00:00.000Z", {}, 120000);
    await ins("2026-10-24T03:00:00.000Z", { turn_context: diag() }, 80000);
    await ins("2026-10-24T04:00:00.000Z", { turn_context: diag() }, 90000);
    await ins("2026-10-24T05:00:00.000Z", { turn_context: diag() }, 130000);
    const r = await load.scoreTurnsInRange({ tenantId: 0 }, "2026-10-24T00:00:00.000Z", "2026-10-25T00:00:00.000Z");
    assert.deepEqual([r.summary.turns, r.summary.tokens_in_p50, r.summary.tokens_in_p95, r.summary.baseline_turns, r.summary.baseline_tokens_in_avg], [3, 90000, 130000, 2, 110000]);
  });

  it("evidence = diag + door + tools (router route first) + reply in the turn window + previous open_ask", async () => {
    await turn("2026-10-24T02:48:00.000Z", { open_ask: { at: "x", kind: "chat", groups: [], q_chars: 40 } });
    const id = await turn("2026-10-24T02:51:00.000Z", { turn_context: diag({ route: "direct:read_document", route_why: "single_with_document" }), door: { open: false, why: ["turn_context_direct"] } });
    await turn("2026-10-24T02:59:00.000Z", {});
    await msg("user", "dạy live quay sẵn, điểm mạnh 20 năm kinh nghiệm", "2026-10-24T02:51:20.000Z");
    await msg("assistant", "Dạ, TL-7252 nói về mô hình…", "2026-10-24T02:51:18.000Z");
    await msg("assistant", "Tin của lượt sau", "2026-10-24T03:00:00.000Z");
    await database.getDb().run(
      "INSERT INTO agent_steps (tenant_id, account_id, turn_id, step_number, attempt, text, reasoning, tool_calls, tool_results, tool_errors, finish_reason, warnings, input_tokens, output_tokens, created_at) VALUES (0, '100001', ?, 1, 1, 'Dạ…', '', ?, ?, '[]', 'stop', '[]', 10, 5, '2026-10-24T02:51:10.000Z')",
      [id, JSON.stringify([{ name: "journal_get", input: "{}" }]), JSON.stringify([{ name: "journal_get", output: "TL-7252 · Hợp đồng" }])],
    );
    const row = await database.getDb().get<import("./adherence-load.js").TurnRow>("SELECT id, tenant_id, account_id, thread_id, created_at, meta FROM agent_turns WHERE id = ?", [id]);
    const e = await load.loadTurnEvidence(row!);
    assert.deepEqual([e.prevOpenAsk, e.tools, e.toolCodes, e.reply, e.userChars], [true, ["read_document", "journal_get"], ["TL-7252"], "Dạ, TL-7252 nói về mô hình…", 47]);
    const s = await load.scoreTurnRow(row!);
    assert.equal(s.checks["TCA-7"], "fail");
    const range = await load.scoreTurnsInRange({ tenantId: 0 }, "2026-10-24T00:00:00.000Z", "2026-10-25T00:00:00.000Z");
    assert.deepEqual([range.summary.turns, range.summary.scored, range.summary.by_check["TCA-7"]], [1, 1, { pass: 0, fail: 1 }]);
  });
});
