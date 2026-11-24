/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-12 12:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P27 (doc 70 §3.1d) — sổ việc "MPR deep research" (da_…) trên cell: trước đây cell xếp việc
// rồi quên (S99-P11: "cell không giữ bản ghi job") nên không biết việc nào đang chờ, xong, lỗi hay mất. Chỉ số đếm — không lưu câu trả lời, không nguồn.
import { createHash } from "node:crypto";
import { getDb, nowIso } from "../db/index.js";
import type { SqlParam } from "../db/port.js";
import { createLogger } from "../shared/logger.js";
// Sending modules are imported inside the tick: the tool that records jobs sits in the tool catalog, and a static import of the
// Zalo send path from here closes an import cycle back to that catalog.

const log = createLogger("deep-job");

export type DeepJobStatus = "queued" | "done" | "failed" | "cancelled" | "lost";
export type DeepJob = {
  jobId: string;
  tenantId: number;
  accountId: string;
  userHash: string;
  vertical: string;
  question: string;
  notebookIds: number[];
  routeRule: string;
  via: string;
  status: DeepJobStatus;
  traceId: string;
  citations: number;
  answerChars: number;
  durationS: number;
  errorCode: string;
  createdAt: string;
  finishedAt: string | null;
};

type Row = {
  job_id: string; tenant_id: number; account_id: string; user_hash: string; vertical: string; question: string; notebook_ids: string;
  route_rule: string; via: string; status: string; trace_id: string; citations: number; answer_chars: number; duration_s: number;
  error_code: string; created_at: string; finished_at: string | null;
};

/** Card thresholds: a queued job older than this shows "có thể đã mất"; the tick marks it lost at DEEP_JOB_LOST_S. */
export const DEEP_JOB_OVERDUE_S = 15 * 60;
export const DEEP_JOB_LOST_S = 30 * 60;
/** Heartbeat marks (seconds after queueing), same rhythm as harness (Q99-2: ≤ 2 messages) */
export const DEEP_JOB_HEARTBEAT_AT_S = [90, 300] as const;
export const DEEP_QUESTION_MAX = 120;

function ids(json: string): number[] {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 5) : [];
  } catch {
    return [];
  }
}

function map(r: Row): DeepJob {
  return {
    jobId: r.job_id,
    tenantId: Number(r.tenant_id),
    accountId: r.account_id,
    userHash: r.user_hash,
    vertical: r.vertical,
    question: r.question,
    notebookIds: ids(r.notebook_ids),
    routeRule: r.route_rule,
    via: r.via,
    status: r.status as DeepJobStatus,
    traceId: r.trace_id,
    citations: Number(r.citations),
    answerChars: Number(r.answer_chars),
    durationS: Number(r.duration_s),
    errorCode: r.error_code,
    createdAt: r.created_at,
    finishedAt: r.finished_at,
  };
}

export async function getDeepJob(jobId: string): Promise<DeepJob | null> {
  const r = await getDb().get<Row>("SELECT * FROM deep_analysis_jobs WHERE job_id = ?", [jobId]);
  return r ? map(r) : null;
}

export type NewDeepJob = {
  jobId: string; tenantId: number; accountId: string; userHash: string; vertical: string; question: string;
  notebookIds?: readonly number[]; routeRule?: string; via: string; traceId?: string;
};

/** First write wins (a retried turn re-derives the same job id). Never throws — the ledger must not break the turn. */
export async function recordDeepJobQueued(j: NewDeepJob, at: string = nowIso()): Promise<void> {
  try {
    if (await getDeepJob(j.jobId)) return;
    await getDb().run(
      `INSERT INTO deep_analysis_jobs (job_id, tenant_id, account_id, user_hash, vertical, question, notebook_ids, route_rule, via, status, trace_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)`,
      [
        j.jobId, j.tenantId, j.accountId, j.userHash, j.vertical.slice(0, 24), j.question.replace(/\s+/g, " ").trim().slice(0, DEEP_QUESTION_MAX),
        JSON.stringify((j.notebookIds ?? []).slice(0, 5)), (j.routeRule ?? "").slice(0, 8), j.via.slice(0, 12), (j.traceId ?? "").slice(0, 128), at,
      ],
    );
  } catch (err) {
    log.warn({ err: String((err as Error)?.message ?? err).slice(0, 120), job: j.jobId }, "sổ việc MPR: ghi lúc xếp lỗi");
  }
}

/**
 * The site sent the result. Returns the job as it was BEFORE (so the caller sees `cancelled`), or null when the cell never
 * saw the job (queued before this ledger existed — still delivered). A cancelled job stays cancelled (counts are filled).
 */
export async function finishDeepJob(
  jobId: string,
  r: { ok: boolean; citations: number; answerChars: number; errorCode?: string },
  at: string = nowIso(),
): Promise<DeepJob | null> {
  try {
    const before = await getDeepJob(jobId);
    if (!before) return null;
    const durationS = Math.max(0, Math.round((Date.parse(at) - Date.parse(before.createdAt)) / 1000));
    const status: DeepJobStatus = before.status === "cancelled" ? "cancelled" : r.ok ? "done" : "failed";
    await getDb().run(
      "UPDATE deep_analysis_jobs SET status = ?, citations = ?, answer_chars = ?, duration_s = ?, error_code = ?, finished_at = ? WHERE job_id = ?",
      [status, Math.max(0, r.citations), Math.max(0, r.answerChars), durationS, (r.errorCode ?? (r.ok ? "" : "site_failed")).slice(0, 40), at, jobId],
    );
    return before;
  } catch (err) {
    log.warn({ err: String((err as Error)?.message ?? err).slice(0, 120), job: jobId }, "sổ việc MPR: ghi kết quả lỗi");
    return null;
  }
}

/** Q99-10: "dừng" — cancel the person's newest job still waiting (site keeps running; the cell will not deliver). */
export async function cancelLatestDeepJob(tenantId: number, accountId: string, userHash: string, at: string = nowIso()): Promise<DeepJob | null> {
  const r = await getDb().get<Row>(
    "SELECT * FROM deep_analysis_jobs WHERE tenant_id = ? AND account_id = ? AND user_hash = ? AND status IN ('queued','lost') ORDER BY created_at DESC LIMIT 1",
    [tenantId, accountId, userHash],
  );
  if (!r) return null;
  await getDb().run("UPDATE deep_analysis_jobs SET status = 'cancelled', error_code = 'owner_cancelled', finished_at = ? WHERE job_id = ?", [at, r.job_id]);
  return map(r);
}

export async function listDeepJobs(o: { tenantId?: number; accountId?: string; limit?: number } = {}): Promise<DeepJob[]> {
  const where: string[] = [];
  const params: SqlParam[] = [];
  if (o.tenantId !== undefined) {
    where.push("tenant_id = ?");
    params.push(o.tenantId);
  }
  if (o.accountId) {
    where.push("account_id = ?");
    params.push(o.accountId);
  }
  const limit = Math.max(1, Math.min(200, Math.trunc(o.limit ?? 30)));
  const rows = await getDb().all<Row>(`SELECT * FROM deep_analysis_jobs ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at DESC LIMIT ${limit}`, params);
  return rows.map(map);
}

export type DeepJobView = DeepJob & { overdue: boolean; waitingS: number };

/** Dashboard shape (pure): a queued job past DEEP_JOB_OVERDUE_S is flagged "có thể đã mất" */
export function deepJobView(j: DeepJob, now = Date.now()): DeepJobView {
  const waitingS = j.status === "queued" ? Math.max(0, Math.floor((now - Date.parse(j.createdAt)) / 1000)) : 0;
  return { ...j, waitingS, overdue: j.status === "queued" && waitingS >= DEEP_JOB_OVERDUE_S };
}

/** Last-24h counters for the card (pure) */
export function summarizeDeepJobs(jobs: readonly DeepJob[], now = Date.now()): { queued: number; done: number; failed: number; cancelled: number; lost: number; overdue: number } {
  const since = now - 86_400_000;
  const out = { queued: 0, done: 0, failed: 0, cancelled: 0, lost: 0, overdue: 0 };
  for (const j of jobs) {
    if (Date.parse(j.createdAt) < since && j.status !== "queued") continue;
    out[j.status]++;
    if (deepJobView(j, now).overdue) out.overdue++;
  }
  return out;
}

const VERTICAL_LABEL: Record<string, string> = {
  notebooks: "sổ ghi chú", nutri: "dinh dưỡng", med: "y khoa", astro: "lá số", law: "pháp luật", tax: "thuế", gov: "chính sách",
  scholar: "học thuật", woo_bizops: "bán hàng", crm_customer: "khách hàng", products: "sản phẩm", quick: "web nhanh", deep: "web sâu",
  social: "mạng xã hội", company: "doanh nghiệp",
};
export function deepVerticalLabel(v: string): string {
  return VERTICAL_LABEL[v] ?? v;
}

/** Heartbeat text (pure) */
export function deepHeartbeatText(j: Pick<DeepJob, "vertical" | "notebookIds">, elapsedS: number): string {
  const mins = Math.max(1, Math.round(elapsedS / 60));
  const scope = j.notebookIds.length ? ` trên ${j.notebookIds.length} sổ` : "";
  return `Mình vẫn đang chạy «MPR deep research · ${deepVerticalLabel(j.vertical)}»${scope} — khoảng ${mins} phút rồi. Có kết quả mình gửi ngay vào đây (muốn huỷ thì nhắn "dừng phân tích").`;
}

export const DEEP_LOST_TEXT = "Phần phân tích sâu (MPR) lúc nãy đã quá 30 phút mà website chưa gửi kết quả — có thể đã lỗi. Boss nhắn lại yêu cầu nếu vẫn cần nhé.";

export function deepHeartbeatDue(elapsedS: number): number {
  return DEEP_JOB_HEARTBEAT_AT_S.filter((s) => elapsedS >= s).length;
}

/**
 * One scheduler tick for queued MPR jobs of Zalo numbers: ONE heartbeat per crossed mark (claim key ⇒ never twice, even
 * after a restart), and at DEEP_JOB_LOST_S the job is marked `lost` with one honest message. Web home jobs are skipped
 * (no Zalo chat). Never throws.
 */
export async function deepJobHeartbeatTick(now = Date.now()): Promise<number> {
  let sent = 0;
  try {
    const [{ ThreadType }, { getAccount }, { isWebHomeAccountId }, { deliverProactively }, { claimOutbound, completeOutbound, failOutbound }, { wpRuntime }, { sendScheduledReplyInParts }] = await Promise.all([
      import("zca-js"),
      import("../config/account-store.js"),
      import("../conversation/web-home-store.js"),
      import("../scheduler/proactive-send-queue.js"),
      import("../wp-surface/outbound-idempotency-store.js"),
      import("../wp-surface/runtime.js"),
      import("../zalo/send-reply-in-parts.js"),
    ]);
    const rows = await getDb().all<Row>("SELECT * FROM deep_analysis_jobs WHERE status = 'queued' ORDER BY created_at ASC LIMIT 50", []);
    for (const job of rows.map(map)) {
      if (isWebHomeAccountId(job.accountId)) continue;
      const elapsedS = Math.floor((now - Date.parse(job.createdAt)) / 1000);
      if (!Number.isFinite(elapsedS)) continue;
      const lost = elapsedS >= DEEP_JOB_LOST_S;
      const n = lost ? 99 : deepHeartbeatDue(elapsedS);
      if (n === 0) continue;
      if (lost) await getDb().run("UPDATE deep_analysis_jobs SET status = 'lost', error_code = 'no_result_30m' WHERE job_id = ? AND status = 'queued'", [job.jobId]);
      const acc = await getAccount(job.accountId);
      const ownerUid = (acc?.ownerUserId ?? "").trim();
      const api = acc && ownerUid ? wpRuntime().getRunningAccountApi(acc.id) : null;
      if (!acc || !ownerUid || !api) continue;
      const claim = await claimOutbound(job.tenantId, acc.id, `dahb:${job.jobId}:${n}`, createHash("sha256").update(`dahb${n}`).digest("hex"));
      if (claim.status !== "claimed") continue;
      const threadKey = `${acc.id}:${ownerUid}`;
      try {
        const text = lost ? DEEP_LOST_TEXT : deepHeartbeatText(job, elapsedS);
        const s = await deliverProactively(threadKey, () => sendScheduledReplyInParts({ api, threadKey, threadId: ownerUid, threadType: ThreadType.User }, text, []));
        if (s.deliveredText) {
          await completeOutbound(claim.id, { ok: true, job_id: job.jobId, heartbeat: n });
          sent++;
        } else await failOutbound(claim.id);
      } catch (err) {
        await failOutbound(claim.id);
        log.warn({ job: job.jobId, err: String((err as Error)?.message ?? err).slice(0, 120) }, "nhịp tim MPR gửi lỗi");
      }
    }
  } catch (err) {
    log.warn({ err: String((err as Error)?.message ?? err).slice(0, 120) }, "nhịp tim MPR lỗi");
  }
  return sent;
}
