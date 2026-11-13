// [2026-10-22 11:47 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 TwinZalo S128-U15 / U17 — test: track-view@1 and bot-accounts@1 are owner copies (counts only).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { JobFact } from "./ops-day.js";
import { botAccountsOf, botStatusOf, trackViewOf, weekWindow, BOT_ACCOUNTS_CONTRACT, TRACK_VIEW_CONTRACT } from "./ops-track.js";

const trace = (pass: boolean) => ({ role: "work", level: 3, gate: { result: pass ? "pass" : "fail", codes: pass ? [] : ["schema"] }, review: null, wave: null }) as never;
const job = (id: string, o: Partial<JobFact> = {}): JobFact => ({
  job_id: id,
  tenant_id: 7,
  account_id: "acc-a",
  created_at: "2026-10-20T03:00:00.000Z",
  finished_at: "2026-10-20T03:05:00.000Z",
  status: "completed_verified",
  goal: "Báo cáo tuần gửi 0912345678",
  source: "intent",
  steps: [{ step_id: "s1", status: "completed_verified", depends: false, traces: [trace(true)], asked: false, timeoutDefault: false }],
  waited_ms: 0,
  tokens: { in: 1000, out: 200, calls: 3 },
  feedback: [],
  ...o,
});

describe("S128-U15 track-view@1", () => {
  const jobs = [
    job("job_aaaaaaaaaa01"),
    job("job_aaaaaaaaaa02", { created_at: "2026-10-21T03:00:00.000Z", feedback: [{ verdict: "down", lesson: "Thiếu bảng tóm tắt, gọi 0912345678 hỏi lại" }] }),
    job("job_aaaaaaaaaa03", { status: "completed_partial", steps: [{ step_id: "s1", status: "completed_verified", depends: false, traces: [trace(false)], asked: true, timeoutDefault: false }] }),
    job("job_aaaaaaaaaa04", { status: "running", finished_at: null, created_at: "2026-10-22T03:00:00.000Z", feedback: [{ verdict: "up", lesson: null }] }),
  ];
  it("week ring, gate rates, feedback ⇒ lessons; newest feedback first; phones masked", () => {
    const v = trackViewOf(jobs, { from: "2026-10-16", to: "2026-10-22" });
    assert.equal(v.contract, TRACK_VIEW_CONTRACT);
    assert.deepEqual(v.week, { total: 4, verified: 2, partial: 1, failed: 0, cancelled: 0, running: 1, pct: 50 });
    assert.equal(v.gates.first_pass_rate, 0.75);
    assert.equal(v.gates.owner_asked_rate, 0.25);
    assert.deepEqual([v.gates.layers, v.gates.workers], [5, 8]);
    assert.deepEqual(v.feedback, { up: 1, down: 1, lessons: 1, recent: [{ job_id: "job_aaaaaaaaaa04", verdict: "up", lesson: null }, { job_id: "job_aaaaaaaaaa02", verdict: "down", lesson: "Thiếu bảng tóm tắt, gọi *** hỏi lại" }] });
  });
  it("no jobs ⇒ pct null, rates null (the screen says 'chưa đo'); never a token / goal / level key", () => {
    const v = trackViewOf([], { from: "2026-10-16", to: "2026-10-22" });
    assert.equal(v.week.pct, null);
    assert.equal(v.gates.first_pass_rate, null);
    const s = JSON.stringify(trackViewOf(jobs, { from: "a", to: "b" }));
    for (const k of ["token", "goal", "level", "cost", "0912345678"]) assert.ok(!s.includes(`"${k}`) && !s.includes(k === "0912345678" ? k : `"${k}"`), k);
  });
  it("weekWindow = 7 bot days ending today", () => {
    const w = weekWindow("Asia/Ho_Chi_Minh", new Date("2026-10-22T15:00:00.000Z"));
    assert.deepEqual([w.from, w.to], ["2026-10-16", "2026-10-22"]);
    assert.ok(w.todayUtc < w.toUtc && w.fromUtc < w.todayUtc);
  });
});

describe("S128-U17 bot-accounts@1", () => {
  const acc = (id: string, o: Record<string, unknown> = {}) => ({ id, label: "Minh (kinh doanh)", enabled: true, status: "connected", ownerAgent: { staff: [{ modes: ["notebook"] }, { modes: [] }] }, ...o }) as never;
  it("status: disabled › waiting QR › running › offline", () => {
    assert.equal(botStatusOf({ enabled: false, status: "connected" }, true), "disabled");
    assert.equal(botStatusOf({ enabled: true, status: "pending_qr" }, false), "qr_pending");
    assert.equal(botStatusOf({ enabled: true, status: "connected" }, true), "online");
    assert.equal(botStatusOf({ enabled: true, status: "connected" }, false), "offline");
    assert.equal(botStatusOf({ enabled: true, status: "expired" }, true), "offline");
  });
  it("per number: today's jobs, staff, 7-day jobs + rates; counts; label phone masked; no uid", () => {
    const jobs = [job("job_bbbbbbbbbb01", { created_at: "2026-10-22T02:00:00.000Z" }), job("job_bbbbbbbbbb02"), job("job_bbbbbbbbbb03", { account_id: "acc-b" })];
    const v = botAccountsOf(
      [
        { account: acc("acc-a"), running: true, since: "2026-10-22T01:00:00.000Z", questStaff: true },
        { account: acc("acc-b", { label: "0919827885", status: "pending_qr" }), running: false, since: null, questStaff: false },
        { account: acc("acc-c", { enabled: false }), running: false, since: null, questStaff: false },
      ],
      jobs,
      { from: "2026-10-16", to: "2026-10-22", todayUtc: "2026-10-21T17:00:00.000Z" },
    );
    assert.equal(v.contract, BOT_ACCOUNTS_CONTRACT);
    assert.deepEqual(v.counts, { total: 3, online: 1, qr_pending: 1 });
    assert.deepEqual(v.accounts[0], { account_id: "acc-a", label: "Minh (kinh doanh)", status: "online", state_since: "2026-10-22T01:00:00.000Z", jobs_today: 1, staff: 2, quest_staff: true, week: { jobs: 2, first_pass_rate: 1, owner_asked_rate: 0 } });
    assert.equal(v.accounts[1]!.label, "***");
    assert.equal(v.accounts[2]!.status, "disabled");
    assert.ok(!/zaloUid|zalo_uid|token/.test(JSON.stringify(v)));
  });
});
