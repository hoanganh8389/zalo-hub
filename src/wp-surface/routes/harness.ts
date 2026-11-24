/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// @axis twin-agent-axis@1 surface harness-test
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B8/B10 — `/wp/harness/{tools,test,runs,runs/:id,runs/:id/stop}` cho tab "Thử kịch bản tự do"
// (doc 80 §4) qua Hub relay S101. Cell là nơi DUY NHẤT quyết thang bậc, trần và cầu dao; site chỉ hiển thị và chấm.
//
// Thang ba bậc (doc 20 §2) khi KHÔNG chạy model: bậc 1/2 = kịch bản đã khai khớp (`bizcityScenarioDryRun`, cùng luật nhận diện của lượt thật);
// không khớp ⇒ bậc 3 (harness). Bậc 1 "tool builtin đủ" chỉ model mới quyết ⇒ ở route này câu không khớp kịch bản luôn là bậc 3; lượt chat thật
// (S101-B4) mới có quyết định của model. Khách ⇒ `deny`; nhân sự giai đoạn 1 ⇒ `deny` (mode_denied). Chưa có runner ⇒ việc bậc 3 ghi `skipped/harness_off`.
import { getTuning } from "../../config/runtime-tuning-settings.js"; // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B7 — trần harness đọc qua tuning (dashboard cell)
import { Hono } from "hono";
import { z } from "zod";
import { getAgentForAccount } from "../../config/agent-store.js";
import type { AccountConfig } from "../../config/account-store.js";
import { listAvailableTools } from "../../agent/tools/tool-registry.js";
import { peekSiteTools } from "../../brain-core/mcp/site-tools.js";
import {
  countHarnessJobsToday,
  countHarnessJobsTodayTenant,
  createHarnessJob,
  getHarnessJob,
  harnessJobView,
  harnessPausedUntil,
  listHarnessEvents,
  listHarnessJobs,
  pruneHarnessJobs,
  requestHarnessStop,
  type HarnessLadder,
} from "../../harness/harness-job-store.js";
import { dispatchHarnessJob, harnessQueueDepth, harnessStatus } from "../../harness/harness-runner.js";
import { harnessCostTodayUsd, harnessCostTodayUsdTenant, harnessGate, resolveHarnessTenantLimits } from "../../harness/harness-breaker.js";
import { getSnapshot } from "../../brain-core/entitlement/store.js";
import { checkHarnessGoal } from "../../harness/harness-policy.js";
import { bizcityScenarioDryRun } from "./scenario-dry-run.js";
import { fail } from "../errors.js";
import { accountOfTenant, logWp, notFoundAccount, type WpEnv } from "../middleware.js";

const testBody = z.object({
  account_id: z.union([z.string().min(1).max(64), z.number().int().min(1).transform(String)]),
  mode: z.enum(["dry", "live"]).default("dry"),
  deliver: z.enum(["none", "zalo"]).default("none"),
  case: z.object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
    prompt: z.string().min(1).max(2000),
    role: z.enum(["owner", "staff", "customer"]).default("owner"),
    kind: z.string().max(32).default(""),
    fixtures: z.record(z.string(), z.unknown()).optional(),
  }),
});

/** Bậc 1/2 theo luật nhận diện kịch bản (không model). Trả null khi không khớp gì ⇒ bậc 3. */
export async function harnessLadderByScenario(tenantId: number, accountId: string, prompt: string, role: "owner" | "staff" | "customer"): Promise<{ ladder: "1" | "2"; slug: string; would: string } | null> {
  const d = await bizcityScenarioDryRun(tenantId, accountId, prompt, role);
  const top = d.matches[0];
  if (!top) return null;
  switch (d.would) {
    case "run":
    case "confirm_then_run":
      return { ladder: "1", slug: top.slug, would: d.would };
    case "ask_inputs":
    case "ask_channel":
    case "confirm_channel":
      return { ladder: "2", slug: top.slug, would: d.would };
    default:
      return null;
  }
}

async function quotaOf(tenantId: number, accountId: string) {
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B5 — đồng thời đọc từ hàng chờ thật (RAM) + chi phí hôm nay
  const [used, pausedUntil, cost, tUsed, tCost] = await Promise.all([
    countHarnessJobsToday(tenantId, accountId),
    harnessPausedUntil(tenantId, accountId),
    harnessCostTodayUsd(tenantId, accountId),
    countHarnessJobsTodayTenant(tenantId),
    harnessCostTodayUsdTenant(tenantId),
  ]);
  // [2026-10-11 04:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B18 / S101-H6 — Hub đọc trần GỐC của cell ở đây để chia gói (R-BCB-12 (d) v1.6.4):
  // `cell` = nguồn sự thật, `effective` = sau khi áp gói hiện tại (min). Hub không bao giờ được bán gói vượt `cell`.
  const lim = resolveHarnessTenantLimits(tenantId > 0 ? await getSnapshot(tenantId) : null);
  const active = harnessQueueDepth();
  const st = harnessStatus();
  const status = st.status === "ready" && pausedUntil ? "paused" : st.status;
  return {
    status,
    paused_until: pausedUntil ?? st.paused_until,
    paused_reason: pausedUntil ? "3 việc lỗi liên tiếp — tạm dừng 24 giờ, đã báo chủ số." : null,
    enabled: st.enabled,
    runner: st.runner,
    quota: { used, limit: getTuning("HARNESS_JOBS_PER_DAY") },
    concurrency: { running: active.running, limit: getTuning("HARNESS_CONCURRENCY"), queued: active.queued, queue_limit: getTuning("HARNESS_QUEUE_MAX") },
    cost: { today_usd: Math.round(cost * 100) / 100, limit_usd: getTuning("HARNESS_COST_PER_DAY_USD"), per_job_usd: getTuning("HARNESS_COST_PER_JOB_USD") },
    tenant_limits: {
      cell: { jobs_per_day: getTuning("HARNESS_JOBS_PER_DAY_TENANT"), cost_per_day_usd: getTuning("HARNESS_COST_PER_DAY_USD_TENANT") },
      effective: { jobs_per_day: lim.jobs_per_day, cost_per_day_usd: lim.cost_per_day_usd, source: lim.source, plan_excludes: lim.plan_excludes },
      today: { jobs: tUsed, cost_usd: Math.round(tCost * 100) / 100 },
    },
  };
}

function ownerHashOf(acc: AccountConfig): string {
  return acc.ownerAgent?.principal?.userHash ?? "";
}

export const harnessRoutes = new Hono<WpEnv>()
  // ① lát cắt tool nghiên cứu sâu thấy (builtin của cell + tool site trong cache tools/list) + trạng thái/trần
  .get("/harness/tools", async (c) => {
    const accountId = (c.req.query("account_id") ?? "").trim();
    if (!accountId) return fail(c, 400, "invalid_param", "Thiếu account_id", "Gửi account_id của số.");
    const acc = await accountOfTenant(c, accountId);
    if (!acc) return notFoundAccount(c);
    const keyId = c.get("tenant").keyId;
    const agent = await getAgentForAccount(acc.agentId);
    const builtin = listAvailableTools({ agent, account: acc }, { catalog: true }).map((d) => ({
      name: d.key,
      title: d.label,
      read_only: d.group === "read",
      harness_usable: d.group === "read",
      owner: "cell",
      group: "builtin",
    }));
    const listed = peekSiteTools(keyId, acc.id, ownerHashOf(acc));
    const site = (listed?.ok ? listed.tools : []).map((d) => ({
      name: d.name,
      title: d.title || d.name,
      read_only: d.readOnly === true,
      harness_usable: d.readOnly === true,
      owner: "",
      group: d.bizcity.group ?? d.name.split(".")[0] ?? "",
    }));
    const harness = await quotaOf(keyId, acc.id);
    logWp(c, "harness.tools", { builtin: builtin.length, site: site.length, site_cached: !!listed });
    return c.json({ ok: true, account_id: acc.id, harness, tools: [...site, ...builtin], site_cache: listed ? { ok: listed.ok, at: new Date(listed.at).toISOString() } : null });
  })
  // ③ tạo một việc thử: quyết bậc tại cell, trần + cầu dao, ghi sổ trước, giao runner nếu có
  .post("/harness/test", async (c) => {
    const parsed = testBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return fail(c, 400, "invalid_param", "Yêu cầu thử không hợp lệ", "Gửi {account_id, mode, case:{id, prompt, role, kind, fixtures}}.");
    const b = parsed.data;
    const acc = await accountOfTenant(c, b.account_id);
    if (!acc) return notFoundAccount(c);
    const keyId = c.get("tenant").keyId;
    const { role } = b.case;

    // Vai không được tới bậc 3 (0.97 D97-4; giai đoạn 1 chỉ chủ số): kịch bản khách vẫn có thể khớp ở bậc 1/2
    const scen = await harnessLadderByScenario(keyId, acc.id, b.case.prompt, role);
    if (scen) {
      logWp(c, "harness.test", { case: b.case.id, ladder: scen.ladder, scenario: scen.slug });
      return c.json({ ok: true, job_id: "", ladder_step: Number(scen.ladder), status: "done", scenario: scen.slug, would: scen.would, tools_called: ["automation.run_scenario"] });
    }
    if (role === "customer") {
      logWp(c, "harness.test", { case: b.case.id, ladder: "deny", code: "tool_not_available" });
      return c.json({ ok: true, job_id: "", ladder_step: "deny", status: "refused", code: "tool_not_available", say: "Mình chưa có công cụ phù hợp cho việc này, nhưng có thể trả lời trong phạm vi hiện có." });
    }
    if (role === "staff") {
      logWp(c, "harness.test", { case: b.case.id, ladder: "deny", code: "mode_denied" });
      return c.json({ ok: true, job_id: "", ladder_step: "deny", status: "refused", code: "mode_denied", say: "Nghiên cứu sâu hiện chỉ dành cho chủ số." });
    }

    // Cửa vào harness-scope@1 (R-BCB-12 g): việc bậc 3 CHỈ là nghiên cứu/đọc. Yêu cầu cài máy, tắt/khởi động, viết/chạy
    // shell·mã, chạm bảo mật, hay tự gọi lại ⇒ từ chối tại cell, KHÔNG tạo việc, không tiêu lượt.
    const scope = checkHarnessGoal(b.case.prompt);
    if (!scope.ok) {
      logWp(c, "harness.test", { case: b.case.id, ladder: "deny", code: scope.code, violation: scope.violation });
      return c.json({ ok: true, job_id: "", ladder_step: "deny", status: "refused", code: scope.code, violation: scope.violation, say: scope.say });
    }

    const q = await quotaOf(keyId, acc.id);
    const ladder: HarnessLadder = "3";
    if (q.status !== "ready") {
      // không runner / tắt / cầu dao ⇒ ghi việc skipped để tab và sổ thấy, không ai chờ
      const code = q.status === "paused" ? "breaker" : "harness_off";
      const job = await createHarnessJob({ tenantId: keyId, accountId: acc.id, userHash: ownerHashOf(acc), role, kind: b.case.kind, mode: b.mode, caseId: b.case.id, origin: "wp_test", originRef: b.case.id, ladder, status: "skipped", errorCode: code, deliver: b.deliver });
      logWp(c, "harness.test", { case: b.case.id, ladder, skipped: code });
      return c.json({ ok: true, job_id: job.jobId, ladder_step: 3, status: "skipped", code, quota: q.quota });
    }
    // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B5 — cùng một cổng với request_harness/on_anomaly (harness-breaker): trần ngày · đang có việc · hàng chờ VPS · trần chi phí
    const gate = await harnessGate(keyId, acc.id);
    // [2026-10-11 07:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101 reflect — gói không gồm harness là chuyện quyền (403), không phải "thử lại sau" (429)
    if (!gate.ok) return fail(c, gate.code === "plan_excludes" ? 403 : 429, gate.code === "day_cap" ? "rate_limited" : gate.code, gate.message, gate.hint);

    const job = await createHarnessJob({ tenantId: keyId, accountId: acc.id, userHash: ownerHashOf(acc), role, kind: b.case.kind, mode: b.mode, caseId: b.case.id, origin: "wp_test", originRef: b.case.id, ladder, status: "queued", deliver: b.deliver });
    const dispatched = dispatchHarnessJob(job, { prompt: b.case.prompt, fixtures: b.mode === "dry" ? (b.case.fixtures ?? {}) : null, kind: b.case.kind }, (err) => {
      logWp(c, "harness.runner_error", { job: job.jobId, err: String((err as Error)?.message ?? err).slice(0, 120) });
    });
    logWp(c, "harness.test", { case: b.case.id, ladder, job: job.jobId, mode: b.mode, dispatched });
    // [2026-10-11 07:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101 reflect — không giao được (runner vừa tắt) ⇒ nói thật skipped, không báo "queued"; dispatch đã ghi sổ skipped
    if (!dispatched) return c.json({ ok: true, job_id: job.jobId, ladder_step: 3, status: "skipped", code: "harness_off", quota: q.quota });
    return c.json({ ok: true, job_id: job.jobId, ladder_step: 3, status: "queued", queued_at: job.createdAt, quota: { used: q.quota.used + 1, limit: q.quota.limit } });
  })
  // ④ danh sách việc (30 ngày)
  .get("/harness/runs", async (c) => {
    const accountId = (c.req.query("account_id") ?? "").trim();
    if (!accountId) return fail(c, 400, "invalid_param", "Thiếu account_id", "Gửi account_id của số.");
    const acc = await accountOfTenant(c, accountId);
    if (!acc) return notFoundAccount(c);
    await pruneHarnessJobs();
    const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") ?? 50) || 50));
    const caseId = (c.req.query("case") ?? "").replace(/[^A-Za-z0-9_-]/g, "");
    const jobs = await listHarnessJobs(c.get("tenant").keyId, acc.id, { limit, caseId: caseId || undefined });
    logWp(c, "harness.runs", { items: jobs.length });
    return c.json({ ok: true, account_id: acc.id, items: jobs.map((j) => harnessJobView(j)) });
  })
  // ③ một việc + sự kiện + kết quả
  .get("/harness/runs/:job_id", async (c) => {
    const accountId = (c.req.query("account_id") ?? "").trim();
    const acc = accountId ? await accountOfTenant(c, accountId) : null;
    const job = await getHarnessJob(c.req.param("job_id"));
    if (!job || job.tenantId !== c.get("tenant").keyId || (acc && job.accountId !== acc.id)) return fail(c, 404, "not_found", "Không có việc này", "Kiểm tra job_id và account_id.");
    const events = await listHarnessEvents(job.jobId);
    return c.json({ ok: true, run: harnessJobView(job, events) });
  })
  // nút Dừng
  .post("/harness/runs/:job_id/stop", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { account_id?: string | number } | null;
    const job = await getHarnessJob(c.req.param("job_id"));
    if (!job || job.tenantId !== c.get("tenant").keyId) return fail(c, 404, "not_found", "Không có việc này", "Kiểm tra job_id.");
    if (body?.account_id && String(body.account_id) !== job.accountId) return fail(c, 404, "not_found", "Không có việc này", "Kiểm tra account_id.");
    const status = await requestHarnessStop(job.jobId);
    logWp(c, "harness.stop", { job: job.jobId, status });
    return c.json({ ok: true, job_id: job.jobId, status });
  });
