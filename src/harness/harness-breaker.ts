/**
 * Bizcity Central Brain - trần + cầu dao của harness (PHASE-0.101 S101-B5, doc 20 §5, doc 70 §5, R-BCB-12 (d)).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 *
 * MỘT cổng trước khi tạo việc (`harnessGate`) dùng chung cho tool `request_harness`, `on_anomaly` (anomaly-watch) và route thử
 * `/wp/harness/test`, theo thứ tự rẻ → đắt: tắt/không runner · ops tắt (cầu dao VPS) · số tạm dừng 24 h (3 lỗi liên tiếp) · số đang có việc ·
 * hàng chờ VPS đầy (HARNESS_CONCURRENCY + HARNESS_QUEUE_MAX) · trần việc/ngày/số · trần chi phí/ngày/số.
 * Sau mỗi việc (`onHarnessJobFinished`): việc LIVE lỗi ⇒ đếm lỗi toàn VPS trong 1 giờ, chạm HARNESS_VPS_FAILS_PER_HOUR ⇒ tắt harness tới khi ops
 * bật lại (dashboard cell, B7); việc vượt trần chi phí/việc ⇒ ghi sự kiện `breaker`; số vừa vào tạm dừng ⇒ trả câu báo chủ để kèm vào bàn giao.
 * 0 lần thử lại tự động. Không bao giờ ném.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B5 — new file.

import type { TenantSnapshot, ToolCapability } from "../brain-core/entitlement/schema.js";
import { getSnapshot } from "../brain-core/entitlement/store.js";
import { getTuning } from "../config/runtime-tuning-settings.js"; // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B7 — trần harness đọc qua tuning (dashboard cell)
import { DateTime } from "luxon";
import { env } from "../config/env.js";
import { getDb, nowIso } from "../db/index.js";
import { createLogger } from "../shared/logger.js";
import { addHarnessEvent, countHarnessJobsToday, countHarnessJobsTodayTenant, harnessDayStartUtc, harnessLogFields, getHarnessJob, harnessPausedUntil, hasActiveHarnessJob } from "./harness-job-store.js";
import { activeHarnessJobIds, harnessQueueDepth, harnessStatus, harnessTenantQueueDepth, setHarnessOpsPause } from "./harness-runner.js";

const log = createLogger("harness-breaker");

/** ops tắt "tới khi bật lại": mốc rất xa, dashboard B7 xoá bằng `resumeHarnessOps()` (khởi động lại tiến trình cũng xoá). */
export const OPS_PAUSE_FOREVER = "9999-12-31T00:00:00.000Z";

// [2026-10-11 04:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B18 — + plan_excludes · tenant_day_cap · tenant_cost_cap (trần theo tenant, R-BCB-12 (d) v1.6.4)
export type HarnessGateCode = "harness_off" | "ops_paused" | "plan_excludes" | "tenant_paused" | "paused" | "busy" | "tenant_queue_full" | "queue_full" | "day_cap" | "cost_cap" | "tenant_day_cap" | "tenant_cost_cap";
type Quota = { used: number; limit: number; left: number };
export type HarnessGateResult =
  | { ok: true; quota: Quota; cost_today_usd: number; tenant_quota: Quota; tenant_cost_today_usd: number; limits_source: "cell" | "plan" }
  | { ok: false; code: HarnessGateCode; message: string; hint: string; until: string | null; quota: Quota };

export type HarnessGateDeps = {
  status?: typeof harnessStatus;
  pausedUntil?: typeof harnessPausedUntil;
  active?: typeof hasActiveHarnessJob;
  queueDepth?: typeof harnessQueueDepth;
  tenantQueueDepth?: typeof harnessTenantQueueDepth;
  tenantPausedUntil?: typeof harnessTenantPausedUntil;
  countToday?: typeof countHarnessJobsToday;
  costToday?: typeof harnessCostTodayUsd;
  snapshot?: (tenantId: number) => TenantSnapshot | null | Promise<TenantSnapshot | null>;
  tenantCountToday?: typeof countHarnessJobsTodayTenant;
  tenantCostToday?: typeof harnessCostTodayUsdTenant;
};

/** Key capability của harness trong snapshot gói (Hub → cell, `bizcity-provider-plane/1.1` `capabilities`). */
export const HARNESS_PLAN_CAPABILITY = "harness_job";

export type HarnessTenantLimits = { jobs_per_day: number; cost_per_day_usd: number; source: "cell" | "plan"; plan_excludes: boolean };

/**
 * [2026-10-11 04:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B18 — trần hiệu lực của MỘT tenant (R-BCB-12 (d) v1.6.4, chủ chốt Q-H4):
 * cell là nguồn sự thật (ô `HARNESS_JOBS_PER_DAY_TENANT` / `HARNESS_COST_PER_DAY_USD_TENANT`, Cấu hình → Nghiên cứu sâu). Gói của Hub
 * (`capabilities.harness_job` = `{allowed, per_day?, cost_per_day_usd?}`) chỉ được CHIA NHỎ: hiệu lực = min(cell, gói) — gói ghi cao hơn cell
 * bị kẹp về cell. Không có snapshot (tenant 0) hoặc gói không khai `harness_job` ⇒ trần cell. `allowed:false` ⇒ gói không gồm harness. Thuần.
 */
export function resolveHarnessTenantLimits(snapshot: TenantSnapshot | null): HarnessTenantLimits {
  const cellJobs = getTuning("HARNESS_JOBS_PER_DAY_TENANT");
  const cellCost = getTuning("HARNESS_COST_PER_DAY_USD_TENANT");
  const cap = snapshot?.capabilities?.[HARNESS_PLAN_CAPABILITY] as (ToolCapability & { cost_per_day_usd?: unknown }) | undefined;
  if (!cap) return { jobs_per_day: cellJobs, cost_per_day_usd: cellCost, source: "cell", plan_excludes: false };
  if (cap.allowed === false) return { jobs_per_day: 0, cost_per_day_usd: 0, source: "plan", plan_excludes: true };
  const planJobs = typeof cap.per_day === "number" && Number.isFinite(cap.per_day) ? Math.max(0, Math.floor(cap.per_day)) : null;
  const planCost = typeof cap.cost_per_day_usd === "number" && Number.isFinite(cap.cost_per_day_usd) && cap.cost_per_day_usd >= 0 ? cap.cost_per_day_usd : null;
  return {
    jobs_per_day: planJobs === null ? cellJobs : Math.min(cellJobs, planJobs),
    cost_per_day_usd: planCost === null ? cellCost : Math.min(cellCost, planCost),
    source: planJobs === null && planCost === null ? "cell" : "plan",
    plan_excludes: false,
  };
}

/** Tổng chi phí (USD) các việc của CẢ tenant (mọi số) trong ngày (BOT_TIMEZONE). */
export async function harnessCostTodayUsdTenant(tenantId: number, at: string = nowIso()): Promise<number> {
  const r = await getDb().get<{ c: number | null }>("SELECT SUM(cost_usd) AS c FROM harness_jobs WHERE tenant_id = ? AND created_at >= ?", [tenantId, harnessDayStartUtc(at)]);
  return Number(r?.c ?? 0);
}

/** Tổng chi phí (USD) các việc của một số trong ngày (BOT_TIMEZONE). */
export async function harnessCostTodayUsd(tenantId: number, accountId: string, at: string = nowIso()): Promise<number> {
  const r = await getDb().get<{ c: number | null }>(
    "SELECT SUM(cost_usd) AS c FROM harness_jobs WHERE tenant_id = ? AND account_id = ? AND created_at >= ?",
    [tenantId, accountId, harnessDayStartUtc(at)],
  );
  return Number(r?.c ?? 0);
}

// [2026-10-11 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B19 — cầu dao hai tầng (doc 95 §3 H3). Lỗi không phải của harness không tính ở
// tầng nào: `tenant_circuit_open` (mạch LLM của tenant đang mở do chat thật), `restart` (tiến trình khởi động lại) và việc CHỦ BẤM DỪNG
// (`cap_reason = stopped`, reflect 2026-10-11). Lỗi hạ tầng (đếm cho VPS dù chỉ một
// tenant): runner không có (`harness_off`, vd openclaw thiếu URL).
const NOT_HARNESS_FAULT = ["tenant_circuit_open", "restart"] as const;
export const HARNESS_INFRA_ERRORS: ReadonlySet<string> = new Set(["harness_off"]);

/** Số việc LIVE kết thúc failed/capped trên cả VPS trong 1 giờ qua (không tính lỗi không phải của harness). */
export async function harnessVpsFailsLastHour(now = Date.now()): Promise<number> {
  return (await harnessVpsFailStatsLastHour(now)).fails;
}

/** Thống kê lỗi 1 giờ qua cho cầu dao VPS: tổng, số tenant khác nhau, số lỗi hạ tầng. */
export async function harnessVpsFailStatsLastHour(now = Date.now()): Promise<{ fails: number; tenants: number; infra: number }> {
  const since = new Date(now - 3600 * 1000).toISOString();
  const rows = await getDb().all<{ tenant_id: number; error_code: string }>(
    `SELECT tenant_id, error_code FROM harness_jobs WHERE mode = 'live' AND status IN ('failed','capped') AND finished_at >= ? AND error_code NOT IN (${NOT_HARNESS_FAULT.map(() => "?").join(",")}) AND cap_reason <> 'stopped'`,
    [since, ...NOT_HARNESS_FAULT],
  );
  return { fails: rows.length, tenants: new Set(rows.map((r) => Number(r.tenant_id))).size, infra: rows.filter((r) => HARNESS_INFRA_ERRORS.has(r.error_code)).length };
}

/** Tầng tenant: ≥ HARNESS_TENANT_FAILS_PER_HOUR việc live lỗi trong 1 giờ ⇒ tạm dừng tenant tới 1 giờ sau lỗi mới nhất. Tính từ sổ (không mất khi khởi động lại). */
export async function harnessTenantPausedUntil(tenantId: number, now = Date.now()): Promise<string | null> {
  const since = new Date(now - 3600 * 1000).toISOString();
  const rows = await getDb().all<{ finished_at: string }>(
    `SELECT finished_at FROM harness_jobs WHERE tenant_id = ? AND mode = 'live' AND status IN ('failed','capped') AND finished_at >= ? AND error_code NOT IN (${NOT_HARNESS_FAULT.map(() => "?").join(",")}) AND cap_reason <> 'stopped' ORDER BY finished_at DESC`,
    [tenantId, since, ...NOT_HARNESS_FAULT],
  );
  if (rows.length < getTuning("HARNESS_TENANT_FAILS_PER_HOUR")) return null;
  const until = Date.parse(rows[0]!.finished_at) + 3600 * 1000;
  return until > now ? new Date(until).toISOString() : null;
}

/** Cổng duy nhất trước khi tạo việc. Không ném: lỗi đọc sổ ⇒ coi như `busy` (đóng an toàn). */
export async function harnessGate(tenantId: number, accountId: string, now = Date.now(), deps: HarnessGateDeps = {}): Promise<HarnessGateResult> {
  const limit = getTuning("HARNESS_JOBS_PER_DAY");
  const q = (used: number) => ({ used, limit, left: Math.max(0, limit - used) });
  const no = (code: HarnessGateCode, message: string, hint: string, used = 0, until: string | null = null): HarnessGateResult => ({ ok: false, code, message, hint, until, quota: q(used) });
  try {
    const st = (deps.status ?? harnessStatus)(now);
    if (st.status === "paused") return no("ops_paused", "Nghiên cứu sâu đang tắt trên máy chủ vì nhiều việc lỗi liên tiếp.", "Báo người vận hành bật lại ở dashboard cell (Tools → Harness).", 0, st.paused_until);
    if (st.status !== "ready") return no("harness_off", "Công cụ nghiên cứu sâu chưa bật trên máy chủ.", "Bật Harness ở dashboard cell (Tools → Harness) sau khi container OpenClaw đã chạy.");
    // [2026-10-11 04:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B18 — trần tenant: cell là nguồn, gói chỉ hạ (đọc snapshot trong RAM, rẻ)
    // reflect: getSnapshot (cache 30 s, hết hạn/chưa nạp ⇒ đọc DB) thay peekSnapshot (chỉ RAM) — sau khởi động lại gói vẫn được áp, không rơi về trần cell
    const lim = resolveHarnessTenantLimits(tenantId > 0 ? await (deps.snapshot ?? getSnapshot)(tenantId) : null);
    if (lim.plan_excludes) return no("plan_excludes", "Gói hiện tại của doanh nghiệp chưa gồm nghiên cứu sâu.", "Nâng gói ở trang quản lý gói để dùng tính năng này.");
    // [2026-10-11 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B19 — cầu dao tầng tenant
    const tUntil = await (deps.tenantPausedUntil ?? harnessTenantPausedUntil)(tenantId, now);
    if (tUntil) return no("tenant_paused", "Nghiên cứu sâu của doanh nghiệp tạm dừng 1 giờ vì nhiều việc lỗi liên tiếp.", "Thử lại sau mốc tạm dừng; nếu lặp lại, xem lý do lỗi ở thẻ Harness.", 0, tUntil);
    const until = await (deps.pausedUntil ?? harnessPausedUntil)(tenantId, accountId, now);
    if (until) return no("paused", "Nghiên cứu sâu của số này tạm dừng 24 giờ vì 3 việc lỗi liên tiếp.", "Thử lại sau mốc tạm dừng, với câu hỏi gọn hơn.", 0, until);
    if (await (deps.active ?? hasActiveHarnessJob)(tenantId, accountId)) return no("busy", "Số này đang có một việc nghiên cứu sâu chưa xong.", "Đợi việc đó xong rồi nhờ tiếp.");
    // [2026-10-11 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B17 — chỗ của tenant đã đủ (chạy + chờ) ⇒ từ chối trước khi xét hàng chờ chung
    const td = (deps.tenantQueueDepth ?? harnessTenantQueueDepth)(tenantId);
    if (td.running + td.queued >= getTuning("HARNESS_CONCURRENCY_PER_TENANT") + getTuning("HARNESS_QUEUE_MAX_PER_TENANT")) return no("tenant_queue_full", "Doanh nghiệp này đã có việc nghiên cứu sâu đang chạy và đang chờ.", "Đợi các việc đó xong rồi nhờ tiếp.");
    const d = (deps.queueDepth ?? harnessQueueDepth)();
    if (d.running + d.queued >= getTuning("HARNESS_CONCURRENCY") + getTuning("HARNESS_QUEUE_MAX")) return no("queue_full", "Hàng chờ nghiên cứu sâu của máy chủ đang đầy.", "Thử lại sau vài phút.");
    const used = await (deps.countToday ?? countHarnessJobsToday)(tenantId, accountId, new Date(now).toISOString());
    if (used >= limit) return no("day_cap", `Hôm nay đã dùng hết ${limit} lượt nghiên cứu sâu cho số này.`, "Thử lại sau 00:00 hôm sau.", used);
    const cost = await (deps.costToday ?? harnessCostTodayUsd)(tenantId, accountId, new Date(now).toISOString());
    if (cost >= getTuning("HARNESS_COST_PER_DAY_USD")) return no("cost_cap", `Hôm nay số này đã dùng hết ngân sách nghiên cứu sâu (${getTuning("HARNESS_COST_PER_DAY_USD")} USD).`, "Thử lại ngày mai hoặc nhờ người vận hành nâng trần chi phí.", used);
    // trần tenant (cộng dồn mọi số) — sau trần số để câu báo của số cụ thể hơn khi cả hai cùng chạm
    const isoNow = new Date(now).toISOString();
    const tUsed = await (deps.tenantCountToday ?? countHarnessJobsTodayTenant)(tenantId, isoNow);
    if (tUsed >= lim.jobs_per_day) return no("tenant_day_cap", `Hôm nay doanh nghiệp đã dùng hết ${lim.jobs_per_day} lượt nghiên cứu sâu (cộng mọi số).`, lim.source === "plan" ? "Thử lại sau 00:00 hôm sau hoặc nâng gói." : "Thử lại sau 00:00 hôm sau.", used);
    const tCost = await (deps.tenantCostToday ?? harnessCostTodayUsdTenant)(tenantId, isoNow);
    if (tCost >= lim.cost_per_day_usd) return no("tenant_cost_cap", `Hôm nay doanh nghiệp đã dùng hết ngân sách nghiên cứu sâu (${lim.cost_per_day_usd} USD, cộng mọi số).`, lim.source === "plan" ? "Thử lại ngày mai hoặc nâng gói." : "Thử lại ngày mai.", used);
    return {
      ok: true,
      quota: q(used),
      cost_today_usd: Math.round(cost * 100) / 100,
      tenant_quota: { used: tUsed, limit: lim.jobs_per_day, left: Math.max(0, lim.jobs_per_day - tUsed) },
      tenant_cost_today_usd: Math.round(tCost * 100) / 100,
      limits_source: lim.source,
    };
  } catch (err) {
    log.warn({ err: String((err as Error)?.message ?? err).slice(0, 120) }, "harnessGate lỗi - đóng an toàn");
    return no("busy", "Chưa kiểm được trần nghiên cứu sâu.", "Thử lại sau ít phút.");
  }
}

export type HarnessFinishEffects = { vps_tripped: boolean; cost_over: boolean; number_paused_until: string | null; tenant_paused_until: string | null; owner_notice: string };

export type HarnessFinishDeps = {
  getJob?: typeof getHarnessJob;
  vpsStats?: typeof harnessVpsFailStatsLastHour;
  tenantPausedUntil?: typeof harnessTenantPausedUntil;
  pausedUntil?: typeof harnessPausedUntil;
  opsPause?: typeof setHarnessOpsPause;
  addEvent?: typeof addHarnessEvent;
};

/** Sau MỖI việc kết thúc (runner gọi trước khi bàn giao). Không ném. */
export async function onHarnessJobFinished(jobId: string, now = Date.now(), deps: HarnessFinishDeps = {}): Promise<HarnessFinishEffects> {
  const out: HarnessFinishEffects = { vps_tripped: false, cost_over: false, number_paused_until: null, tenant_paused_until: null, owner_notice: "" };
  try {
    const job = await (deps.getJob ?? getHarnessJob)(jobId);
    if (!job || job.mode !== "live") return out;
    if (job.costUsd > getTuning("HARNESS_COST_PER_JOB_USD")) {
      out.cost_over = true;
      await (deps.addEvent ?? addHarnessEvent)(job.jobId, { kind: "breaker", tool: "cost_per_job", status: "denied", errorCode: "cost_over" }).catch(() => 0);
      log.warn({ ...harnessLogFields(job), cost: Math.round(job.costUsd * 100) / 100 }, "việc harness vượt trần chi phí/việc");
    }
    if (job.status !== "failed" && job.status !== "capped") return out;
    const vs = await (deps.vpsStats ?? harnessVpsFailStatsLastHour)(now);
    const fails = vs.fails;
    const limitVps = getTuning("HARNESS_VPS_FAILS_PER_HOUR");
    // S101-B19: VPS chỉ ngắt khi lỗi lan ≥ 2 tenant hoặc chính lỗi hạ tầng đủ mức — một tenant ồn chỉ dừng tenant đó (tầng dưới)
    if (fails >= limitVps && (vs.tenants >= 2 || vs.infra >= limitVps)) {
      (deps.opsPause ?? setHarnessOpsPause)(OPS_PAUSE_FOREVER);
      out.vps_tripped = true;
      await (deps.addEvent ?? addHarnessEvent)(job.jobId, { kind: "breaker", tool: "vps", status: "denied", errorCode: "vps_breaker" }).catch(() => 0);
      log.error({ fails, tenants: vs.tenants, infra: vs.infra, limit: limitVps }, "cầu dao VPS: tắt harness tới khi ops bật lại");
    }
    const until = await (deps.pausedUntil ?? harnessPausedUntil)(job.tenantId, job.accountId, now);
    if (until) {
      out.number_paused_until = until;
      out.owner_notice = `Lưu ý: nghiên cứu sâu của số này tạm dừng tới ${harnessLocalStamp(until)} vì 3 việc gần nhất đều không hoàn thành.`;
    }
    const tUntil = await (deps.tenantPausedUntil ?? harnessTenantPausedUntil)(job.tenantId, now);
    if (tUntil) {
      out.tenant_paused_until = tUntil;
      const line = `Lưu ý: nghiên cứu sâu của doanh nghiệp tạm dừng tới ${harnessLocalStamp(tUntil)} vì nhiều việc lỗi trong 1 giờ qua.`;
      out.owner_notice = out.owner_notice ? `${out.owner_notice}\n${line}` : line;
      log.warn({ ...harnessLogFields(job), until: tUntil }, "cầu dao tenant: tạm dừng harness của tenant");
    }
    return out;
  } catch (err) {
    log.warn({ job: jobId, err: String((err as Error)?.message ?? err).slice(0, 120) }, "onHarnessJobFinished lỗi");
    return out;
  }
}

/**
 * [2026-10-11 07:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101 reflect — mốc thời gian trong câu báo cho chủ theo giờ địa phương (BOT_TIMEZONE),
 * không ghi giờ UTC (S101-B20 còn sót ở câu báo tạm dừng). Ví dụ "16:30 12/10/2026 (giờ Việt Nam)".
 */
export function harnessLocalStamp(iso: string, timeZone: string = env.BOT_TIMEZONE): string {
  const dt = DateTime.fromISO(iso, { zone: "utc" }).setZone(timeZone);
  if (!dt.isValid) return iso;
  return `${dt.toFormat("HH:mm dd/MM/yyyy")} (${timeZone === "Asia/Ho_Chi_Minh" ? "giờ Việt Nam" : timeZone})`;
}

/** Ops bật lại harness sau cầu dao VPS (dashboard cell B7). */
export function resumeHarnessOps(): void {
  setHarnessOpsPause(null);
}

// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B5 — khi boot: việc còn queued/running trong sổ là của tiến trình trước (hàng chờ chỉ ở RAM) ⇒ đóng `capped/restart`; KHÔNG chạy lại (0 thử lại).
export async function reapStaleHarnessJobs(at: string = nowIso()): Promise<number> {
  const r = await getDb().run("UPDATE harness_jobs SET status = 'capped', cap_reason = 'restart', error_code = 'restart', finished_at = ? WHERE status IN ('queued','running')", [at]);
  return r.changes;
}


/**
 * [2026-10-11 06:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B26 — dọn ĐỊNH KỲ (mỗi 5 phút, vòng của alert evaluator; doc 95 O7), khác
 * `reapStaleHarnessJobs` chỉ chạy lúc boot:
 *  - `queued` mà không còn trong hàng chờ RAM của tiến trình này và đã tạo > 60 s ⇒ `skipped/lost_on_restart` (vd giao runner thất bại);
 *  - `running` mà không còn trong RAM và đã bắt đầu > 60 s, hoặc chạy quá `timeout_s` + 300 s dù còn trong RAM (treo) ⇒ `capped/stale`.
 * Mỗi việc dọn ghi một sự kiện `breaker` (tool `reaper`). Trả số việc đã dọn. Không ném.
 */
export async function reapStuckHarnessJobs(now = Date.now(), inRam: ReadonlySet<string> = new Set(activeHarnessJobIds())): Promise<{ queued: number; running: number }> {
  const out = { queued: 0, running: 0 };
  try {
    const rows = await getDb().all<{ job_id: string; status: string; created_at: string; started_at: string | null; caps_json: string }>(
      "SELECT job_id, status, created_at, started_at, caps_json FROM harness_jobs WHERE status IN ('queued','running')",
    );
    const at = new Date(now).toISOString();
    for (const r of rows) {
      if (r.status === "queued") {
        if (inRam.has(r.job_id) || now - Date.parse(r.created_at) < 60_000) continue;
        await getDb().run("UPDATE harness_jobs SET status = 'skipped', error_code = 'lost_on_restart', finished_at = ? WHERE job_id = ? AND status = 'queued'", [at, r.job_id]);
        await addHarnessEvent(r.job_id, { kind: "breaker", tool: "reaper", status: "denied", errorCode: "lost_on_restart" }).catch(() => 0);
        out.queued++;
        continue;
      }
      let timeoutS = 600;
      try {
        timeoutS = Number((JSON.parse(r.caps_json || "{}") as { timeout_s?: number }).timeout_s ?? 600) || 600;
      } catch {
        /* caps hỏng ⇒ 600 s */
      }
      const startedMs = Date.parse(r.started_at ?? r.created_at);
      const lost = !inRam.has(r.job_id) && now - startedMs > 60_000;
      const hung = now - startedMs > (timeoutS + 300) * 1000;
      if (!lost && !hung) continue;
      await getDb().run("UPDATE harness_jobs SET status = 'capped', cap_reason = 'stale', error_code = ?, finished_at = ? WHERE job_id = ? AND status = 'running'", [lost ? "restart" : "stale", at, r.job_id]); // mất do khởi động lại ⇒ mã restart (cầu dao không tính); treo thật ⇒ stale
      await addHarnessEvent(r.job_id, { kind: "breaker", tool: "reaper", status: "denied", errorCode: lost ? "stale_lost" : "stale_hung" }).catch(() => 0);
      out.running++;
    }
    if (out.queued || out.running) log.warn(out, "dọn việc harness kẹt");
  } catch (err) {
    log.warn({ err: String((err as Error)?.message ?? err).slice(0, 120) }, "reapStuckHarnessJobs lỗi");
  }
  return out;
}
