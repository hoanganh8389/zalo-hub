/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-27 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B13/B14/B15 — POST /wp/brain/case-feedback (validation, turn link, dedupe, no text
// stored), GET /wp/brain/case-scoreboard (fixture shape), GET /api/ops/case-scoreboard, and the Zalo quick ask (flag, once a day, "1/2/3" by code).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { bootWpTest, createTenantAccount, hdr, json, type WpTestContext } from "../wp-test-harness.js";
import type { WpEnv } from "../middleware.js";

type Fixture = { request: { body: Record<string, any> }; response: Record<string, unknown>; errors: Record<string, { status: number; body: { error: string } }>; scoreboard_response: Record<string, any> };
const fixture = JSON.parse(readFileSync(new URL("../../../contracts/fixtures/s145/case-feedback.v1.json", import.meta.url), "utf8")) as Fixture;

let ctx: WpTestContext;
let app: Hono<WpEnv>;
let A: string;
let linkedTurn: number;

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
  A = await createTenantAccount(app, 145, "A", "1711111111111");
  await createTenantAccount(app, 146, "Other", "acc-other-146");
  const usage = await import("../../conversation/usage-store.js");
  const traces = await import("../../agent/agent-trace-store.js");
  // an older turn that used journal_find, then a newer one that did not: the link must pick the evidence turn
  linkedTurn = await usage.openAgentTurn(A, "t-guide");
  await traces.saveTurnTrace(linkedTurn, [{ stepNumber: 1, attempt: 1, text: "", reasoning: "", toolCalls: [{ name: "journal_find", input: "{}" }], toolResults: [], toolErrors: [], finishReason: "stop", warnings: [], inputTokens: 1, outputTokens: 1 } as never]);
  const plain = await usage.openAgentTurn(A, "t-guide");
  await traces.saveTurnTrace(plain, [{ stepNumber: 1, attempt: 1, text: "chào", reasoning: "", toolCalls: [], toolResults: [], toolErrors: [], finishReason: "stop", warnings: [], inputTokens: 1, outputTokens: 1 } as never]);
});

after(async () => {
  await ctx.close();
});

const post = (body: unknown, keyId = 145) => app.request("/wp/brain/case-feedback", { method: "POST", headers: hdr(keyId), body: JSON.stringify(body) });
const get = (path: string, keyId = 145) => app.request(path, { headers: hdr(keyId) });

describe("POST /wp/brain/case-feedback (S145-B13)", () => {
  it("fixture request ⇒ {ok, id, turn_ref, supersedes:null}; turn_ref = lượt có evidence tool", async () => {
    const res = await post(fixture.request.body);
    assert.equal(res.status, 200);
    const b = await json<Record<string, unknown>>(res);
    assert.deepEqual(Object.keys(b).sort(), Object.keys(fixture.response).sort());
    assert.equal(b.ok, true);
    assert.equal(typeof b.id, "number");
    assert.equal(b.turn_ref, `agent_turns:${linkedTurn}`);
    assert.equal(b.supersedes, null);
  });

  it("trả lời lại cùng (principal, case, round) ⇒ phiếu mới ghi supersedes = id cũ; đợt khác ⇒ không", async () => {
    const first = await json<{ id: number }>(await post({ ...fixture.request.body, principal: "p:aaaa01" }));
    const again = await json<{ id: number; supersedes: number }>(await post({ ...fixture.request.body, principal: "p:aaaa01", verdict: "up" }));
    assert.equal(again.supersedes, first.id);
    const other = await json<{ supersedes: number | null }>(await post({ ...fixture.request.body, principal: "p:aaaa01", survey: { ...fixture.request.body.survey, round: "pilot-0145-w2" } }));
    assert.equal(other.supersedes, null);
  });

  it("lỗi theo fixture: case lạ ⇒ 400 case_unknown; verdict lạ ⇒ 400 verdict_invalid; lý do ngoài danh sách ⇒ 400", async () => {
    for (const [body, key] of [[{ ...fixture.request.body, case: "B145-99" }, "bad_case"], [{ ...fixture.request.body, case: "X-1" }, "bad_case"], [{ ...fixture.request.body, verdict: "great" }, "bad_verdict"]] as const) {
      const res = await post(body);
      assert.equal(res.status, fixture.errors[key]!.status);
      const b = await json<{ ok: boolean; error: string }>(res);
      assert.equal(b.ok, false);
      assert.equal(b.error, fixture.errors[key]!.body.error);
    }
    assert.equal((await json<{ error: string }>(await post({ ...fixture.request.body, reasons: ["toi_thich"] }))).error, "reasons_invalid");
    assert.equal((await post({ ...fixture.request.body, principal: "Nguyễn Văn A" })).status, 400, "principal phải là mã ngắn, không tên người");
  });

  it("không lưu chữ tự do: note / text / marks khác C1 C2 C5 bị bỏ; account_id của tenant khác ⇒ 404", async () => {
    const res = await post({ ...fixture.request.body, principal: "p:bbbb02", note: "SĐT 0912345678 chị Lan", text: "bí mật", marks: { C1: 4, C3: 5, C8: 1, C5: 2 } });
    const { id } = await json<{ id: number }>(res);
    const { getDb } = await import("../../db/index.js");
    const row = await getDb().get<{ detail: string; action: string; actor: string }>("SELECT detail, action, actor FROM audit_log WHERE id = ?", [id]);
    assert.equal(row?.action, "case.feedback");
    assert.equal(row?.actor, "p:bbbb02");
    assert.doesNotMatch(row!.detail, /0912345678|bí mật|chị Lan|"note"|"text"/);
    const d = JSON.parse(row!.detail) as { marks: Record<string, number>; contract: string; has_note: boolean };
    assert.deepEqual(d.marks, { C1: 4, C5: 2 });
    assert.equal(d.contract, "case-feedback@1");
    assert.equal(d.has_note, true);
    assert.equal((await post({ ...fixture.request.body, account_id: "acc-other-146" })).status, 404);
  });

  it("không có số đã thử ⇒ turn_ref null (unlinked), vẫn ghi", async () => {
    const { account_id: _a, ...noAcc } = fixture.request.body;
    const b = await json<{ ok: boolean; turn_ref: string | null }>(await post({ ...noAcc, principal: "p:cccc03", survey: { round: "pilot-0145-w1", respondent_role: "staff" } }));
    assert.equal(b.ok, true);
    assert.equal(b.turn_ref, null);
  });
});

describe("GET case-scoreboard (S145-B15)", () => {
  it("/wp/brain/case-scoreboard?days=30&round=… ⇒ khoá theo fixture + mine của principal", async () => {
    const res = await get(`/wp/brain/case-scoreboard?days=30&round=pilot-0145-w1&principal=${encodeURIComponent("p:9c1e2a")}`);
    assert.equal(res.status, 200);
    const b = await json<Record<string, any>>(res);
    for (const k of Object.keys(fixture.scoreboard_response)) assert.ok(k in b, `thiếu ${k}`);
    assert.equal(b.days, 30);
    assert.equal(b.round, "pilot-0145-w1");
    const c = b.cases.find((x: { case: string }) => x.case === "B145-15");
    for (const k of Object.keys(fixture.scoreboard_response.cases[0])) assert.ok(k in c, `case thiếu ${k}`);
    assert.equal(b.mine["B145-15"], "fix");
    assert.ok(c.by_role.staff.votes >= 1);
  });

  it("tenant khác không thấy phiếu; tham số xấu ⇒ 400", async () => {
    const b = await json<{ cases: unknown[] }>(await get("/wp/brain/case-scoreboard?days=30", 146));
    assert.equal(b.cases.length, 0);
    assert.equal((await get("/wp/brain/case-scoreboard?round=DROP%20TABLE")).status, 400);
  });

  it("/api/ops/case-scoreboard (dashboard) có items chỉ mã, principal rút gọn", async () => {
    const { opsRoutes } = await import("../../server/routes/ops-routes.js");
    const res = await opsRoutes.request("/case-scoreboard?tenant=145&days=30");
    assert.equal(res.status, 200);
    const b = await json<{ cases: unknown[]; items: Record<string, unknown>[]; rounds: string[] }>(res);
    assert.ok(b.cases.length >= 1);
    assert.ok(b.items.length >= 1);
    assert.ok(b.rounds.includes("pilot-0145-w1"));
    assert.ok(b.items.every((i) => typeof i.principal === "string" && String(i.principal).length <= 10 && !("text" in i)));
    assert.equal((await opsRoutes.request("/case-scoreboard?tenant=abc")).status, 400);
  });
});

describe("Zalo quick ask (S145-B14)", () => {
  it("cờ tắt ⇒ không hỏi; bật ⇒ một dòng 1/2/3 + link, một lần / ngày; '2' ⇒ phiếu fix không gọi model; tin khác ⇒ bỏ hỏi", async () => {
    const ask = await import("../../ops/case-feedback-ask.js");
    const settings = await import("../../config/settings-cache.js");
    ask.resetCaseAskForTest();
    const who = { accountId: A, tenantId: 145, threadId: "t-ask", senderId: "owner-uid", principal: "z:dddd0004", role: "owner" };
    assert.equal(await ask.maybeAskCaseFeedback(who, "B145-25"), null, "mặc định tắt");
    await settings.writeAccountSetting(A, 145, "tuning_CASE_FEEDBACK_ASK", "true");
    const line = await ask.maybeAskCaseFeedback(who, "B145-25");
    assert.ok(line, "bật cho số này ⇒ có dòng hỏi");
    assert.match(line!, /1 · Đủ và đúng \/ 2 · Thiếu \/ 3 · Có cái sai/);
    assert.equal(await ask.maybeAskCaseFeedback(who, "B145-25"), null, "một lần / ngày");
    const ans = await ask.answerCaseFeedbackAsk(who, "2");
    assert.ok(ans && ans.id > 0);
    assert.equal(await ask.answerCaseFeedbackAsk(who, "1"), null, "đã trả lời ⇒ hết chờ");
  });

  it("caseAnswerOf / caseAskText thuần", async () => {
    const ask = await import("../../ops/case-feedback-ask.js");
    assert.deepEqual(ask.caseAnswerOf("ok"), { verdict: "up", reasons: [] });
    assert.deepEqual(ask.caseAnswerOf(" 3 "), { verdict: "down", reasons: ["sai_ket_qua"] });
    assert.equal(ask.caseAnswerOf("huỷ lịch khác giúp anh"), null);
    assert.match(ask.caseAskText("https://x.vn/gateway/#/guide"), /x\.vn\/gateway\/#\/guide/);
  });
});
