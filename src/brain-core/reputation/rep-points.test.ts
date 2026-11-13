/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL2 — bảng điểm rep.point (doc 35 C-BM3): mỗi luật một ca, các trần (tool_ok 10 / ngày, praise 30 / ngày),
// idempotent theo khoá rep:<tenant>:<kind>:<ref>, và các trường brain-standing@2 (reputation_365, form_30, missions_done, next_missions).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  addDays, CASE_GROUPS, DEFAULT_READY_CASES, duePoints, P1_CASE_IDS, PRAISE_DAY_CAP, REP_POINTS, repDetail, repKey, reputationFields, TOOL_OK_DAY_CAP,
  type CaseVote, type ExistingPoint, type GuruFeedbackFact, type RepInputs, type RepPoint,
} from "./rep-points.js";

const T = 42;
const TODAY = "2026-10-28";
const base = (o: Partial<RepInputs> = {}): RepInputs => ({ tenantId: T, today: TODAY, zaloConnected: false, guruBound: false, repliesTotal: 0, days: [], caseVotes: [], guruFeedback: [], existing: [], ...o });
const vote = (id: number, c: string, verdict: string, o: Partial<CaseVote> = {}): CaseVote => ({ id, case: c, verdict, turn_ref: "agent_turns:1", run_kind: "user", reasons: [], day: TODAY, ...o });
const asExisting = (ps: readonly RepPoint[]): ExistingPoint[] => ps.map((p) => ({ k: p.k, kind: p.kind, ref: p.ref, points: p.points, day: p.day }));
const sum = (ps: readonly { points: number }[]) => ps.reduce((s, p) => s + p.points, 0);
const kinds = (ps: readonly RepPoint[]) => ps.map((p) => `${p.kind}:${p.ref}:${p.points}`);

describe("bảng điểm C-BM3", () => {
  it("hằng số đúng hợp đồng", () => {
    assert.deepEqual(REP_POINTS, { connect_zalo: 20, guru_bound: 20, first_10_replies: 20, case_up: 20, case_fix: 10, case_group: 50, workday: 2, streak7: 10, tool_ok: 1, praise: 1, complaint: -3, case_down_wrong: -5 });
    assert.equal(repKey(7, "praise", "991"), "rep:7:praise:991");
    assert.deepEqual(Object.keys(repDetail({ k: "rep:7:case_up:B145-15", kind: "case_up", ref: "B145-15", points: 20, day: TODAY, case: "B145-15" })), ["v", "k", "kind", "ref", "points", "case", "day"]);
  });
  it("nhóm A–D + G đúng doc 50 §3; P1 (27, 30–32, 37) không phải ca sẵn sàng mặc định", () => {
    assert.equal(CASE_GROUPS.A.length, 8);
    assert.deepEqual([CASE_GROUPS.B[0], CASE_GROUPS.C[0], CASE_GROUPS.D.at(-1)], ["B145-09", "B145-15", "B145-29"]);
    for (const c of P1_CASE_IDS) assert.ok(!DEFAULT_READY_CASES.includes(c), c);
    assert.equal(DEFAULT_READY_CASES.length, 32); // 28 (A–D) + 4 golden G (33–36), [2026-10-28 11:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145
  });
});

describe("duePoints — nhiệm vụ một lần", () => {
  it("connect_zalo, guru_bound, first_10_replies (+20 mỗi cái, ref once, chỉ khi đủ điều kiện)", () => {
    assert.deepEqual(duePoints(base()), []);
    assert.deepEqual(kinds(duePoints(base({ zaloConnected: true, guruBound: true, repliesTotal: 10 }))), ["connect_zalo:once:20", "guru_bound:once:20", "first_10_replies:once:20"]);
    assert.deepEqual(kinds(duePoints(base({ repliesTotal: 9 }))), []);
  });
  it("idempotent: đã có khoá ⇒ không ghi lại", () => {
    const first = duePoints(base({ zaloConnected: true, guruBound: true, repliesTotal: 50 }));
    assert.deepEqual(duePoints(base({ zaloConnected: true, guruBound: true, repliesTotal: 50, existing: asExisting(first) })), []);
    assert.equal(first[0]!.k, `rep:${T}:connect_zalo:once`);
  });
});

describe("duePoints — thẻ hướng dẫn 145", () => {
  it("phiếu up đầu tiên +20 (case_up), fix +10 (case_fix); chỉ phiếu đầu tiên mỗi ca", () => {
    const due = duePoints(base({ caseVotes: [vote(1, "B145-15", "up"), vote(2, "B145-15", "up"), vote(3, "B145-16", "fix"), vote(4, "B145-16", "fix")] }));
    assert.deepEqual(kinds(due), ["case_up:B145-15:20", "case_fix:B145-16:10"]);
    assert.equal(due[0]!.case, "B145-15");
  });
  it("fix rồi sau đó up ⇒ case_up bù +10 (một ca không quá 20)", () => {
    const due = duePoints(base({ caseVotes: [vote(1, "B145-16", "fix"), vote(2, "B145-16", "up")] }));
    assert.deepEqual(kinds(due), ["case_fix:B145-16:10", "case_up:B145-16:10"]);
    // fix đã ghi ở giờ trước, up tới bây giờ
    const later = duePoints(base({ caseVotes: [vote(1, "B145-16", "fix"), vote(2, "B145-16", "up")], existing: [{ k: repKey(T, "case_fix", "B145-16"), kind: "case_fix", ref: "B145-16", points: 10, day: TODAY }] }));
    assert.deepEqual(kinds(later), ["case_up:B145-16:10"]);
  });
  it("không có turn_ref / run_kind qa / ca ngoài danh mục / verdict down ⇒ không cộng", () => {
    const due = duePoints(base({ caseVotes: [vote(1, "B145-15", "up", { turn_ref: null }), vote(2, "B145-17", "up", { run_kind: "qa" }), vote(3, "B145-99", "up"), vote(4, "B145-18", "down")] }));
    assert.deepEqual(due, []);
  });
  it("case_group +50 khi MỌI ca sẵn sàng của nhóm có case_up; thiếu một ca ⇒ chưa", () => {
    const votesB = CASE_GROUPS.B.map((c, k) => vote(k + 1, c, "up"));
    const due = duePoints(base({ caseVotes: votesB }));
    assert.ok(kinds(due).includes("case_group:B:50"));
    const missing = duePoints(base({ caseVotes: votesB.slice(1) }));
    assert.ok(!kinds(missing).some((x) => x.startsWith("case_group")));
    // nhóm D: ca 27 là P1 ⇒ không cần
    const votesD = CASE_GROUPS.D.filter((c) => c !== "B145-27").map((c, k) => vote(k + 1, c, "up"));
    assert.ok(kinds(duePoints(base({ caseVotes: votesD }))).includes("case_group:D:50"));
    // readyCases truyền vào thu hẹp điều kiện
    assert.ok(kinds(duePoints(base({ caseVotes: [vote(1, "B145-01", "up")], readyCases: ["B145-01"] }))).includes("case_group:A:50"));
  });
  it("case_down_wrong −5: phiếu down lý do sai_ket_qua của người dùng thật (ref = id dòng audit)", () => {
    const due = duePoints(base({ caseVotes: [vote(9, "B145-15", "down", { reasons: ["sai_ket_qua"] }), vote(10, "B145-15", "down", { reasons: ["cham"] }), vote(11, "B145-15", "down", { reasons: ["sai_ket_qua"], run_kind: "qa" })] }));
    assert.deepEqual(kinds(due), ["case_down_wrong:9:-5"]);
  });
});

describe("duePoints — KPI theo ngày", () => {
  it("workday +2 khi ≥ 5 khách; 4 khách ⇒ không", () => {
    const due = duePoints(base({ days: [{ day: "2026-10-27", customers: 5, tool_ok: 0 }, { day: "2026-10-26", customers: 4, tool_ok: 0 }] }));
    assert.deepEqual(kinds(due), ["workday:2026-10-27:2"]);
  });
  it("streak7 +10 ở ngày 7 và 14 của chuỗi workday liền nhau; đứt chuỗi thì đếm lại", () => {
    const days = Array.from({ length: 14 }, (_, k) => ({ day: addDays(TODAY, -13 + k), customers: 6, tool_ok: 0 }));
    const due = duePoints(base({ days }));
    assert.deepEqual(due.filter((p) => p.kind === "streak7").map((p) => p.ref), [addDays(TODAY, -7), TODAY]);
    const broken = days.filter((d) => d.day !== addDays(TODAY, -10));
    assert.deepEqual(duePoints(base({ days: broken })).filter((p) => p.kind === "streak7").map((p) => p.ref), [addDays(TODAY, -3)]);
  });
  it("tool_ok +1 / 20 lần, trần 10 / ngày, chỉ ngày đã qua", () => {
    const due = duePoints(base({ days: [{ day: "2026-10-26", customers: 0, tool_ok: 59 }, { day: "2026-10-27", customers: 0, tool_ok: 5000 }, { day: TODAY, customers: 0, tool_ok: 400 }, { day: "2026-10-25", customers: 0, tool_ok: 19 }] }));
    assert.deepEqual(kinds(due), ["tool_ok:2026-10-26:2", `tool_ok:2026-10-27:${TOOL_OK_DAY_CAP}`]);
  });
});

describe("duePoints — khen / chê", () => {
  const fb = (id: number, kind: GuruFeedbackFact["kind"], day = TODAY): GuruFeedbackFact => ({ id, kind, guru_id: 12, day });
  it("praise +1 (ref = id dòng audit, có guru_id); complaint và redo −3", () => {
    const due = duePoints(base({ guruFeedback: [fb(5, "praise"), fb(6, "complaint"), fb(7, "redo")] }));
    assert.deepEqual(kinds(due), ["praise:5:1", "complaint:6:-3", "complaint:7:-3"]);
    assert.equal(due[0]!.guru_id, 12);
  });
  it("trần praise 30 / ngày / tenant (tính cả dòng đã ghi), chê không trần", () => {
    const many = Array.from({ length: 40 }, (_, k) => fb(100 + k, "praise"));
    const due = duePoints(base({ guruFeedback: [...many, fb(500, "praise", "2026-10-27"), ...Array.from({ length: 35 }, (_, k) => fb(600 + k, "complaint"))] }));
    assert.equal(due.filter((p) => p.kind === "praise" && p.day === TODAY).length, PRAISE_DAY_CAP);
    assert.equal(due.filter((p) => p.kind === "praise" && p.day === "2026-10-27").length, 1);
    assert.equal(due.filter((p) => p.kind === "complaint").length, 35);
    const already = Array.from({ length: 29 }, (_, k): ExistingPoint => ({ k: repKey(T, "praise", String(k + 1)), kind: "praise", ref: String(k + 1), points: 1, day: TODAY }));
    assert.equal(duePoints(base({ guruFeedback: many, existing: already })).length, 1);
  });
  it("chạy lại với các dòng vừa ghi ⇒ [] (idempotent toàn phần)", () => {
    const i = base({ zaloConnected: true, guruBound: true, repliesTotal: 12, days: [{ day: "2026-10-27", customers: 9, tool_ok: 45 }], caseVotes: [vote(1, "B145-15", "up")], guruFeedback: [fb(3, "praise"), fb(4, "redo")] });
    const first = duePoints(i);
    assert.ok(first.length >= 7);
    assert.deepEqual(duePoints({ ...i, existing: asExisting(first) }), []);
  });
});

describe("reputationFields (brain-standing@2)", () => {
  const p = (kind: string, ref: string, points: number, day: string): ExistingPoint => ({ k: repKey(T, kind, ref), kind, ref, points, day });
  it("uy tín 365 ngày, phong độ 30 ngày, khen / chê 30 ngày", () => {
    const pts = [p("connect_zalo", "once", 20, "2026-01-01"), p("case_up", "B145-15", 20, TODAY), p("praise", "9", 1, addDays(TODAY, -29)), p("complaint", "10", -3, addDays(TODAY, -30)), p("workday", "2025-10-01", 2, "2025-10-01")];
    const fb: GuruFeedbackFact[] = [{ id: 1, kind: "praise", guru_id: 1, day: TODAY }, { id: 2, kind: "redo", guru_id: 1, day: TODAY }, { id: 3, kind: "complaint", guru_id: 1, day: addDays(TODAY, -40) }];
    const r = reputationFields(pts, fb, TODAY);
    assert.equal(r.reputation_365, 20 + 20 + 1 - 3);
    assert.equal(r.form_30, 20 + 1);
    assert.equal(r.praise_30d, 1);
    assert.equal(r.complaints_30d, 1);
  });
  it("missions_done: khởi động + case:<id> + group:<X>; next_missions ≤ 3, ưu tiên ca của nhóm đã làm nhiều nhất", () => {
    const pts = [p("connect_zalo", "once", 20, TODAY), p("guru_bound", "once", 20, TODAY), ...["B145-15", "B145-16"].map((c) => p("case_up", c, 20, TODAY)), ...CASE_GROUPS.B.map((c) => p("case_up", c, 20, TODAY)), p("case_group", "B", 50, TODAY), p("case_fix", "B145-01", 10, TODAY)];
    const r = reputationFields(pts, [], TODAY);
    assert.deepEqual(r.missions_done.slice(0, 2), ["connect_zalo", "guru_bound"]);
    assert.ok(r.missions_done.includes("case:B145-15") && r.missions_done.includes("group:B"));
    assert.ok(!r.missions_done.includes("case:B145-01"), "case_fix chưa là xong");
    assert.deepEqual(r.next_missions, ["case:B145-17", "case:B145-18", "group:C"]);
    assert.ok(r.missions_done.length <= 60);
  });
  it("sổ rỗng ⇒ 0 và gợi ý ca đầu tiên của nhóm A", () => {
    const r = reputationFields([], [], TODAY);
    assert.deepEqual([r.reputation_365, r.form_30, r.praise_30d, r.complaints_30d, r.missions_done.length], [0, 0, 0, 0, 0]);
    assert.deepEqual(r.next_missions, ["case:B145-01", "case:B145-02", "group:A"]);
  });
  it("mọi ca xong ⇒ gợi ý nhiệm vụ khởi động còn thiếu", () => {
    const pts = [...DEFAULT_READY_CASES.map((c) => p("case_up", c, 20, TODAY)), ...Object.keys(CASE_GROUPS).map((g) => p("case_group", g, 50, TODAY))];
    assert.deepEqual(reputationFields(pts, [], TODAY).next_missions, ["connect_zalo", "guru_bound", "first_10_replies"]);
    assert.equal(sum(pts), 32 * 20 + 5 * 50); // 28 ca P0 + 4 ca golden G (33–36); 5 nhóm A–D + G
  });
});
