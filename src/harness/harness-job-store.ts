/**
 * Bizcity Central Brain - sổ việc harness (nghiên cứu sâu): bảng `harness_jobs` + `harness_events` (PHASE-0.101 S101-B6/B10, doc 70 §3).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 *
 * Luật L1: dòng `queued` ghi TRƯỚC mọi lời gọi mạng; mỗi lần gọi tool ghi sự kiện TRƯỚC khi relay. Luật L2/L6: không args, không nội dung,
 * không UID — chỉ `args_hash` và `user_hash`. Luật L4: chi tiết giữ HARNESS_KEEP_DAYS ngày (prune khi liệt kê). Trần (doc 20 §5): đếm việc
 * trong ngày theo số, đếm việc đang chạy/chờ toàn cell, cầu dao theo số (3 việc failed/capped liên tiếp).
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B6/B10 — new file.

import { getTuning } from "../config/runtime-tuning-settings.js"; // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B7 — trần harness đọc qua tuning (dashboard cell)
import { createHash, randomBytes } from "node:crypto";
import { env } from "../config/env.js";
import { getDb, nowIso } from "../db/index.js";
import { intParam } from "../db/sql.js";
import { startOfDayUtc } from "../shared/zone-time.js";

export type HarnessJobStatus = "queued" | "running" | "done" | "partial" | "failed" | "refused" | "capped" | "skipped";
export const HARNESS_TERMINAL: readonly HarnessJobStatus[] = ["done", "partial", "failed", "refused", "capped", "skipped"];
export type HarnessLadder = "1" | "2" | "3" | "deny" | "";
export type HarnessEventKind = "mcp_call" | "web_fetch" | "web_search" | "llm_step" | "cap_hit" | "breaker" | "note";

// [2026-10-11 05:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B22/B23/B24/B28 — việc sinh từ đâu (doc 95 O2)
export type HarnessOrigin = "chat" | "anomaly" | "wp_test" | "dashboard_try" | "";

export type HarnessCaps = { timeout_s: number; max_steps: number; max_tool_calls: number; max_web_fetch: number; max_output_kb: number };

export type HarnessJob = {
  jobId: string;
  tenantId: number;
  accountId: string;
  userHash: string;
  role: string;
  kind: string;
  mode: "dry" | "live";
  caseId: string;
  ladder: HarnessLadder;
  status: HarnessJobStatus;
  caps: HarnessCaps;
  steps: number;
  toolCalls: number;
  webFetch: number;
  durationS: number;
  costUsd: number;
  errorCode: string;
  capReason: string;
  stopRequested: boolean;
  /** [2026-10-12 11:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B7: "web" = the job was started from Cell Chat - the result goes to the shared thread, not to Zalo (column is VARCHAR(8): keep it short) */
  deliver: "none" | "zalo" | "web";
  result: Record<string, unknown> | null;
  origin: HarnessOrigin;
  originRef: string;
  inputTokens: number;
  outputTokens: number;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
};

export type HarnessEvent = {
  id: number;
  jobId: string;
  seq: number;
  kind: HarnessEventKind;
  tool: string;
  owner: string;
  argsHash: string;
  durationMs: number;
  status: "ok" | "error" | "denied";
  errorCode: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  at: string;
};

type JobRow = {
  job_id: string; tenant_id: number; account_id: string; user_hash: string; role: string; kind: string; mode: string; case_id: string; ladder: string;
  status: HarnessJobStatus; caps_json: string; steps: number; tool_calls: number; web_fetch: number; duration_s: number; cost_usd: number; error_code: string;
  cap_reason: string; stop_requested: number; deliver: string; result_json: string; created_at: string; started_at: string | null; finished_at: string | null;
  origin?: string; origin_ref?: string; input_tokens?: number; output_tokens?: number;
};
type EventRow = { id: number; job_id: string; seq: number; kind: HarnessEventKind; tool: string; owner: string; args_hash: string; duration_ms: number; status: "ok" | "error" | "denied"; error_code: string; at: string; tokens_in?: number; tokens_out?: number; cost_usd?: number };

export const RESULT_MAX_BYTES = 65536;
export const BREAKER_STREAK = 3;

export function defaultHarnessCaps(): HarnessCaps {
  return { timeout_s: getTuning("HARNESS_JOB_TIMEOUT_S"), max_steps: 25, max_tool_calls: 40, max_web_fetch: 20, max_output_kb: 8 };
}

export function newHarnessJobId(now = Date.now()): string {
  return `hj_${now.toString(36)}${randomBytes(5).toString("hex")}`;
}

/** 16 hex của sha256 — dùng cho args (L6), không bao giờ lưu args thật */
export function argsHashOf(value: unknown): string {
  return createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value ?? null)).digest("hex").slice(0, 16);
}

function parseJson<T>(s: string, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

function mapJob(r: JobRow): HarnessJob {
  return {
    jobId: r.job_id,
    tenantId: Number(r.tenant_id),
    accountId: r.account_id,
    userHash: r.user_hash,
    role: r.role,
    kind: r.kind,
    mode: r.mode === "dry" ? "dry" : "live",
    caseId: r.case_id,
    ladder: (r.ladder as HarnessLadder) ?? "",
    status: r.status,
    caps: { ...defaultHarnessCaps(), ...parseJson<Partial<HarnessCaps>>(r.caps_json, {}) },
    steps: Number(r.steps),
    toolCalls: Number(r.tool_calls),
    webFetch: Number(r.web_fetch),
    durationS: Number(r.duration_s),
    costUsd: Number(r.cost_usd),
    errorCode: r.error_code,
    capReason: r.cap_reason,
    stopRequested: Number(r.stop_requested) === 1,
    deliver: r.deliver === "zalo" ? "zalo" : r.deliver === "web" ? "web" : "none",
    result: parseJson<Record<string, unknown> | null>(r.result_json, null),
    origin: (["chat", "anomaly", "wp_test", "dashboard_try"].includes(r.origin ?? "") ? r.origin : "") as HarnessOrigin,
    originRef: r.origin_ref ?? "",
    inputTokens: Number(r.input_tokens ?? 0),
    outputTokens: Number(r.output_tokens ?? 0),
    createdAt: r.created_at,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
  };
}

function mapEvent(r: EventRow): HarnessEvent {
  return { id: Number(r.id), jobId: r.job_id, seq: Number(r.seq), kind: r.kind, tool: r.tool, owner: r.owner, argsHash: r.args_hash, durationMs: Number(r.duration_ms), status: r.status, errorCode: r.error_code, tokensIn: Number(r.tokens_in ?? 0), tokensOut: Number(r.tokens_out ?? 0), costUsd: Number(r.cost_usd ?? 0), at: r.at };
}

export type NewHarnessJob = {
  tenantId: number;
  accountId: string;
  userHash?: string;
  role: string;
  kind?: string;
  mode: "dry" | "live";
  caseId?: string;
  ladder?: HarnessLadder;
  status?: HarnessJobStatus;
  errorCode?: string;
  deliver?: "none" | "zalo" | "web";
  caps?: Partial<HarnessCaps>;
  origin?: HarnessOrigin;
  /** trace id lượt chat / id lịch / mã ca thử — không UID, không nội dung */
  originRef?: string;
};

/** L1: dòng việc ghi trước khi gọi bất kỳ mạng nào. Trả về job đã ghi. */
export async function createHarnessJob(input: NewHarnessJob, at: string = nowIso()): Promise<HarnessJob> {
  const jobId = newHarnessJobId();
  const caps = { ...defaultHarnessCaps(), ...(input.caps ?? {}) };
  const status = input.status ?? "queued";
  const finished = HARNESS_TERMINAL.includes(status) ? at : null;
  await getDb().run(
    `INSERT INTO harness_jobs (job_id, tenant_id, account_id, user_hash, role, kind, mode, case_id, ladder, status, caps_json, error_code, deliver, result_json, origin, origin_ref, created_at, started_at, finished_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, NULL, ?)`,
    [jobId, input.tenantId, input.accountId, input.userHash ?? "", input.role, input.kind ?? "", input.mode, input.caseId ?? "", input.ladder ?? "", status, JSON.stringify(caps), input.errorCode ?? "", input.deliver ?? "none", input.origin ?? "", (input.originRef ?? "").slice(0, 128), at, finished],
  );
  return (await getHarnessJob(jobId)) as HarnessJob;
}

export async function getHarnessJob(jobId: string): Promise<HarnessJob | null> {
  const r = await getDb().get<JobRow>("SELECT * FROM harness_jobs WHERE job_id = ?", [jobId]);
  return r ? mapJob(r) : null;
}

export async function markHarnessJobStarted(jobId: string, at: string = nowIso()): Promise<void> {
  await getDb().run("UPDATE harness_jobs SET status = 'running', started_at = ? WHERE job_id = ? AND status = 'queued'", [at, jobId]);
}

export type HarnessJobFinish = {
  status: Exclude<HarnessJobStatus, "queued" | "running">;
  ladder?: HarnessLadder;
  kind?: string;
  steps?: number;
  toolCalls?: number;
  webFetch?: number;
  costUsd?: number;
  errorCode?: string;
  capReason?: string;
  result?: Record<string, unknown> | null;
  inputTokens?: number;
  outputTokens?: number;
};

/** Kết thúc một việc (một lần). `result` bị cắt khi > 64 KB (giữ status, báo `result_truncated`). */
export async function finishHarnessJob(jobId: string, f: HarnessJobFinish, at: string = nowIso()): Promise<void> {
  const job = await getHarnessJob(jobId);
  if (!job) return;
  let resultJson = f.result ? JSON.stringify(f.result) : "";
  let errorCode = f.errorCode ?? "";
  if (resultJson.length > RESULT_MAX_BYTES) {
    resultJson = JSON.stringify({ truncated: true, summary: String((f.result as { summary?: unknown })?.summary ?? "").slice(0, 2000) });
    errorCode = errorCode || "result_truncated";
  }
  const started = job.startedAt ? Date.parse(job.startedAt) : Date.parse(job.createdAt);
  const duration = Math.max(0, Math.round((Date.parse(at) - started) / 1000));
  await getDb().run(
    `UPDATE harness_jobs SET status = ?, ladder = COALESCE(NULLIF(?, ''), ladder), kind = COALESCE(NULLIF(?, ''), kind), steps = ?, tool_calls = ?, web_fetch = ?, duration_s = ?, cost_usd = ?, error_code = ?, cap_reason = ?, result_json = ?, input_tokens = ?, output_tokens = ?, finished_at = ?
     WHERE job_id = ?`,
    [f.status, f.ladder ?? "", f.kind ?? "", f.steps ?? job.steps, f.toolCalls ?? job.toolCalls, f.webFetch ?? job.webFetch, duration, f.costUsd ?? job.costUsd, errorCode, f.capReason ?? "", resultJson, Math.max(0, Math.round(f.inputTokens ?? job.inputTokens)), Math.max(0, Math.round(f.outputTokens ?? job.outputTokens)), at, jobId],
  );
}

/** Nút Dừng: việc đang chờ ⇒ `capped/stopped` ngay; đang chạy ⇒ cắm cờ cho runner; đã xong ⇒ không đổi. Trả trạng thái sau thao tác. */
export async function requestHarnessStop(jobId: string, at: string = nowIso()): Promise<HarnessJobStatus | "stopping" | null> {
  const job = await getHarnessJob(jobId);
  if (!job) return null;
  if (job.status === "queued") {
    await getDb().run("UPDATE harness_jobs SET status = 'capped', cap_reason = 'stopped', stop_requested = 1, finished_at = ? WHERE job_id = ? AND status = 'queued'", [at, jobId]);
    return "capped";
  }
  if (job.status === "running") {
    await getDb().run("UPDATE harness_jobs SET stop_requested = 1 WHERE job_id = ?", [jobId]);
    return "stopping";
  }
  return job.status;
}

// [2026-10-11 11:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-H1 — job hj_mv41… (bản ghi thật): 6 lời gọi tool CHẠY SONG SONG trong một bước LLM đều đọc MAX(seq)=0 ⇒ cùng seq 1;
// settleHarnessEvent(job, seq) rồi cập nhật cả sáu dòng bằng kết quả của lời gọi xong cuối ⇒ mọi bước "4 giây", trạng thái lẫn nhau. Cấp seq tuần tự theo việc.
const seqTails = new Map<string, Promise<void>>();
async function serialPerJob<T>(jobId: string, fn: () => Promise<T>): Promise<T> {
  const prev = seqTails.get(jobId) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((r) => (release = r));
  const tail = prev.then(() => mine);
  seqTails.set(jobId, tail);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (seqTails.get(jobId) === tail) seqTails.delete(jobId);
  }
}

/** L1: ghi TRƯỚC khi relay. Trả seq (duy nhất trong một việc, kể cả khi nhiều lời gọi tool song song). */
export async function addHarnessEvent(jobId: string, e: { kind: HarnessEventKind; tool?: string; owner?: string; args?: unknown; durationMs?: number; status?: "ok" | "error" | "denied"; errorCode?: string; tokensIn?: number; tokensOut?: number; costUsd?: number }, at: string = nowIso()): Promise<number> {
  const db = getDb();
  return serialPerJob(jobId, async () => {
  const last = await db.get<{ m: number | null }>("SELECT MAX(seq) AS m FROM harness_events WHERE job_id = ?", [jobId]);
  const seq = Number(last?.m ?? 0) + 1;
  await db.run("INSERT INTO harness_events (job_id, seq, kind, tool, owner, args_hash, duration_ms, status, error_code, tokens_in, tokens_out, cost_usd, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [
    jobId, seq, e.kind, e.tool ?? "", e.owner ?? "", e.args === undefined ? "" : argsHashOf(e.args), Math.max(0, Math.round(e.durationMs ?? 0)), e.status ?? "ok", e.errorCode ?? "", Math.max(0, Math.round(e.tokensIn ?? 0)), Math.max(0, Math.round(e.tokensOut ?? 0)), Math.max(0, e.costUsd ?? 0), at,
  ]);
  const col = e.kind === "mcp_call" ? "tool_calls" : e.kind === "web_fetch" || e.kind === "web_search" ? "web_fetch" : e.kind === "llm_step" ? "steps" : "";
  if (col) await db.run(`UPDATE harness_jobs SET ${col} = ${col} + 1 WHERE job_id = ?`, [jobId]);
  return seq;
  });
}

/** Sự kiện đã ghi khi relay xong (cập nhật thời gian/kết quả của đúng seq). */
export async function settleHarnessEvent(jobId: string, seq: number, r: { durationMs: number; status: "ok" | "error" | "denied"; errorCode?: string }): Promise<void> {
  await getDb().run("UPDATE harness_events SET duration_ms = ?, status = ?, error_code = ? WHERE job_id = ? AND seq = ?", [Math.max(0, Math.round(r.durationMs)), r.status, r.errorCode ?? "", jobId, seq]);
}

export async function listHarnessEvents(jobId: string, limit = 200): Promise<HarnessEvent[]> {
  const rows = await getDb().all<EventRow>("SELECT * FROM harness_events WHERE job_id = ? ORDER BY seq ASC LIMIT ?", [jobId, intParam(limit, 200)]);
  return rows.map(mapEvent);
}

/** Số lần một tool lỗi trong một việc (E3 doc 70 §1: lần thứ 2 lỗi không-thử-lại ⇒ budget_exhausted). */
export async function countToolErrors(jobId: string, tool: string): Promise<number> {
  const r = await getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM harness_events WHERE job_id = ? AND tool = ? AND status = 'error'", [jobId, tool]);
  return Number(r?.n ?? 0);
}

export async function listHarnessJobs(tenantId: number, accountId: string, opts: { limit?: number; caseId?: string } = {}): Promise<HarnessJob[]> {
  const limit = Math.min(200, intParam(opts.limit, 50) || 50);
  const rows = opts.caseId
    ? await getDb().all<JobRow>("SELECT * FROM harness_jobs WHERE tenant_id = ? AND account_id = ? AND case_id = ? ORDER BY created_at DESC LIMIT ?", [tenantId, accountId, opts.caseId, limit])
    : await getDb().all<JobRow>("SELECT * FROM harness_jobs WHERE tenant_id = ? AND account_id = ? ORDER BY created_at DESC LIMIT ?", [tenantId, accountId, limit]);
  return rows.map(mapJob);
}

/**
 * [2026-10-11 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B20 — mốc 00:00 của "hôm nay" theo BOT_TIMEZONE (dạng UTC ISO để so với `created_at`).
 * Trước đây cắt ngày UTC ⇒ ở Việt Nam trần ngày đặt lại lúc 07:00 sáng (doc 95 §2 G4).
 */
export function harnessDayStartUtc(at: string = nowIso()): string {
  return startOfDayUtc(env.BOT_TIMEZONE, new Date(at));
}

/** Việc đã TẠO trong ngày của một số (dry + live; không đếm refused/skipped). */
export async function countHarnessJobsToday(tenantId: number, accountId: string, at: string = nowIso()): Promise<number> {
  const r = await getDb().get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM harness_jobs WHERE tenant_id = ? AND account_id = ? AND created_at >= ? AND status NOT IN ('refused','skipped')",
    [tenantId, accountId, harnessDayStartUtc(at)],
  );
  return Number(r?.n ?? 0);
}

/**
 * [2026-10-11 04:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B18 — việc đã TẠO trong ngày của CẢ tenant (mọi số cộng dồn), cùng luật đếm
 * với `countHarnessJobsToday`. Dùng index `idx_harness_jobs_account (tenant_id, …)` theo tiền tố tenant_id.
 */
export async function countHarnessJobsTodayTenant(tenantId: number, at: string = nowIso()): Promise<number> {
  const r = await getDb().get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM harness_jobs WHERE tenant_id = ? AND created_at >= ? AND status NOT IN ('refused','skipped')",
    [tenantId, harnessDayStartUtc(at)],
  );
  return Number(r?.n ?? 0);
}

export async function countHarnessActive(): Promise<{ running: number; queued: number }> {
  const rows = await getDb().all<{ status: string; n: number }>("SELECT status, COUNT(*) AS n FROM harness_jobs WHERE status IN ('queued','running') GROUP BY status");
  const out = { running: 0, queued: 0 };
  for (const r of rows) {
    if (r.status === "running") out.running = Number(r.n);
    if (r.status === "queued") out.queued = Number(r.n);
  }
  return out;
}

/** [2026-10-11 09:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P11 — jobs still running that will report to the owner's Zalo chat */
export async function listRunningZaloHarnessJobs(limit = 50): Promise<HarnessJob[]> {
  const rows = await getDb().all<JobRow>("SELECT * FROM harness_jobs WHERE status = 'running' AND deliver = 'zalo' ORDER BY created_at ASC LIMIT ?", [Math.max(1, Math.min(500, Math.trunc(limit)))]);
  return rows.map(mapJob);
}

export async function hasActiveHarnessJob(tenantId: number, accountId: string): Promise<boolean> {
  const r = await getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM harness_jobs WHERE tenant_id = ? AND account_id = ? AND status IN ('queued','running')", [tenantId, accountId]);
  return Number(r?.n ?? 0) > 0;
}

/** Cầu dao theo số (doc 20 §5): 3 việc LIVE liên tiếp failed/capped ⇒ tạm dừng tới hết 24 h kể từ việc cuối. */
export async function harnessPausedUntil(tenantId: number, accountId: string, now = Date.now()): Promise<string | null> {
  const rows = await getDb().all<{ status: string; finished_at: string | null }>(
    // [2026-10-11 07:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101 reflect — cùng luật loại trừ với cầu dao tenant/VPS: không tính khởi động lại, mạch LLM tenant mở, chủ bấm Dừng
    "SELECT status, finished_at FROM harness_jobs WHERE tenant_id = ? AND account_id = ? AND mode = 'live' AND status IN ('done','partial','failed','capped') AND error_code NOT IN ('restart','tenant_circuit_open') AND cap_reason <> 'stopped' ORDER BY created_at DESC LIMIT ?",
    [tenantId, accountId, BREAKER_STREAK],
  );
  if (rows.length < BREAKER_STREAK || rows.some((r) => r.status === "done" || r.status === "partial")) return null;
  const last = rows[0]?.finished_at ? Date.parse(rows[0].finished_at) : 0;
  const until = last + 24 * 3600 * 1000;
  return until > now ? new Date(until).toISOString() : null;
}

/** L4: xoá việc + sự kiện cũ hơn HARNESS_KEEP_DAYS (gọi khi liệt kê). MySQL không subquery bảng đang DELETE ⇒ lấy id trước. */
export async function pruneHarnessJobs(now = Date.now(), keepDays = env.HARNESS_KEEP_DAYS): Promise<number> {
  const db = getDb();
  const cutoff = new Date(now - keepDays * 86400 * 1000).toISOString();
  const old = await db.all<{ job_id: string }>("SELECT job_id FROM harness_jobs WHERE created_at < ? AND status NOT IN ('queued','running') LIMIT 500", [cutoff]);
  for (const r of old) {
    await db.run("DELETE FROM harness_events WHERE job_id = ?", [r.job_id]);
    await db.run("DELETE FROM harness_jobs WHERE job_id = ?", [r.job_id]);
  }
  return old.length;
}

/** Hình trả cho site/Hub (doc 80 §4, harness-job@1 §3.2): không user_hash, không args. */
export function harnessJobView(job: HarnessJob, events: HarnessEvent[] = []): Record<string, unknown> {
  const result = job.result ?? {};
  return {
    job_id: job.jobId,
    case_id: job.caseId || null,
    mode: job.mode,
    status: job.status,
    ladder: job.ladder === "" ? null : job.ladder === "deny" ? "deny" : Number(job.ladder),
    kind: job.kind || null,
    role: job.role,
    code: job.errorCode || null,
    // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B14 — lý do 'partial' do bộ kiểm schema của cell sinh (đường dẫn + thông báo zod), không chứa nội dung model; thẻ Harness cần để chẩn đoán.
    // [2026-10-11 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B25 — lý do cho mọi việc không done (partial · failed · refused · capped): luôn do cell sinh, không nội dung model
    reason: ["partial", "failed", "refused", "capped"].includes(job.status) ? String((result as { reason?: unknown }).reason ?? "").slice(0, 160) || null : null,
    cap_reason: job.capReason || null,
    origin: job.origin || null,
    origin_ref: job.originRef || null,
    tokens: { in: job.inputTokens, out: job.outputTokens },
    cost_usd: Math.round(job.costUsd * 1e4) / 1e4,
    caps: { used: { steps: job.steps, tool_calls: job.toolCalls, web: job.webFetch, seconds: job.durationS }, limits: { steps: job.caps.max_steps, tool_calls: job.caps.max_tool_calls, web: job.caps.max_web_fetch, seconds: job.caps.timeout_s } },
    duration_s: job.durationS,
    created_at: job.createdAt,
    started_at: job.startedAt,
    finished_at: job.finishedAt,
    stop_requested: job.stopRequested,
    tools_called: Array.from(new Set(events.filter((e) => e.kind === "mcp_call" && e.tool).map((e) => e.tool))),
    events: events.map((e) => ({ seq: e.seq, kind: e.kind, tool: e.tool || undefined, owner: e.owner || undefined, ms: e.durationMs, ok: e.status === "ok", code: e.errorCode || undefined, ...(e.kind === "llm_step" ? { tokens_in: e.tokensIn, tokens_out: e.tokensOut, cost_usd: e.costUsd } : {}), at: e.at })),
    result: (result as { result?: unknown }).result ?? null,
    evidence: (result as { evidence?: unknown }).evidence ?? [],
    proposal: (result as { proposal?: unknown }).proposal ?? [],
    candidate_skill: (result as { candidate_skill?: unknown }).candidate_skill ?? null,
    usage: (result as { usage?: unknown }).usage ?? null,
  };
}

/**
 * [2026-10-11 05:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B22/B23/B24/B28 — trường log chung cho MỌI dòng log harness (doc 95 O1): biết việc của tenant/số nào mà không phải tra DB.
 * Không user_hash, không UID/SĐT (R-CONTACT-ID); `account` là id nội bộ của cell.
 */
export function harnessLogFields(job: Pick<HarnessJob, "jobId" | "tenantId" | "accountId" | "kind" | "mode" | "origin">): Record<string, unknown> {
  return { job: job.jobId, tenant: job.tenantId, account: job.accountId, kind: job.kind || undefined, mode: job.mode, origin: job.origin || undefined };
}
