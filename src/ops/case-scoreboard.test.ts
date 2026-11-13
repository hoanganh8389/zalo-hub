/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-27 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B15 — the 13 self-test cases of tools/PHASE-0.145-scoreboard.mjs (pure port) + the
// scoreboard view against the fixture contracts/fixtures/s145/case-feedback.v1.json (scoreboard_response).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { buildCaseScoreboard, caseScore, feedbackRowOf, userSuccess, verdict, type FeedbackRow } from "./case-scoreboard.js";

describe("case-scoreboard — self-test của PHASE-0.145-scoreboard.mjs (13 ca)", () => {
  it("caseScore / verdict (8 ca)", () => {
    assert.equal(caseScore({ C1: 5, C2: 5, C3: 5, C4: 5, C5: 5, C6: 5, C7: 5, C8: 5 }), 100, "đủ 5 = 100");
    assert.equal(caseScore({ C1: 3, C2: 5, C3: 5, C4: 5, C5: 5, C6: 5, C7: 5, C8: 5 }), 90, "C1=3 ⇒ 90");
    assert.equal(caseScore({}), null, "chưa đo = null");
    assert.equal(caseScore({ C1: 5, C2: 5, C3: 5 }), 100, "chỉ đo C1–C3 chuẩn về 100");
    assert.equal(verdict({ priority: "P0", marks: { C1: 5, C2: 5, C3: 5 }, fatal: true }).status, "FATAL", "fatal thắng điểm");
    assert.equal(verdict({ priority: "P0", marks: { C1: 5, C4: 5 } }).status, "INCOMPLETE", "thiếu C2/C3 ⇒ INCOMPLETE");
    assert.equal(verdict({ priority: "P1", marks: { C1: 4, C2: 4, C3: 4, C4: 4, C5: 4, C6: 4, C7: 4, C8: 4 } }).status, "PASS", "P1 80 = PASS");
    assert.equal(verdict({ priority: "P0", marks: { C1: 4, C2: 4, C3: 4, C4: 4, C5: 4, C6: 4, C7: 4, C8: 4 } }).status, "FAIL", "P0 80 = FAIL");
  });

  it("userSuccess (5 ca)", () => {
    const fb = (principal: string, v: string, at: string, extra: Record<string, unknown> = {}) => ({ principal, verdict: v, at, run_kind: "user", turn_ref: "t", ...extra });
    assert.equal(userSuccess([fb("a", "up", "1"), fb("b", "down", "1")]).rate, 50, "1 up + 1 down = 50%");
    assert.equal(userSuccess([fb("a", "down", "1"), fb("a", "up", "2")]).rate, 100, "phiếu mới nhất mỗi người thắng");
    assert.equal(userSuccess([fb("a", "up", "1"), fb("b", "fix", "1", { turn_ref: null })]).rate, 83.3, "unlinked nặng 0.5, fix = 0.5");
    assert.equal(userSuccess([fb("a", "up", "1", { run_kind: "machine" })]).rate, null, "machine không phải phiếu người dùng");
    assert.equal(userSuccess([fb("a", "down", "1", { reasons: ["sai_ket_qua"] })]).alarm, true, "sai_ket_qua ⇒ báo động");
  });

  it("mark ngoài 0..5 ⇒ ném (như bản .mjs)", () => {
    assert.throws(() => caseScore({ C1: 6 }), /ngoài 0\.\.5/);
  });
});

describe("case-scoreboard — hình dạng theo fixture", () => {
  const fixture = JSON.parse(readFileSync(new URL("../../contracts/fixtures/s145/case-feedback.v1.json", import.meta.url), "utf8")) as { scoreboard_response: Record<string, any> };
  const want = fixture.scoreboard_response;
  let n = 0;
  const row = (principal: string, v: string, role: string, extra: Partial<FeedbackRow> = {}): FeedbackRow => ({
    id: ++n, tenant_id: 111, account_id: "a", case: "B145-15", principal, verdict: v, at: `2026-10-28T09:${String(n).padStart(2, "0")}:00Z`, run_kind: "user", turn_ref: "agent_turns:1", reasons: [], round: "pilot-0145-w1", role, channel: "cg_guide", ...extra,
  });
  // 6 people: owners 2 up · staff up + fix · admin up · tester up ⇒ (5 + 0.5) / 6 = 91.7
  const rows = [row("p:01", "up", "number_owner"), row("p:02", "up", "number_owner"), row("p:03", "up", "staff"), row("p:9c1e2a", "fix", "staff"), row("p:05", "up", "admin"), row("p:06", "up", "tester", { run_kind: "qa" }), row("p:07", "down", "staff", { round: "always" })];

  it("days · round · cases[{case, votes, rate, low_confidence, alarm, by_role}] · mine", () => {
    const b = buildCaseScoreboard(rows, { days: 30, round: "pilot-0145-w1", principal: "p:9c1e2a" });
    assert.equal(b.days, want.days);
    assert.equal(b.round, want.round);
    assert.deepEqual(b.cases, want.cases);
    assert.deepEqual(b.mine, want.mine);
    for (const k of Object.keys(want)) assert.ok(k in b, `thiếu khoá ${k}`);
  });

  it("không lọc đợt ⇒ tính cả phiếu đợt khác; ca không có phiếu không xuất hiện", () => {
    const b = buildCaseScoreboard(rows, { days: 30 });
    assert.equal(b.cases.length, 1);
    assert.equal(b.cases[0]!.votes, 7);
    assert.equal(b.round, null);
    assert.deepEqual(b.mine, {});
  });

  it("feedbackRowOf đọc đúng dòng audit, bỏ dòng hỏng / hợp đồng khác", () => {
    const detail = JSON.stringify({ contract: "case-feedback@1", case: "B145-25", verdict: "up", principal: "z:abcd1234", principal_role: "number_owner", round: "always", turn_ref: null, run_kind: "user", at: "2026-10-28T00:00:00Z", reasons: [] });
    const r = feedbackRowOf({ id: 1, tenant_id: 2, account_id: "x", detail, created_at: "2026-10-28T00:00:01Z" });
    assert.equal(r?.case, "B145-25");
    assert.equal(r?.role, "number_owner");
    assert.equal(feedbackRowOf({ id: 2, tenant_id: 2, account_id: "x", detail: "{bad", created_at: "" }), null);
    assert.equal(feedbackRowOf({ id: 3, tenant_id: 2, account_id: "x", detail: JSON.stringify({ contract: "feedback@1" }), created_at: "" }), null);
  });
});
