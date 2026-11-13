/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-15 09:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B10 — bảng điểm + hiệu quả khớp fixture s112/job-points.v1.json (T112-J6) và các ca việc J1–J3, J5
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { s112Dir } from "../../../contracts/checksum.js";
import { buildActivityDay, buildJobs, assertNoMoneyKeys, type ActivityLedgerRow } from "./activity-day.js";
import { AUTOMATION_POINTS, efficiencyScore, JOB_POINTS_REV, maturityFactor, median, OTHER_TASK_POINTS, ratioR, REPLY_POINTS, TASK_POINTS } from "./job-points.js";

type Fx = {
  rev: string; reply_points: number; reply_cap_per_customer_per_day: number; automation_points: number; other_task_points: number;
  task_points: Record<string, number>;
  efficiency: { min_jobs_30d: number; cases: { name: string; points: number; billed_tokens: number; jobs_done: number; median_r: number | null; expect: number | null }[] };
};
const fx = JSON.parse(fs.readFileSync(path.join(s112Dir(), "job-points.v1.json"), "utf8")) as Fx;

const base = { entry_kind: "activity", platform: "zalo_personal", channel_ref: "zp:a1", thread_id: "t1", turn_id: "1", actor_role: "customer", contact_ref: "c1", tool: null, is_error: 0, thread_kind: "direct", event_kind: "message", activity_class: null, activity_code: "reply_delivered" } as ActivityLedgerRow;
const deliver = (o: Partial<ActivityLedgerRow> = {}): ActivityLedgerRow => ({ ...base, ...o });
const tool = (o: Partial<ActivityLedgerRow> = {}): ActivityLedgerRow => ({ ...base, entry_kind: "tool", activity_code: null, activity_class: "task", tool: "create_image", ...o });

describe("job-points@1: bản sao trong mã = fixture", () => {
  it("bảng điểm, phiên bản và các hằng khớp fixture", () => {
    assert.equal(JOB_POINTS_REV, fx.rev);
    assert.equal(REPLY_POINTS, fx.reply_points);
    assert.equal(AUTOMATION_POINTS, fx.automation_points);
    assert.equal(OTHER_TASK_POINTS, fx.other_task_points);
    assert.deepEqual({ ...TASK_POINTS }, fx.task_points);
  });

  it("T112-J6: các ca hiệu quả của fixture", () => {
    for (const c of fx.efficiency.cases) {
      assert.equal(efficiencyScore({ points: c.points, billedTokens: c.billed_tokens, jobsDone: c.jobs_done, medianR: c.median_r }), c.expect, c.name);
    }
  });

  it("hệ số trưởng thành 0,8 → 1,2; chưa chấm = 1", () => {
    assert.equal(maturityFactor(0), 0.8);
    assert.equal(maturityFactor(10), 1);
    assert.equal(maturityFactor(20), 1.2);
    assert.equal(maturityFactor(13.4), 1.068);
    assert.equal(maturityFactor(null), 1);
  });

  it("r + trung vị", () => {
    assert.equal(ratioR(120, 100_000, 40), 12);
    assert.equal(ratioR(120, 100_000, 19), null);
    assert.equal(median([]), null);
    assert.equal(median([3, 1, 2]), 2);
    assert.equal(median([4, 1, 3, 2]), 2.5);
  });
});

describe("buildJobs: việc, kết quả, điểm (doc 20 §3, §5)", () => {
  it("T112-J1: một lượt vừa trả lời vừa tạo ảnh = MỘT việc, hai kết quả, điểm 1 + 3", () => {
    const jobs = buildJobs([deliver({ turn_id: "7" }), tool({ turn_id: "7", tool: "create_image" })]);
    assert.equal(jobs.length, 1);
    assert.deepEqual(jobs[0], { turnId: "7", status: "done", outcomes: ["reply", "task:ảnh"], points: 4 });
  });

  it("T112-J2: 45 lượt của một khách trong ngày ⇒ điểm reply tối đa 20 (nhưng vẫn là 45 việc xong)", () => {
    const rows = Array.from({ length: 45 }, (_, i) => deliver({ turn_id: String(i + 1) }));
    const jobs = buildJobs(rows);
    assert.equal(jobs.length, 45);
    assert.equal(jobs.reduce((n, j) => n + j.points, 0), 20);
    const d = buildActivityDay({ day: "2026-10-15", rows, priorContacts: new Set(), gauges: { groups_joined: 0, connections_active: 0 }, streakDays: 0, ledgerToSeq: 1, ledgerRowRef: "x", measured: true });
    assert.equal(d.points, 20);
    assert.equal(d.jobs_done, 45);
  });

  it("T112-J3: tool task hỏng / reply_failed ⇒ việc hỏng, 0 điểm; thành công thì không thành hỏng", () => {
    const jobs = buildJobs([tool({ turn_id: "1", is_error: 1 }), deliver({ turn_id: "2", activity_code: "reply_failed" }), tool({ turn_id: "3" }), tool({ turn_id: "3", tool: "create_video", is_error: 1 })]);
    const by = Object.fromEntries(jobs.map((j) => [j.turnId, j]));
    assert.deepEqual([by["1"]!.status, by["1"]!.points], ["failed", 0]);
    assert.deepEqual([by["2"]!.status, by["2"]!.points], ["failed", 0]);
    assert.deepEqual([by["3"]!.status, by["3"]!.points], ["done", 3], "một kết quả thành công đủ để việc xong; kết quả lỗi không trừ điểm");
  });

  it("mỗi (lượt, tool) một lần; việc chủ nhờ làm vẫn được điểm; lượt chủ tự chat không được điểm reply", () => {
    const jobs = buildJobs([tool({ turn_id: "1" }), tool({ turn_id: "1" }), tool({ turn_id: "2", actor_role: "owner", tool: "schedule_task" }), deliver({ turn_id: "3", actor_role: "owner", contact_ref: null })]);
    const by = Object.fromEntries(jobs.map((j) => [j.turnId, j]));
    assert.equal(by["1"]!.points, 3);
    assert.equal(by["2"]!.points, 2);
    assert.equal(by["3"], undefined, "lượt chủ không có kết quả nào ⇒ không phải việc");
  });

  it("nhãn ngoài bảng ⇒ 2 điểm; MCP khai nhãn qua ACTIVITY_TASK_TOOLS_EXTRA ăn điểm của nhãn (đơn hàng 10, lịch hẹn 5)", () => {
    process.env.ACTIVITY_TASK_TOOLS_EXTRA = "woo_create_order=đơn hàng,book_slot=lịch hẹn,lạ_không_nhãn";
    try {
      const jobs = buildJobs([tool({ turn_id: "1", tool: "woo_create_order" }), tool({ turn_id: "2", tool: "book_slot" }), tool({ turn_id: "3", tool: "lạ_không_nhãn" })]);
      assert.deepEqual(jobs.map((j) => j.points), [10, 5, 2]);
    } finally {
      delete process.env.ACTIVITY_TASK_TOOLS_EXTRA;
    }
  });

  it("automation (activity/job_done): 3 điểm, một lần mỗi lượt", () => {
    const jobs = buildJobs([deliver({ turn_id: "9", activity_code: "job_done", actor_role: "system", contact_ref: null }), deliver({ turn_id: "9", activity_code: "job_done", actor_role: "system", contact_ref: null })]);
    assert.deepEqual(jobs, [{ turnId: "9", status: "done", outcomes: ["automation"], points: 3 }]);
  });
});

describe("activity-day@1.1: điểm, việc theo loại, không token/tiền", () => {
  it("T112-J5: gói mang points / jobs_* / efficiency_score / points_rev và vẫn qua lưới khoá cấm", () => {
    const rows = [deliver({ turn_id: "1" }), deliver({ turn_id: "2", contact_ref: "c2" }), tool({ turn_id: "2", contact_ref: "c2", tool: "schedule_task" }), tool({ turn_id: "3", is_error: 1 })];
    const d = buildActivityDay({ day: "2026-10-15", rows, priorContacts: new Set(), gauges: { groups_joined: 0, connections_active: 0 }, streakDays: 0, ledgerToSeq: 1, ledgerRowRef: "x", measured: true, efficiencyScore: 13.4 });
    assert.equal(d.contract, "activity-day@1.1");
    assert.equal(d.points, 1 + 1 + 2);
    assert.equal(d.jobs_done, 2);
    assert.equal(d.jobs_failed, 1);
    assert.deepEqual(d.jobs_by_kind, { "nhắc việc": 1, "trả lời": 2 });
    assert.equal(d.efficiency_score, 13.4);
    assert.equal(d.points_rev, JOB_POINTS_REV);
    assert.doesNotThrow(() => assertNoMoneyKeys(d));
    assert.equal(buildActivityDay({ day: "2026-10-15", rows: [], priorContacts: new Set(), gauges: { groups_joined: 0, connections_active: 0 }, streakDays: 0, ledgerToSeq: 1, ledgerRowRef: "x", measured: true }).efficiency_score, null);
  });
});
