/**
 * Bizcity Central Brain - `on_anomaly` của kịch bản theo lịch (PHASE-0.101 S101-B4, doc 50 §1, D101-8, Q101-4, automation-scenario 1.7.0).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 *
 * Sau lượt chủ của một dòng neo workflow (site-workflow-job.ts), nếu kịch bản khai `on_anomaly`:
 *   1. người nhận phải là CHỦ số và có mode `deep_analysis` (Q101-4: job hẹn giờ của chủ chỉ mở harness qua đường này; khách/nhân sự không);
 *   2. harness `ready`, số không tạm dừng, không có việc đang chạy, còn trần ngày của số, còn trần `max_per_day` của kịch bản (anomaly_key);
 *   3. cell TỰ đọc `metric` (vd `sales.summary`) qua cửa MCP chỉ đọc với `compare_to`, cho NGÀY HÔM QUA theo múi giờ của job;
 *   4. `delta.<field>.pct ≤ −drop_pct` ⇒ tạo MỘT việc harness (deliver zalo, ladder 3, case_id = anomaly_key) với câu hỏi dựng sẵn.
 * Quyết định "có bất thường không" là phép so số, KHÔNG gọi model (R-BCB-8); model chỉ chạy trong harness. Không bao giờ ném: lỗi ⇒ log + bỏ.
 * Không PII/không số liệu vào log (chỉ mã job, tỉ lệ làm tròn).
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B4 — new file.

import { ThreadType } from "zca-js";
import { isAgentRole, resolveTurnRole } from "../agent/turn-role.js";
import { callSiteTool } from "../brain-core/mcp/site-tools.js";
import type { HubMcpResult } from "../brain-core/mcp/hub-mcp-client.js";
import type { AccountConfig } from "../config/account-store.js";
import { createLogger } from "../shared/logger.js";
import type { OnAnomaly } from "../scheduler/on-anomaly.js";
import type { ScheduledJob } from "../scheduler/scheduled-job-record.js";
import { checkHarnessGoal } from "./harness-policy.js";
import { createHarnessJob, listHarnessJobs } from "./harness-job-store.js";
import { dispatchHarnessJob } from "./harness-runner.js";
import { harnessGate, type HarnessGateCode, type HarnessGateResult } from "./harness-breaker.js";

// [2026-10-11 04:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B18 — + plan_excludes · tenant_day_cap · tenant_cost_cap (trần theo tenant)
const GATE_REASON: Record<HarnessGateCode, HarnessGateCode> = {
  harness_off: "harness_off", ops_paused: "ops_paused", plan_excludes: "plan_excludes", tenant_paused: "tenant_paused", paused: "paused", busy: "busy", tenant_queue_full: "tenant_queue_full", queue_full: "queue_full", day_cap: "day_cap", cost_cap: "cost_cap", tenant_day_cap: "tenant_day_cap", tenant_cost_cap: "tenant_cost_cap",
};

const log = createLogger("anomaly-watch");

export type AnomalyOutcome =
  | { fired: true; jobId: string; pct: number }
  | { fired: false; reason: "no_condition" | "not_owner" | "mode_denied" | HarnessGateCode | "scenario_cap" | "metric_error" | "no_delta" | "within_threshold" | "scope_denied" | "error"; pct?: number };

export type AnomalyDeps = {
  callTool?: (scope: Parameters<typeof callSiteTool>[0], name: string, args: Record<string, unknown>) => Promise<HubMcpResult>;
  gate?: (tenantId: number, accountId: string, now: number) => Promise<HarnessGateResult>;
  countScenario?: (tenantId: number, accountId: string, caseId: string) => Promise<number>;
  create?: typeof createHarnessJob;
  dispatch?: typeof dispatchHarnessJob;
};

/** YYYY-MM-DD của `d` theo múi giờ `tz` (THUẦN). Múi giờ hỏng ⇒ UTC. */
export function localDay(d: Date, tz: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

/** Ngày hôm qua theo múi giờ (THUẦN): lùi 1 ngày lịch từ ngày địa phương hôm nay. */
export function yesterdayOf(now: Date, tz: string): string {
  const [y, m, dd] = localDay(now, tz).split("-").map(Number);
  const t = new Date(Date.UTC(y!, m! - 1, dd!) - 86_400_000);
  return t.toISOString().slice(0, 10);
}

/** Khoá trần theo kịch bản theo ngày (THUẦN) — chính là `case_id` của việc harness mở ra. */
export function anomalyKey(job: Pick<ScheduledJob, "id">, day: string): string {
  return `anomaly:${job.id}:${day}`;
}

/**
 * `delta.<field>.pct` từ kết quả `tools/call` (THUẦN): chấp nhận `structuredContent.data` (envelope core/mcp) hoặc `data` trần.
 * null khi không có số (kỳ trước = 0 ⇒ pct null ⇒ không coi là sụt).
 */
export function deltaPctOf(result: Record<string, unknown>, field: string): number | null {
  const sc = (result.structuredContent ?? result) as Record<string, unknown>;
  const data = (sc.data ?? sc) as Record<string, unknown>;
  const delta = data.delta as Record<string, { pct?: unknown }> | undefined;
  const pct = delta?.[field]?.pct;
  return typeof pct === "number" && Number.isFinite(pct) ? pct : null;
}

/** Câu giao việc cho harness (THUẦN, qua được checkHarnessGoal). */
export function anomalyGoal(oa: OnAnomaly, day: string, pct: number): string {
  const kyTruoc = oa.compare_to === "previous_year" ? "cùng ngày năm trước" : "ngày trước đó";
  return (
    `Chỉ số ${oa.field} của ${oa.metric} ngày ${day} giảm ${Math.abs(Math.round(pct * 10) / 10)}% so với ${kyTruoc} (ngưỡng bất thường ${oa.drop_pct}%). ` +
    `Hãy tìm nguyên nhân có bằng chứng (theo nhóm hàng, khách sỉ, tồn kho, đơn huỷ/hoàn) và đề xuất tối đa 3 việc cụ thể để xử lý.`
  );
}

/**
 * Kiểm `on_anomaly` của một dòng neo vừa chạy xong. Trả kết quả để log/test; không bao giờ ném.
 * `who.uid` = UID 1-1 của người nhận (site-workflow-job đã giải); `timeZone` = múi giờ của job.
 */
export async function bizcityCheckAnomaly(
  job: Pick<ScheduledJob, "id" | "onAnomaly">,
  account: AccountConfig,
  who: { uid: string },
  timeZone: string,
  now: Date = new Date(),
  deps: AnomalyDeps = {},
): Promise<AnomalyOutcome> {
  const oa = job.onAnomaly ?? null;
  if (!oa) return { fired: false, reason: "no_condition" };
  try {
    const vai = resolveTurnRole({ account: { ownerUserId: account.ownerUserId, ownerAgent: account.ownerAgent ?? null }, latest: { senderId: who.uid, isGroup: false, isSelf: false } });
    if (!vai.turn || !isAgentRole(vai.role) || vai.role !== "owner") return { fired: false, reason: "not_owner" };
    if (!vai.modes.includes("deep_analysis")) return { fired: false, reason: "mode_denied" };
    const tenantId = account.tenantId ?? 0;
    const accountId = account.id;
    // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B5 — cùng một cổng với request_harness (harness-breaker), trước khi gọi site
    const gate = await (deps.gate ?? harnessGate)(tenantId, accountId, now.getTime());
    if (!gate.ok) return { fired: false, reason: GATE_REASON[gate.code] };
    const day = yesterdayOf(now, timeZone);
    const key = anomalyKey(job, day);
    const usedForScenario = await (deps.countScenario ?? (async (t, a, c) => (await listHarnessJobs(t, a, { caseId: c, limit: 10 })).length))(tenantId, accountId, key);
    if (usedForScenario >= oa.max_per_day) return { fired: false, reason: "scenario_cap" };

    const r = await (deps.callTool ?? ((s, n, a) => callSiteTool(s, n, a, { readOnly: true })))(
      { keyId: tenantId, accountId, principalHash: vai.userHash, turnId: `anomaly.${job.id}.${day}` },
      oa.metric,
      { from: day, to: day, compare_to: oa.compare_to },
    );
    if (!r.ok) {
      log.warn({ job: job.id, metric: oa.metric, code: r.code }, "on_anomaly: đọc chỉ số lỗi - bỏ qua lần này");
      return { fired: false, reason: "metric_error" };
    }
    const pct = deltaPctOf(r.result, oa.field);
    if (pct === null) return { fired: false, reason: "no_delta" };
    if (pct > -oa.drop_pct) return { fired: false, reason: "within_threshold", pct };

    const goal = anomalyGoal(oa, day, pct);
    if (!checkHarnessGoal(goal).ok) return { fired: false, reason: "scope_denied", pct };
    const hj = await (deps.create ?? createHarnessJob)({ tenantId, accountId, userHash: vai.userHash, role: "owner", kind: oa.kind, mode: "live", caseId: key, ladder: "3", deliver: "zalo", origin: "anomaly", originRef: String(job.id) }); // [2026-10-11 05:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B23 — lịch on_anomaly đã mở việc
    const ok = (deps.dispatch ?? dispatchHarnessJob)(hj, { prompt: goal, fixtures: null, kind: oa.kind, toolsAllowed: [] }, (err) =>
      log.warn({ job: hj.jobId, err: String((err as Error)?.message ?? err).slice(0, 120) }, "on_anomaly: runner lỗi"),
    );
    if (!ok) return { fired: false, reason: "harness_off", pct };
    log.info({ job: job.id, harnessJob: hj.jobId, pct: Math.round(pct) }, "on_anomaly: mở việc nghiên cứu sâu");
    return { fired: true, jobId: hj.jobId, pct };
  } catch (err) {
    log.warn({ job: job.id, err: String((err as Error)?.message ?? err).slice(0, 120) }, "on_anomaly: lỗi - bỏ qua");
    return { fired: false, reason: "error" };
  }
}

/** Gọi nền từ site-workflow-job (không chặn việc giao kết quả lịch). */
export function scheduleAnomalyCheck(job: Pick<ScheduledJob, "id" | "onAnomaly" | "threadType">, account: AccountConfig, who: { uid: string }, timeZone: string, now: Date): void {
  if (!job.onAnomaly || job.threadType === ThreadType.Group) return;
  void bizcityCheckAnomaly(job, account, who, timeZone, now);
}
