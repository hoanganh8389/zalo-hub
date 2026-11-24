import { getDb } from "../../db/index.js";
import { createLogger } from "../../shared/logger.js";
import { listTenants } from "../../tenant/tenant-store.js";
import { listAccountsOfTenant } from "../../config/account-store.js";
import { currentPresence } from "../presence/presence-store.js";
import { peekSnapshot } from "../entitlement/store.js";
import { dayKey } from "../usage/day-key.js";
import { botTimeZone } from "../../config/runtime-tuning-settings.js";
import { providersHealth, type ProviderHealth } from "../platform/providers-health.js";
import {
  ruleAccountDisconnected,
  ruleProviderDegraded,
  ruleToolDeniedByPlan,
  ruleToolErrorRateHigh,
  ruleToolQuotaReached,
  ruleHarnessCostCap,
  ruleHarnessPartialRate,
  ruleHarnessTenantPaused,
  type AlertDraft,
} from "./rules.js";
import { alertId, closeAlert, openAlert } from "./alert-store.js";
// [2026-10-11 06:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B26 — cảnh báo nghiên cứu sâu theo tenant + dọn việc kẹt định kỳ
import { harnessCostTodayUsdTenant, harnessTenantPausedUntil, reapStuckHarnessJobs, resolveHarnessTenantLimits } from "../../harness/harness-breaker.js";

const log = createLogger("alert-evaluator");

/**
 * Chạy mỗi 5 phút (S85-A10, đóng phần CELL của C85-6): với mỗi tenant đang
 * hoạt động, tính 5 mã cảnh báo vận hành (rules.ts thuần) rồi UPSERT/đóng
 * `tenant_alerts`. Lỗi ở MỘT tenant không được chặn các tenant khác - bọc
 * try/catch quanh từng tenant, log rồi đi tiếp.
 *
 * Phạm vi cố ý THU HẸP so với 01-CONTRACTS: `zh_tool_error_rate_high` đọc cửa
 * sổ NGÀY (từ `tenant_usage_counters`, đã có sẵn từ Z3) thay vì cửa sổ TRƯỢT 1
 * GIỜ - dựng bảng đếm theo giờ riêng cho một luật là quá cỡ so với phần còn lại
 * của lane này; đánh giá mỗi 5 phút nên vẫn bắt được sự cố trong ngày, chỉ
 * không "tự hết" đúng sau đúng 1 giờ như văn bản. `zh_tool_denied_by_plan` đọc
 * đúng như tài liệu (`tool_usage` `ok=0` + `error_code=plan_excludes_tool`)
 * nhưng CHƯA có ai ghi loại dòng này (tool bị chặn giờ bị lọc khỏi schema
 * trước khi model kịp gọi, xem `tenant-tool-policy.ts`) - mã này vì vậy gần
 * như không bao giờ bật cho tới khi có một lượt việc riêng ghi lại lần từ
 * chối đó. Hai gap này KHÔNG được giấu, ghi trong `20-LANES-CODE-PLAN-CHECKLIST.md`.
 */
export async function evaluateAlerts(now = new Date()): Promise<void> {
  await reapStuckHarnessJobs(now.getTime());
  const tenants = await listTenants();
  const health = await providersHealth();
  for (const t of tenants) {
    if (t.status !== "active") continue;
    try {
      await evaluateTenant(t.keyId, health.providers, now);
    } catch (err) {
      log.warn({ tenantId: t.keyId, err }, "Đánh giá cảnh báo của tenant lỗi - bỏ qua, thử lại nhịp sau");
    }
  }
}

const OPENROUTER_TOOLS = ["create_image", "create_voice", "create_music", "create_video"];
const TAVILY_TOOLS = ["web_search"];

async function evaluateTenant(tenantId: number, providers: ProviderHealth[], now: Date): Promise<void> {
  const day = dayKey(now, botTimeZone());
  /** Mở khi có draft, ĐÓNG khi không - `code` cố định (không suy từ draft) để id khớp ở cả hai nhánh. */
  const settle = async (code: string, scope: string, draft: AlertDraft | null): Promise<void> => {
    const id = alertId(tenantId, code, scope, day);
    if (draft) await openAlert(id, tenantId, draft);
    else await closeAlert(id, now.toISOString());
  };

  // zh_account_disconnected: mỗi số của tenant, đọc khoảng ĐANG MỞ của account_presence
  const accounts = await listAccountsOfTenant(tenantId);
  for (const acc of accounts) {
    const pres = await currentPresence(acc.id);
    const downSinceMs = pres && pres.state === "down" ? Date.parse(pres.since) : null;
    await settle("zh_account_disconnected", `acc:${acc.id}`, ruleAccountDisconnected({ accountId: acc.id, downSinceMs, nowMs: now.getTime() }));
  }

  const snap = peekSnapshot(tenantId);
  // S101-B26: nghiên cứu sâu — không cần capability theo tool, đánh giá cả khi snapshot 1.0
  await evaluateHarness(tenantId, snap, now, settle);
  const caps = snap?.capabilities;
  if (!caps) return; // snapshot 1.0 hoặc chưa có - không đủ dữ liệu cho 4 mã còn lại (đều cần capability/tool_usage theo tool)

  const or = providers.find((p) => p.id === "openrouter");
  const tavily = providers.find((p) => p.id === "tavily");

  for (const [tool, cap] of Object.entries(caps)) {
    if (!cap.allowed) {
      // Gói không có tool này - đếm số lần khách hỏi (ghi chú gap ở trên)
      const denied = await countToolUsage(tenantId, tool, day, { ok: false, errorCode: "plan_excludes_tool" });
      await settle("zh_tool_denied_by_plan", `denied:${tool}`, ruleToolDeniedByPlan({ tool, deniedCountToday: denied }));
      continue;
    }

    if (typeof cap.per_day === "number") {
      const used = await unitsUsedToday(tenantId, tool, day);
      await settle("zh_tool_quota_reached", `quota:${tool}`, ruleToolQuotaReached({ tool, hitToday: used >= cap.per_day }));
    }

    const counters = await dayCounters(tenantId, tool, day);
    await settle(
      "zh_tool_error_rate_high",
      `err:${tool}`,
      ruleToolErrorRateHigh({ tool, calls: counters.requests, errors: counters.errors }),
    );

    const health = OPENROUTER_TOOLS.includes(tool) ? or : TAVILY_TOOLS.includes(tool) ? tavily : undefined;
    if (health) {
      await settle(
        "zh_provider_degraded",
        `prov:${tool}`,
        ruleProviderDegraded({ tool, configured: health.configured, reachable: health.reachable }),
      );
    }
  }
}

async function evaluateHarness(tenantId: number, snap: ReturnType<typeof peekSnapshot>, now: Date, settle: (code: string, scope: string, draft: AlertDraft | null) => Promise<void>): Promise<void> {
  const [pausedUntil, cost, recent] = await Promise.all([
    harnessTenantPausedUntil(tenantId, now.getTime()),
    harnessCostTodayUsdTenant(tenantId, now.toISOString()),
    getDb().all<{ status: string }>("SELECT status FROM harness_jobs WHERE tenant_id = ? AND status IN ('done','partial','failed','refused','capped') ORDER BY created_at DESC LIMIT 10", [tenantId]),
  ]);
  await settle("zh_harness_tenant_paused", "harness:paused", ruleHarnessTenantPaused({ pausedUntil }));
  await settle("zh_harness_cost_cap", "harness:cost", ruleHarnessCostCap({ costTodayUsd: cost, limitUsd: resolveHarnessTenantLimits(snap).cost_per_day_usd }));
  await settle("zh_harness_partial_rate", "harness:partial", ruleHarnessPartialRate({ recentStatuses: recent.map((r) => r.status) }));
}

async function unitsUsedToday(tenantId: number, tool: string, day: string): Promise<number> {
  const row = await getDb().get<{ units: number }>(
    "SELECT units FROM tenant_usage_counters WHERE tenant_id = ? AND day = ? AND tool = ?",
    [tenantId, day, tool],
  );
  return Number(row?.units ?? 0);
}

async function dayCounters(tenantId: number, tool: string, day: string): Promise<{ requests: number; errors: number }> {
  const row = await getDb().get<{ requests: number; errors: number }>(
    "SELECT requests, errors FROM tenant_usage_counters WHERE tenant_id = ? AND day = ? AND tool = ?",
    [tenantId, day, tool],
  );
  return { requests: Number(row?.requests ?? 0), errors: Number(row?.errors ?? 0) };
}

async function countToolUsage(tenantId: number, tool: string, day: string, cond: { ok: boolean; errorCode: string }): Promise<number> {
  const row = await getDb().get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM tool_usage WHERE tenant_id = ? AND tool = ? AND day = ? AND ok = ? AND error_code = ?",
    [tenantId, tool, day, cond.ok ? 1 : 0, cond.errorCode],
  );
  return Number(row?.n ?? 0);
}

let timer: ReturnType<typeof setInterval> | undefined;
const EVAL_INTERVAL_MS = 5 * 60_000;

export function startAlertEvaluator(): void {
  if (timer) return;
  const run = () => void evaluateAlerts().catch((err) => log.warn({ err }, "evaluateAlerts lỗi - thử lại nhịp sau"));
  timer = setInterval(run, EVAL_INTERVAL_MS);
  timer.unref();
  setTimeout(run, 10_000).unref();
}

export function stopAlertEvaluator(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}
