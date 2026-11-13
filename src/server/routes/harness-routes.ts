/**
 * Bizcity Central Brain - /api/harness: thẻ Tools → Harness của dashboard cell (PHASE-0.101 S101-B7, doc 60 §6, R-BCB-12 (f)).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 *
 * Một giao diện cấu hình duy nhất của harness: trạng thái (runner · bật · cầu dao VPS) + hàng chờ + trần (đọc qua tuning, sửa ở trang Cấu hình
 * nhóm "harness") + nút "Bật lại" cầu dao VPS + "Chạy thử 1 việc" (thử khô, không gọi site) + 20 việc gần nhất toàn cell. Địa chỉ/token container
 * nằm ở .env (ops) — route chỉ báo CÓ/KHÔNG, không bao giờ trả giá trị bí mật. Không có trang nào ở WordPress cấu hình harness.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B7 — new file.

import { Hono } from "hono";
import { z } from "zod";
import { getAccount } from "../../config/account-store.js";
import { env } from "../../config/env.js";
import { getTuning } from "../../config/runtime-tuning-settings.js";
import { getDb } from "../../db/index.js";
import { createLogger } from "../../shared/logger.js";
import { harnessGate, harnessTenantPausedUntil, harnessVpsFailsLastHour, resolveHarnessTenantLimits, resumeHarnessOps } from "../../harness/harness-breaker.js";
import { createHarnessJob, harnessDayStartUtc, harnessJobView, type HarnessJob } from "../../harness/harness-job-store.js";
import { dispatchHarnessJob, harnessQueueDepth, harnessQueueDepthByTenant, harnessStatus } from "../../harness/harness-runner.js";
import { getSnapshot } from "../../brain-core/entitlement/store.js";
import { harnessRunnerKind } from "../../harness/harness-client.js";

const log = createLogger("harness-routes");

/** Câu hỏi thử cố định: không chạm dữ liệu khách, không cần tool site (thử khô = fixture rỗng). */
export const HARNESS_TRY_PROMPT =
  "Kiểm tra kết nối nghiên cứu sâu: không gọi tool nào. Trả đúng một khối JSON harness-job@1 kind analysis@1 với summary \"OK\", causes rỗng, recommendations rỗng.";

const trySchema = z.object({ account_id: z.string().trim().min(1).max(64) });

export type HarnessRouteDeps = {
  listRecent?: (limit: number, tenantId?: number) => Promise<HarnessJob[]>;
  getAccount?: typeof getAccount;
};

// [2026-10-11 06:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B25 — lọc theo tenant (`?tenant_id=`)
async function recentJobs(limit: number, tenantId?: number): Promise<HarnessJob[]> {
  const { getHarnessJob } = await import("../../harness/harness-job-store.js");
  const rows = tenantId === undefined
    ? await getDb().all<{ job_id: string }>("SELECT job_id FROM harness_jobs ORDER BY created_at DESC LIMIT ?", [limit])
    : await getDb().all<{ job_id: string }>("SELECT job_id FROM harness_jobs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?", [tenantId, limit]);
  const out: HarnessJob[] = [];
  for (const r of rows) {
    const j = await getHarnessJob(r.job_id);
    if (j) out.push(j);
  }
  return out;
}

/** Một dòng của bảng "theo doanh nghiệp" (S101-B25, doc 95 O4) — số liệu HÔM NAY theo BOT_TIMEZONE, không nội dung, không user_hash. */
export type HarnessTenantRow = {
  tenant_id: number;
  jobs: Record<string, number>;
  cost_usd: number;
  tokens: { in: number; out: number };
  duration_s: { p50: number | null; p95: number | null };
  top_errors: { code: string; n: number }[];
  queue: { running: number; queued: number };
  paused_until: string | null;
  limits: { jobs_per_day: number; cost_per_day_usd: number; source: "cell" | "plan" };
};

function pct(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;
}

/** Gom số liệu hôm nay theo tenant (thuần trên các dòng đã đọc). */
export function summarizeHarnessTenants(
  rows: readonly { tenant_id: number; status: string; error_code: string; duration_s: number; cost_usd: number; input_tokens?: number; output_tokens?: number }[],
  queue: Record<number, { running: number; queued: number }>,
): Omit<HarnessTenantRow, "paused_until" | "limits">[] {
  const by = new Map<number, { jobs: Record<string, number>; cost: number; tin: number; tout: number; dur: number[]; errs: Map<string, number> }>();
  const get = (t: number) => {
    let e = by.get(t);
    if (!e) by.set(t, (e = { jobs: {}, cost: 0, tin: 0, tout: 0, dur: [], errs: new Map() }));
    return e;
  };
  for (const r of rows) {
    const e = get(Number(r.tenant_id));
    e.jobs[r.status] = (e.jobs[r.status] ?? 0) + 1;
    e.cost += Number(r.cost_usd) || 0;
    e.tin += Number(r.input_tokens ?? 0) || 0;
    e.tout += Number(r.output_tokens ?? 0) || 0;
    if (r.status === "done" || r.status === "partial") e.dur.push(Number(r.duration_s) || 0);
    if (r.error_code) e.errs.set(r.error_code, (e.errs.get(r.error_code) ?? 0) + 1);
  }
  for (const t of Object.keys(queue)) get(Number(t));
  return [...by.entries()]
    .map(([tenant_id, e]) => {
      const dur = [...e.dur].sort((a, b) => a - b);
      return {
        tenant_id,
        jobs: e.jobs,
        cost_usd: Math.round(e.cost * 1e4) / 1e4,
        tokens: { in: e.tin, out: e.tout },
        duration_s: { p50: pct(dur, 50), p95: pct(dur, 95) },
        top_errors: [...e.errs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([code, n]) => ({ code, n })),
        queue: queue[tenant_id] ?? { running: 0, queued: 0 },
      };
    })
    .sort((a, b) => a.tenant_id - b.tenant_id);
}

export function makeHarnessRoutes(deps: HarnessRouteDeps = {}) {
  return (
    new Hono()
      // trạng thái + trần + hàng chờ + việc gần nhất (không bí mật)
      .get("/", async (c) => {
        const st = harnessStatus();
        const tq = c.req.query("tenant_id");
        const tenantFilter = tq !== undefined && /^[0-9]{1,12}$/.test(tq) ? Number(tq) : undefined;
        const [fails, recent] = await Promise.all([harnessVpsFailsLastHour(), (deps.listRecent ?? recentJobs)(20, tenantFilter)]);
        return c.json({
          status: st.status,
          enabled: st.enabled,
          runner: st.runner,
          runner_kind: harnessRunnerKind(), // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B14 (D101-17)
          ops_paused_until: st.paused_until,
          container: { base_url_set: env.HARNESS_BASE_URL !== "", gateway_token_set: env.HARNESS_GATEWAY_TOKEN !== "", mcp_token_set: env.HARNESS_MCP_TOKEN !== "", model: env.HARNESS_MODEL },
          queue: { ...harnessQueueDepth(), concurrency: getTuning("HARNESS_CONCURRENCY"), queue_max: getTuning("HARNESS_QUEUE_MAX") },
          caps: {
            jobs_per_day: getTuning("HARNESS_JOBS_PER_DAY"),
            job_timeout_s: getTuning("HARNESS_JOB_TIMEOUT_S"),
            cost_per_job_usd: getTuning("HARNESS_COST_PER_JOB_USD"),
            cost_per_day_usd: getTuning("HARNESS_COST_PER_DAY_USD"),
            vps_fails_per_hour: getTuning("HARNESS_VPS_FAILS_PER_HOUR"),
            // [2026-10-11 04:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B18 — trần gốc theo tenant ở cell (gói Hub chỉ hạ thấp hơn)
            tenant_jobs_per_day: getTuning("HARNESS_JOBS_PER_DAY_TENANT"),
            tenant_cost_per_day_usd: getTuning("HARNESS_COST_PER_DAY_USD_TENANT"),
          },
          vps_fails_last_hour: fails,
          recent: recent.map((j) => {
            const v = harnessJobView(j) as Record<string, unknown>;
            delete v.result; // danh sách không mang nội dung kết quả (L2)
            return v;
          }),
        });
      })
      // [2026-10-11 06:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B25 — bảng theo doanh nghiệp: số liệu hôm nay mỗi tenant (doc 95 O4), cả tenant 0
      .get("/tenants", async (c) => {
        const since = harnessDayStartUtc();
        const rows = await getDb().all<{ tenant_id: number; status: string; error_code: string; duration_s: number; cost_usd: number; input_tokens: number; output_tokens: number }>(
          "SELECT tenant_id, status, error_code, duration_s, cost_usd, input_tokens, output_tokens FROM harness_jobs WHERE created_at >= ?",
          [since],
        );
        const base = summarizeHarnessTenants(rows, harnessQueueDepthByTenant());
        const tenants: HarnessTenantRow[] = [];
        for (const t of base) {
          const lim = resolveHarnessTenantLimits(t.tenant_id > 0 ? await getSnapshot(t.tenant_id) : null);
          tenants.push({ ...t, paused_until: await harnessTenantPausedUntil(t.tenant_id), limits: { jobs_per_day: lim.jobs_per_day, cost_per_day_usd: lim.cost_per_day_usd, source: lim.source } });
        }
        return c.json({ since, tenants });
      })
      // ops bật lại sau cầu dao VPS
      .post("/resume", (c) => {
        resumeHarnessOps();
        log.warn("ops bật lại harness sau cầu dao VPS");
        return c.json({ ok: true, status: harnessStatus().status });
      })
      // chạy thử 1 việc (thử khô, deliver none): kiểm container + runner mà không chạm dữ liệu site
      .post("/try", async (c) => {
        const parsed = trySchema.safeParse(await c.req.json().catch(() => null));
        if (!parsed.success) return c.json({ ok: false, code: "invalid_param", message: "Thiếu account_id", hint: "Chọn một số Zalo rồi bấm lại.", help_code: "harness_try" }, 400);
        const acc = await (deps.getAccount ?? getAccount)(parsed.data.account_id);
        if (!acc) return c.json({ ok: false, code: "not_found", message: "Không có số này trên cell", hint: "Chọn số khác.", help_code: "harness_try" }, 404);
        const tenantId = acc.tenantId ?? 0;
        const gate = await harnessGate(tenantId, acc.id);
        if (!gate.ok) return c.json({ ok: false, code: gate.code, message: gate.message, hint: gate.hint, help_code: "harness_gate" }, 409);
        const job = await createHarnessJob({ tenantId, accountId: acc.id, userHash: acc.ownerAgent?.principal?.userHash ?? "", role: "owner", kind: "analysis@1", mode: "dry", caseId: "dashboard_try", origin: "dashboard_try", ladder: "3", deliver: "none" });
        const ok = dispatchHarnessJob(job, { prompt: HARNESS_TRY_PROMPT, fixtures: {}, kind: "analysis@1", toolsAllowed: [] }, (err) =>
          log.warn({ job: job.jobId, err: String((err as Error)?.message ?? err).slice(0, 120) }, "chạy thử harness lỗi"),
        );
        if (!ok) return c.json({ ok: false, code: "harness_off", message: "Runner chưa đăng ký", hint: "Bật Harness ở Cấu hình → Nghiên cứu sâu (người thi hành native không cần container).", help_code: "harness_gate" }, 409);
        return c.json({ ok: true, job_id: job.jobId, status: "queued" });
      })
  );
}

export const harnessRoutes = makeHarnessRoutes();
