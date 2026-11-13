/**
 * Bizcity Central Brain - chỗ cắm runner harness + sổ đầu vào của việc đang chạy (PHASE-0.101 S101-B8/B9; runner thật = S101-B2 `harness-client.ts`).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 *
 * Route `/wp/harness/test` và tool `request_harness` chỉ TẠO việc (dòng `queued` ghi trước, L1) rồi giao cho runner đã đăng ký.
 * [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B14 (D101-17) — boot luôn đăng ký runner chọn theo ô HARNESS_RUNNER (native mặc định; openclaw cần HARNESS_BASE_URL).
 * Harness tắt (HARNESS_ENABLED=false) ⇒ trạng thái `off` và việc bậc 3 được ghi `skipped/harness_off`
 * — site chấm SKIP, không ai chờ vô tận. `HARNESS_ENABLED` + runner đăng ký ⇒ `ready`.
 *
 * Đầu vào của việc (prompt, fixture thử khô, tool được phép) chỉ sống trong RAM của tiến trình cho tới khi việc kết thúc (L2: không ghi args/nội dung
 * xuống sổ). Proxy MCP (`routes/harness-mcp.ts`) đọc ở đây để biết việc nào đang chạy và thử khô trả fixture nào.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B8 — new file. // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B9 — + sổ đầu vào việc (fixtures thử khô).

import { getTuning } from "../config/runtime-tuning-settings.js"; // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B7 — trần harness đọc qua tuning (dashboard cell)
import { finishHarnessJob, type HarnessJob } from "./harness-job-store.js";

export type HarnessJobInput = {
  prompt: string;
  /** thử khô: tool ⇒ kết quả giả; `{"$hang_ms": n}` treo, `{"$error": {code, retryable}}` lỗi. null = chạy thật (relay site) */
  fixtures: Record<string, unknown> | null;
  kind: string;
  /** tên tool MCP site được phép (giai đoạn 1: chỉ đọc); rỗng = mọi tool đọc trong tools/list của site */
  toolsAllowed?: string[];
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B6 — skill ghim của lượt giao việc (kế hoạch đã dịch + cổng nguồn); KHÔNG lưu vào sổ việc
  skill?: { plan: import("../skills/skill-plan.js").SkillPlan; guard: import("../skills/skill-plan.js").SkillSourceGuard };
};

export type HarnessRunner = (job: HarnessJob, input: HarnessJobInput) => Promise<void>;

let runner: HarnessRunner | null = null;
let opsPausedUntil: string | null = null;
const inputs = new Map<string, { job: HarnessJob; input: HarnessJobInput; at: number }>();

export function setHarnessRunner(r: HarnessRunner | null): void {
  runner = r;
}

export function harnessRunnerAvailable(): boolean {
  return runner !== null;
}

/** Tắt toàn cell tới khi ops bật lại (cầu dao VPS, doc 20 §5). */
export function setHarnessOpsPause(untilIso: string | null): void {
  opsPausedUntil = untilIso;
}

export type HarnessStatus = "ready" | "paused" | "off";

export function harnessStatus(now = Date.now()): { status: HarnessStatus; paused_until: string | null; runner: boolean; enabled: boolean } {
  const enabled = getTuning("HARNESS_ENABLED") === true;
  if (opsPausedUntil && Date.parse(opsPausedUntil) > now) return { status: "paused", paused_until: opsPausedUntil, runner: runner !== null, enabled };
  return { status: enabled && runner !== null ? "ready" : "off", paused_until: null, runner: runner !== null, enabled };
}

/** Sổ đầu vào: proxy MCP tra theo job_id; `activeHarnessJob()` = việc đang có đầu vào (giai đoạn 1 đồng thời = 1). */
export function registerHarnessJobInput(job: HarnessJob, input: HarnessJobInput, now = Date.now()): void {
  inputs.set(job.jobId, { job, input, at: now });
}
export function getHarnessJobInput(jobId: string): { job: HarnessJob; input: HarnessJobInput } | null {
  const e = inputs.get(jobId);
  return e ? { job: e.job, input: e.input } : null;
}
export function clearHarnessJobInput(jobId: string): void {
  inputs.delete(jobId);
}
export function activeHarnessJobIds(): string[] {
  return Array.from(inputs.keys());
}
export function resetHarnessRunnerForTest(): void {
  runner = null;
  opsPausedUntil = null;
  inputs.clear();
  waitingByTenant.clear(); // [2026-10-11 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B17 — hàng chờ theo tenant
  runningByTenant.clear();
  lastServed.clear();
  serveSeq = 0;
  running = 0;
}

// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B5 — hàng chờ VPS (doc 20 §5): tối đa HARNESS_CONCURRENCY việc chạy cùng lúc. Chỉ trong RAM:
// khởi động lại tiến trình thì việc còn `queued` trong sổ không chạy lại (0 thử lại tự động) — dọn bằng `reapStaleHarnessJobs` khi boot.
// [2026-10-11 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B17 — hàng chờ CÔNG BẰNG theo tenant (doc 95 §3 H1): mỗi tenant một FIFO; khi có chỗ,
// chọn tenant được phục vụ LÂU NHẤT (chưa từng chạy ⇒ ưu tiên), bỏ qua tenant đang chạy đủ HARNESS_CONCURRENCY_PER_TENANT. Một tenant nhiều số không
// còn chiếm hết hàng; cổng `harnessGate` từ chối `tenant_queue_full` khi tenant đã đủ chỗ của mình.
type Pending = { job: HarnessJob; input: HarnessJobInput; onError: (err: unknown) => void };
const waitingByTenant = new Map<number, Pending[]>();
const runningByTenant = new Map<number, number>();
const lastServed = new Map<number, number>();
let serveSeq = 0;
let running = 0;

function queuedTotal(): number {
  let n = 0;
  for (const q of waitingByTenant.values()) n += q.length;
  return n;
}

export function harnessQueueDepth(): { running: number; queued: number } {
  return { running, queued: queuedTotal() };
}

/** Việc đang chạy / đang chờ của MỘT tenant (cổng `tenant_queue_full`, dashboard). */
export function harnessTenantQueueDepth(tenantId: number): { running: number; queued: number } {
  return { running: runningByTenant.get(tenantId) ?? 0, queued: waitingByTenant.get(tenantId)?.length ?? 0 };
}

/** Toàn bộ hàng chờ theo tenant (dashboard S101-B25). */
export function harnessQueueDepthByTenant(): Record<number, { running: number; queued: number }> {
  const out: Record<number, { running: number; queued: number }> = {};
  for (const t of new Set([...waitingByTenant.keys(), ...runningByTenant.keys()])) out[t] = harnessTenantQueueDepth(t);
  return out;
}

/** Tenant kế tiếp được chạy: có việc chờ, chưa đủ chỗ chạy của mình, được phục vụ lâu nhất. Thuần trên trạng thái RAM. */
function pickNextTenant(): number | null {
  const perTenant = getTuning("HARNESS_CONCURRENCY_PER_TENANT");
  let best: number | null = null;
  let bestSeq = Number.POSITIVE_INFINITY;
  for (const [t, q] of waitingByTenant) {
    if (q.length === 0 || (runningByTenant.get(t) ?? 0) >= perTenant) continue;
    const seq = lastServed.get(t) ?? -1;
    if (seq < bestSeq) {
      best = t;
      bestSeq = seq;
    }
  }
  return best;
}

/** Hook sau mỗi việc (thử thay được): mặc định = cầu dao → nháp skill → bàn giao (kèm câu báo tạm dừng nếu có). */
export type HarnessAfterJob = (job: HarnessJob, onError: (err: unknown) => void) => Promise<void>;
let afterJob: HarnessAfterJob = async (job, onError) => {
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B5 — cầu dao TRƯỚC bàn giao để câu báo "tạm dừng 24 h" đi cùng kết quả lỗi.
  // Dynamic import tránh vòng phụ thuộc (deliver kéo theo zalo/runtime, breaker kéo store).
  const fx = await import("./harness-breaker.js").then((m) => m.onHarnessJobFinished(job.jobId)).catch((err: unknown) => {
    onError(err);
    return null;
  });
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B11 — candidate_skill hợp lệ của việc live ⇒ nháp skill trên site (skills.propose,
  // chủ duyệt sau). Cell gọi, không phải harness; lỗi chỉ ghi sổ, không chặn bàn giao.
  if (job.mode === "live") void import("./skill-propose.js").then((m) => m.proposeCandidateSkill(job.jobId)).catch(onError);
  // S101-B4: việc do `request_harness`/`on_anomaly` tạo (deliver: "zalo") ⇒ bàn giao kết quả về chat chủ; việc thử (deliver: "none") bỏ qua rẻ.
  // [2026-10-12 11:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B7: deliver "web" (started from Cell Chat) is handed over too - to the shared thread
  if (job.deliver === "zalo" || job.deliver === "web") await import("./harness-deliver.js").then((m) => m.deliverHarnessResult(job.jobId, fx?.owner_notice ?? "")).catch(onError);
};
export function setHarnessAfterJob(fn: HarnessAfterJob | null): void {
  afterJob = fn ?? afterJob;
}

function startNext(): void {
  // [2026-10-11 07:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101 reflect — openclaw: proxy MCP chỉ phân biệt được MỘT việc đang chạy (token chung) ⇒ ép 1
  const maxRunning = getTuning("HARNESS_RUNNER") === "openclaw" ? 1 : getTuning("HARNESS_CONCURRENCY");
  while (runner && running < maxRunning) {
    const t = pickNextTenant();
    if (t === null) break;
    const q = waitingByTenant.get(t)!;
    const p = q.shift()!;
    if (q.length === 0) waitingByTenant.delete(t);
    running++;
    runningByTenant.set(t, (runningByTenant.get(t) ?? 0) + 1);
    lastServed.set(t, ++serveSeq);
    const r = runner;
    void r(p.job, p.input)
      .catch(p.onError)
      .finally(() => {
        clearHarnessJobInput(p.job.jobId);
        running = Math.max(0, running - 1);
        const left = (runningByTenant.get(t) ?? 1) - 1;
        if (left > 0) runningByTenant.set(t, left);
        else runningByTenant.delete(t);
        void afterJob(p.job, p.onError).catch(p.onError);
        startNext();
      });
  }
}

/** Giao việc cho runner, không chờ (fire-and-forget); chạy ngay nếu còn chỗ, không thì xếp vào FIFO của tenant. Runner tự cập nhật sổ việc. */
export function dispatchHarnessJob(job: HarnessJob, input: HarnessJobInput, onError: (err: unknown) => void): boolean {
  if (!runner) {
    // [2026-10-11 07:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101 reflect — không để dòng việc treo `queued` (số bị coi là "đang có việc" tới khi bộ dọn quét):
    // ghi ngay skipped/harness_off (không tính lượt ngày), mọi nơi gọi đều nhận đúng trạng thái
    void finishHarnessJob(job.jobId, { status: "skipped", errorCode: "harness_off", result: { reason: "Runner nghiên cứu sâu chưa đăng ký trên cell." } }).catch(onError);
    return false;
  }
  registerHarnessJobInput(job, input);
  const q = waitingByTenant.get(job.tenantId) ?? [];
  q.push({ job, input, onError });
  waitingByTenant.set(job.tenantId, q);
  startNext();
  return true;
}
