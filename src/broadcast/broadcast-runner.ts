// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-28 02:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B4 — Orchestrator THUẦN MÃ (AC-3) của "Gửi ngay": 1 job JB- / lần
// chạy, N bước (1 bước/người nhận, thứ tự cố định), giãn nhịp ngẫu nhiên, ngắt mạch khi Zalo thật sự từ chối liên tiếp, đếm khớp
// luôn luôn (ok + lỗi + bỏ qua + chờ = tổng). KHÔNG gọi LLM cho bất kỳ lần gửi nào (0 token/lần gửi).
//
// Dùng thẳng `assistant_jobs`/`assistant_job_steps` (sổ việc cell, R-BRAIN-SKELETON K2) như `book-record-job.ts` đã làm cho job một
// bước: tự tính trạng thái cuối bằng ĐẾM THẬT (không qua `evaluateJob()`, vì `jobContractSchema.acceptance` chặn tối đa 20 dòng -
// không đủ cho tới ~100 người nhận/lần chạy mặc định D146-03). `acceptance` giữ rỗng một cách có chủ đích.
//
// [2026-10-28 06:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B4/B5/B6/B7 — một lần chạy = một dòng `broadcast_runs` (run_ref, doc 21 §4):
//   · cờ `control` đọc TRƯỚC mỗi lần gửi: pause ⇒ dừng sau lần gửi đang bay, bước còn lại để `pending`; cancel ⇒ `skipped broadcast_cancelled`
//   · nhóm đã rời (danh bạ cell) ⇒ `broadcast_not_member`; số mất phiên giữa chừng ⇒ tạm dừng (Tiếp được), không đốt hết danh sách
//   · bước dở dang sau restart (`unknown`) ⇒ xem lịch sử thread: bot đã có tin từ lúc bắt đầu bước ⇒ coi là đã gửi, không gửi lại
//   · `progressed` mỗi 10 bước / 60 s; 2 tin Zalo cho chủ (bắt đầu + xong/dừng); log cố định "Thông báo nhóm"
//   · mỗi số một hàng: hai lần chạy cùng số xếp hàng, không xen kẽ (90 §3)
import type { API } from "zca-js";
import { deliverToThread, type DeliverResult } from "../outreach/deliver-to-thread.js";
import { getTuningForAccount } from "../config/runtime-tuning-settings.js";
import { getDb } from "../db/index.js";
import { directorySyncedAt, listDirectory } from "../outreach/directory-store.js";
import { downloadFromPublicUrl } from "../shared/safe-remote-download.js";
import { getRunningAccountApi } from "../zalo/account-manager.js";
import { createLogger } from "../shared/logger.js";
import { beginAttempt, claimLease, createJob, finishAttempt, getSteps, jobIdempotencyKey, moveJob, newJobId, nextSeq, renewLease, setStep } from "../jobs/job-store.js";
import { emitJobEvent } from "../jobs/job-events.js";
import { JOB_CONTRACT } from "../jobs/job-contracts.js";
import { adHocRunRef, fillBroadcastVariant, pickVariant, type BroadcastAttachment, type BroadcastPack } from "./broadcast-pack.js";
import { notifyBroadcastOwner, type BroadcastNoticeKind } from "./broadcast-notify.js";
import {
  ensureRun,
  FINAL_RUN_STATES,
  getRun,
  listResumableRuns,
  readRunControl,
  setRunControl,
  updateRun,
  type BroadcastCounts,
  type BroadcastRun,
  type BroadcastRunOrigin,
  type BroadcastRunState,
} from "./broadcast-run-store.js";

const log = createLogger("broadcast");
/** Một câu log cố định để grep (90 §6) - `event` ∈ start|progress|pause|resume|done|stop, không UID/nội dung */
const LOG_MSG = "Thông báo nhóm";

export const BROADCAST_EXECUTOR = "broadcast.send";
/** 3 lỗi "Zalo từ chối / hạn chế" liên tiếp ⇒ dừng lần chạy, chờ chủ (90 §2, D146-00 giữ CỨNG duy nhất mục này) */
export const DEFAULT_MAX_CONSECUTIVE_BLOCKED = 3;
/** `progressed` theo mốc (doc 20 §5) */
export const PROGRESS_EVERY_STEPS = 10;
export const PROGRESS_EVERY_MS = 60_000;
/** lỗi TẠM - "Gửi lại các nhóm lỗi" lấy lại (không lấy not_member / thread_gone / cancelled) */
const RETRYABLE_CODES = new Set(["broadcast_rate_limited", "broadcast_daily_cap", "broadcast_session_lost", "broadcast_attachment_failed"]);

export type RunBroadcastInput = {
  tenantId: number;
  /** người đã duyệt gửi (R2) - ref64, khớp `owner_user_ref` của job-contract */
  ownerUserRef: string;
  pack: BroadcastPack;
  now?: Date;
  /** bỏ trống = "Gửi ngay" của chính gói này (cùng pack/rev ⇒ cùng lần chạy) */
  runRef?: string;
  origin?: BroadcastRunOrigin;
  scheduledFor?: string | null;
  /** thread 1-1 của chủ số - nơi nhận 2 tin báo; rỗng = không báo */
  reportThreadId?: string;
};

export type RunBroadcastOutcome = {
  jobId: string;
  runRef: string;
  counts: BroadcastCounts;
  /** lý do dừng SỚM (chưa hết danh sách) - "" khi chạy hết */
  stoppedEarly: "" | "disabled" | "account_not_running" | "attachment_failed" | "circuit_open" | "daily_cap" | "paused" | "cancelled" | "busy";
};

/** tra "nhóm còn là thành viên": true/false khi biết chắc, null khi không biết (⇒ vẫn gửi) */
export type MembershipCheck = (threadId: string, kind: "group" | "user") => Promise<boolean | null>;

export type RunBroadcastDeps = {
  /** GROUP_BROADCAST theo tenant/số (D146-00: mặc định TẮT, bật mới chạy) */
  isEnabled: (accountId: string) => boolean;
  getApi: (accountId: string) => API | undefined;
  downloadAttachment: (att: BroadcastAttachment) => Promise<Buffer>;
  deliver: typeof deliverToThread;
  delay: (ms: number) => Promise<void>;
  /** khoảng giãn ngẫu nhiên MỖI LẦN gửi (D146-05) - gọi lại mỗi lần để ra số khác nhau */
  randomGapMs: (accountId: string) => number;
  maxConsecutiveBlocked: number;
  membership: (accountId: string) => Promise<MembershipCheck>;
  /** bot đã có tin vào thread này từ mốc `sinceIso` chưa (đối soát bước dở dang sau restart, 90 §5) */
  sentSince: (accountId: string, threadId: string, sinceIso: string) => Promise<boolean>;
  notify: (api: API | undefined, run: BroadcastRun, kind: BroadcastNoticeKind, counts: BroadcastCounts, etaMinutes: number) => Promise<void>;
  nowMs: () => number;
};

/** Danh bạ cell (đồng bộ ≤ 1 lần/ngày): nhóm vắng mặt VÀ không hoạt động gì từ lần đồng bộ ⇒ đã rời. Danh bạ rỗng ⇒ không biết. */
async function directoryMembership(accountId: string): Promise<MembershipCheck> {
  const groups = new Set((await listDirectory(accountId)).filter((r) => r.kind === "group").map((r) => r.uid));
  if (groups.size === 0) return async () => null;
  const syncedAt = await directorySyncedAt(accountId);
  return async (threadId, kind) => {
    if (kind !== "group") return null;
    if (groups.has(threadId)) return true;
    const t = await getDb().get<{ last_message_at: string | null }>("SELECT last_message_at FROM threads WHERE account_id = ? AND thread_id = ?", [accountId, threadId]);
    // có tin trong nhóm SAU lần đồng bộ ⇒ danh bạ cũ hơn thực tế, không kết luận
    if (t?.last_message_at && syncedAt && t.last_message_at > syncedAt) return null;
    return false;
  };
}

function defaultDeps(): RunBroadcastDeps {
  return {
    isEnabled: (accountId) => getTuningForAccount(accountId, "GROUP_BROADCAST"),
    getApi: getRunningAccountApi,
    downloadAttachment: async (att) => (await downloadFromPublicUrl(att.url, { maxBytes: Math.max(att.size, 1) })).data,
    deliver: deliverToThread,
    delay: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    randomGapMs: (accountId) => {
      const min = getTuningForAccount(accountId, "BROADCAST_GAP_MIN_MS");
      const max = Math.max(min, getTuningForAccount(accountId, "BROADCAST_GAP_MAX_MS"));
      return min + Math.random() * (max - min);
    },
    maxConsecutiveBlocked: DEFAULT_MAX_CONSECUTIVE_BLOCKED,
    membership: directoryMembership,
    sentSince: async (accountId, threadId, sinceIso) =>
      !!(await getDb().get<{ id: number }>("SELECT id FROM messages WHERE account_id = ? AND thread_id = ? AND role = 'assistant' AND created_at >= ? LIMIT 1", [accountId, threadId, sinceIso])),
    notify: (api, run, kind, counts, eta) => notifyBroadcastOwner(api, run, kind, counts, eta),
    nowMs: () => Date.now(),
  };
}

/** step_id ngắn, khớp `/^[a-z][a-z0-9_]{0,39}$/` của job-contract - r0, r1, … theo VỊ TRÍ (ổn định, không phụ thuộc uid) */
export function stepIdOf(index: number): string {
  return `r${index}`;
}

/** block của deliverToThread ⇒ (trạng thái bước, mã lỗi doc-20-§6, có đếm vào ngắt mạch không) */
function classifyBlock(block: Extract<DeliverResult, { ok: false }>["block"]): { status: "failed" | "skipped"; code: string; circuit: boolean } {
  switch (block) {
    case "unknown_thread":
      return { status: "skipped", code: "broadcast_thread_gone", circuit: false };
    case "account_not_running":
      return { status: "failed", code: "broadcast_session_lost", circuit: true };
    case "send_failed":
      return { status: "failed", code: "broadcast_rate_limited", circuit: true };
    case "thread_cap":
      // trần MỘT THREAD/ngày (SCHEDULER_MAX_PROACTIVE_PER_DAY) - không phải lỗi Zalo, không đếm ngắt mạch
      return { status: "skipped", code: "broadcast_thread_gone", circuit: false };
    case "account_cap":
      // chạm mức mặc định/ngày (D146-00: chỉnh được) - không phải Zalo từ chối người nhận NÀY, không đếm ngắt mạch;
      // vòng lặp dừng NGAY sau dòng này (xem `r.block === "account_cap"` bên dưới), remainingCode phủ các bước còn lại
      return { status: "skipped", code: "broadcast_daily_cap", circuit: false };
    default:
      return { status: "failed", code: "broadcast_rate_limited", circuit: true };
  }
}

function etaSeconds(accountId: string, pending: number): number {
  if (pending <= 0) return 0;
  const min = getTuningForAccount(accountId, "BROADCAST_GAP_MIN_MS");
  const max = Math.max(min, getTuningForAccount(accountId, "BROADCAST_GAP_MAX_MS"));
  return Math.round((pending * (min + max)) / 2 / 1000);
}

function runStateOfJob(status: "completed_verified" | "completed_partial" | "failed"): BroadcastRunState {
  return status === "completed_verified" ? "completed" : status;
}

/** lần chạy đang chạy TRONG tiến trình này (chặn hai vòng gửi cùng một run_ref) */
const active = new Set<string>();

/**
 * Chạy (hoặc chạy TIẾP) một lần chạy đã duyệt, N bước theo thứ tự `pack.recipients`. KHÔNG tự tạo lịch (broadcast-schedule.ts) -
 * hàm này là lõi dùng chung cho "Gửi ngay", một lần lịch bắn tới, "Chạy ngay", "Gửi lại lỗi" và chạy tiếp sau restart.
 */
export async function runBroadcastNow(input: RunBroadcastInput, overrides: Partial<RunBroadcastDeps> = {}): Promise<RunBroadcastOutcome> {
  const deps: RunBroadcastDeps = { ...defaultDeps(), ...overrides };
  const now = input.now ?? new Date();
  const { pack, tenantId } = input;
  const total = pack.recipients.length;
  const runRef = input.runRef ?? adHocRunRef(pack.broadcastRef, `${pack.rev}`);
  const base = { runRef, tenantId, pack, ownerUserRef: input.ownerUserRef, origin: input.origin ?? "now", scheduledFor: input.scheduledFor ?? null, reportThreadId: input.reportThreadId ?? "" } as const;
  const emptyCounts = { total, ok: 0, failed: 0, skipped: 0, pending: 0 };

  if (!deps.isEnabled(pack.accountId)) {
    log.warn({ event: "stop", why: "broadcast_disabled", tenantId, runRef, broadcastRef: pack.broadcastRef }, LOG_MSG);
    const had = await getRun(runRef);
    if (!had) await ensureRun({ ...base, state: "failed", stopCode: "broadcast_disabled" });
    return { jobId: had?.jobId ?? "", runRef, counts: emptyCounts, stoppedEarly: "disabled" };
  }
  const api = deps.getApi(pack.accountId);
  if (!api) {
    log.warn({ event: "stop", why: "broadcast_session_lost", tenantId, runRef, broadcastRef: pack.broadcastRef }, LOG_MSG);
    const had = await getRun(runRef);
    if (!had) await ensureRun({ ...base, state: "failed", stopCode: "broadcast_session_lost" });
    else if (!FINAL_RUN_STATES.includes(had.state)) {
      // chạy tiếp sau restart mà số chưa lên: tạm dừng có lý do (chủ bấm Tiếp khi số chạy lại), không đốt danh sách
      await setRunControl(runRef, "pause");
      await updateRun(runRef, { state: "paused", stopCode: "broadcast_session_lost" });
    }
    return { jobId: had?.jobId ?? "", runRef, counts: had?.counts ?? emptyCounts, stoppedEarly: "account_not_running" };
  }

  const { run } = await ensureRun(base);
  if (FINAL_RUN_STATES.includes(run.state)) return { jobId: run.jobId, runRef, counts: run.counts, stoppedEarly: "" };
  if (run.control === "pause") return { jobId: run.jobId, runRef, counts: run.counts, stoppedEarly: "paused" };
  if (active.has(runRef)) return { jobId: run.jobId, runRef, counts: run.counts, stoppedEarly: "busy" };
  active.add(runRef);
  try {
    return await runLoop(input, deps, api, run, now);
  } catch (err) {
    // [2026-10-28 07:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B4 - lỗi bất ngờ giữa vòng (DB, ghi bước…): KHÔNG để dòng run kẹt "running"
    // mãi với lease treo. Tạm dừng có mã (chủ bấm Tiếp được; bước đã ok không gửi lại), nhả lease, rồi ném tiếp cho nơi gọi ghi log.
    await parkAfterCrash(tenantId, runRef);
    throw err;
  } finally {
    active.delete(runRef);
  }
}

async function parkAfterCrash(tenant: number, runRef: string): Promise<void> {
  try {
    const cur = await getRun(runRef);
    if (!cur || FINAL_RUN_STATES.includes(cur.state)) return;
    await setRunControl(runRef, "pause");
    await updateRun(runRef, { state: "paused", stopCode: "broadcast_internal_error" });
    if (cur.jobId) await moveJob(tenant, cur.jobId, "queued").catch(() => undefined);
    log.error({ event: "stop", why: "broadcast_internal_error", tenantId: tenant, runRef }, LOG_MSG);
  } catch {
    // chính việc dọn cũng hỏng: boot sau sẽ gặp lại dòng này (queued/running + control run) và chạy tiếp
  }
}

async function runLoop(input: RunBroadcastInput, deps: RunBroadcastDeps, api: API, run0: BroadcastRun, now: Date): Promise<RunBroadcastOutcome> {
  const { tenantId } = input;
  const pack = run0.pack ?? input.pack;
  const runRef = run0.runRef;
  const total = pack.recipients.length;
  const worker = `broadcast:${runRef}`;

  const skill = { id: BROADCAST_EXECUTOR, version: 1, hash: "builtin" };
  const contract = {
    contract: JOB_CONTRACT,
    job_id: newJobId(),
    idempotency_key: jobIdempotencyKey(tenantId, input.ownerUserRef, skill.id, skill.version, runRef),
    tenant_ref: `t_${tenantId}`,
    owner_user_ref: input.ownerUserRef,
    actor: { type: "user" as const, ref: input.ownerUserRef },
    origin: { surface: "web_editor" as const, account_id: pack.accountId, turn_id: "" },
    skill,
    // tham chiếu + đếm thôi, KHÔNG tên/nội dung (R-JOB-6)
    inputs: { broadcast_ref: pack.broadcastRef, rev: pack.rev, recipient_count: total, run_ref: runRef },
    execution_policy: { allowed_executors: [BROADCAST_EXECUTOR], approvals: [], deadline_s: 900 },
    acceptance: [] as { step: string; need: string }[], // tự tính trạng thái cuối bằng đếm thật, xem docblock đầu file
  };
  const steps = pack.recipients.map((_, i) => ({ step_id: stepIdOf(i), executor_id: BROADCAST_EXECUTOR, side_effect: "send" }));
  const made = await createJob(tenantId, contract, steps);
  if (!made.ok) throw new Error(`Không tạo được job thông báo hàng loạt: ${made.message}`);
  const jobId = made.job.job_id;
  if (made.created) {
    await emitJobEvent(tenantId, jobId, await nextSeq(tenantId, jobId), "requested");
  }
  if (!(await claimLease(tenantId, jobId, worker))) {
    // một tiến trình khác còn giữ lease sống - không chạy song song
    return { jobId, runRef, counts: run0.counts, stoppedEarly: "busy" };
  }
  await updateRun(runRef, { jobId, state: "running", started: true, stopCode: "" });
  const run: BroadcastRun = { ...run0, jobId, pack };

  let ok = 0;
  let failed = 0;
  let skipped = 0;
  let consecutiveBlocked = 0;
  let stoppedEarly: RunBroadcastOutcome["stoppedEarly"] = "";
  const counts = (): BroadcastCounts => ({ total, ok, failed, skipped, pending: total - ok - failed - skipped });

  const priorRows = await getSteps(jobId);
  const prior = new Map(priorRows.map((s) => [s.step_id, s.status] as const));
  // "lần đầu" = chưa từng bắt đầu (started_at rỗng): tạm dừng khi chưa gửi ai rồi Tiếp KHÔNG được báo "Bắt đầu gửi" lần hai
  const fresh = run0.startedAt === null && priorRows.every((s) => s.status === "pending");
  if (fresh) {
    log.info({ event: "start", tenantId, runRef, broadcastRef: pack.broadcastRef, total }, LOG_MSG);
    await deps.notify(api, run, "start", counts(), Math.ceil(etaSeconds(pack.accountId, total) / 60));
  } else {
    log.info({ event: "resume", tenantId, runRef, broadcastRef: pack.broadcastRef }, LOG_MSG);
  }

  // tải tệp MỘT LẦN cho cả lần chạy (B7), không tải lại mỗi người nhận
  const files = await Promise.all(
    pack.attachments.map(async (att) => {
      try {
        return { fileName: att.name, data: await deps.downloadAttachment(att) };
      } catch (err) {
        log.warn({ jobId, runRef, err: err instanceof Error ? err.message : String(err) }, "Không tải được tệp đính kèm thông báo - lần chạy dừng trước khi gửi ai (không gửi chữ thiếu tệp)");
        return null;
      }
    }),
  );
  if (files.some((f) => f === null)) {
    for (let j = 0; j < total; j++) {
      const st = prior.get(stepIdOf(j));
      if (st === "completed_verified") ok++;
      else if (st === "skipped") skipped++;
      else {
        await setStep(jobId, stepIdOf(j), "failed", [], { error_code: "broadcast_attachment_failed" });
        failed++;
      }
    }
    return finish(input, deps, api, run, "attachment_failed", "broadcast_attachment_failed", counts());
  }
  const okFiles = files as { fileName: string; data: Buffer }[];
  const member = await deps.membership(pack.accountId);

  let decidedSinceEvent = 0;
  let lastEventMs = deps.nowMs();
  const progress = async (force = false) => {
    await updateRun(runRef, { counts: counts() });
    decidedSinceEvent++;
    if (force || decidedSinceEvent >= PROGRESS_EVERY_STEPS || deps.nowMs() - lastEventMs >= PROGRESS_EVERY_MS) {
      decidedSinceEvent = 0;
      lastEventMs = deps.nowMs();
      await emitJobEvent(tenantId, jobId, await nextSeq(tenantId, jobId), "progressed");
      log.info({ event: "progress", tenantId, runRef, ...counts() }, LOG_MSG);
    }
  };

  // Bước đã quyết xong ở lần gọi TRƯỚC (completed_verified/failed/skipped) chỉ được ĐẾM LẠI, không gửi lại. "Gửi lại các nhóm lỗi" là
  // một lần chạy MỚI (run_ref khác), không phải gọi lại hàm này.
  let i = 0;
  let sentAny = false;
  for (; i < total; i++) {
    const recipient = pack.recipients[i]!;
    const stepId = stepIdOf(i);
    const before = prior.get(stepId);
    if (before === "completed_verified") {
      ok++;
      continue;
    }
    if (before === "failed" || before === "skipped") {
      if (before === "failed") failed++;
      else skipped++;
      continue;
    }
    let attemptNo = 1;
    if (before === "unknown" || before === "running") {
      // restart giữa lúc gửi (90 §5): bot đã có tin vào thread từ lúc bắt đầu bước ⇒ coi như đã gửi, KHÔNG gửi lại
      const at = await getDb().get<{ started_at: string; attempt_no: number }>("SELECT started_at, attempt_no FROM assistant_job_attempts WHERE job_id = ? AND step_id = ? ORDER BY attempt_no DESC LIMIT 1", [jobId, stepId]);
      if (at && (await deps.sentSince(pack.accountId, recipient.threadId, at.started_at))) {
        ok++;
        await setStep(jobId, stepId, "completed_verified", [{ id: `evi_${stepId}`, kind: "send_receipt", ref: `receipt:${jobId}:${stepId}`.slice(0, 300), method: "read_back", verified_at: new Date().toISOString() }]);
        await progress();
        continue;
      }
      attemptNo = (at?.attempt_no ?? 0) + 1;
    }

    const control = await readRunControl(runRef);
    if (control === "pause") {
      stoppedEarly = "paused";
      break;
    }
    if (control === "cancel") {
      stoppedEarly = "cancelled";
      break;
    }
    await renewLease(tenantId, jobId, worker);

    if ((await member(recipient.threadId, recipient.kind)) === false) {
      await setStep(jobId, stepId, "skipped", [], { error_code: "broadcast_not_member" });
      skipped++;
      await progress();
      continue;
    }

    if (sentAny) await deps.delay(deps.randomGapMs(pack.accountId));
    sentAny = true;
    await beginAttempt(jobId, stepId, attemptNo);
    const text = fillBroadcastVariant(pickVariant(pack.variants, i), recipient);
    const r = await deps.deliver({
      accountId: pack.accountId,
      api,
      threadId: recipient.threadId,
      threadType: recipient.kind === "group" ? 1 : 0,
      text,
      traceRef: `${jobId}:${stepId}`,
      now,
      purpose: "broadcast",
      ...(okFiles.length > 0 ? { files: okFiles } : {}),
    });
    const key = `${jobId}:${stepId}:${attemptNo}`;
    if (r.ok) {
      ok++;
      consecutiveBlocked = 0;
      // "receipt:" nằm trong TYPED_ID_RE (job-contracts.ts) - tránh evidenceProblems() đọc nhầm số ngẫu nhiên trong jobId/stepId thành số điện thoại thô
      await setStep(jobId, stepId, "completed_verified", [{ id: `evi_${stepId}`, kind: "send_receipt", ref: `receipt:${jobId}:${stepId}`.slice(0, 300), method: "provider_ack", verified_at: now.toISOString() }]);
      await finishAttempt(key, { status: "ok" });
      await progress();
      continue;
    }
    if (r.block === "account_not_running") {
      // số rớt phiên GIỮA lần chạy: bước này về lại `pending`, cả lần chạy tạm dừng (Tiếp được khi số chạy lại), không đốt danh sách
      await finishAttempt(key, { status: "failed", error_code: "broadcast_session_lost" });
      await setStep(jobId, stepId, "pending");
      stoppedEarly = "account_not_running";
      break;
    }
    const cls = classifyBlock(r.block);
    await finishAttempt(key, { status: cls.status === "skipped" ? "unknown" : "failed", error_code: cls.code });
    await setStep(jobId, stepId, cls.status, [], { error_code: cls.code });
    if (cls.status === "failed") {
      failed++;
      if (cls.circuit) consecutiveBlocked++;
    } else {
      skipped++;
    }
    await progress();
    if (r.block === "account_cap") {
      // chạm mức mặc định/ngày (D146-00: chỉnh được, không phải lệnh cấm) - phần còn lại nói thật, chờ sang hôm sau
      stoppedEarly = "daily_cap";
      break;
    }
    if (consecutiveBlocked >= deps.maxConsecutiveBlocked) {
      stoppedEarly = "circuit_open";
      break;
    }
  }

  if (stoppedEarly === "paused" || stoppedEarly === "account_not_running") {
    // bước còn lại GIỮ `pending`; job về `queued` (nhả lease) - Tiếp = chạy lại hàm này trên cùng run_ref
    await moveJob(tenantId, jobId, "queued");
    const why = stoppedEarly === "paused" ? "" : "broadcast_session_lost";
    if (stoppedEarly === "account_not_running") await setRunControl(runRef, "pause");
    await updateRun(runRef, { state: "paused", stopCode: why, counts: counts() });
    await emitJobEvent(tenantId, jobId, await nextSeq(tenantId, jobId), "progressed");
    log.info({ event: "pause", tenantId, runRef, why, ...counts() }, LOG_MSG);
    // bấm Tiếp đúng lúc vòng đang chốt tạm dừng: controlBroadcastRun thấy `active` nên KHÔNG khởi động lại ⇒ không ai chạy tiếp.
    // Đọc lại cờ sau khi đã ghi "paused"; cờ đã về "run" ⇒ xếp lại vào hàng của số (chạy sau khi vòng này nhả `active`).
    if (stoppedEarly === "paused" && (await readRunControl(runRef)) === "run") {
      await updateRun(runRef, { state: "queued", stopCode: "" });
      void startBroadcastInBackground(inputOfRun({ ...run, pack }), {});
    }
    return { jobId, runRef, counts: counts(), stoppedEarly };
  }

  // phần CHƯA TỚI (dừng sớm) - đánh dấu rõ ràng, không để lửng ở "pending" mãi (90 §4: huỷ/dừng ⇒ skipped có lý do)
  if (stoppedEarly) {
    const remainingCode = stoppedEarly === "daily_cap" ? "broadcast_daily_cap" : stoppedEarly === "cancelled" ? "broadcast_cancelled" : "broadcast_rate_limited";
    const from = stoppedEarly === "cancelled" ? i : i + 1;
    for (let j = from; j < total; j++) {
      const st = prior.get(stepIdOf(j));
      if (j > i && (st === "completed_verified" || st === "failed" || st === "skipped")) {
        if (st === "completed_verified") ok++;
        else if (st === "failed") failed++;
        else skipped++;
        continue;
      }
      await setStep(jobId, stepIdOf(j), "skipped", [], { error_code: remainingCode });
      skipped++;
    }
    return finish(input, deps, api, run, stoppedEarly, remainingCode, counts());
  }
  return finish(input, deps, api, run, "", "", counts());
}

/** chốt job + dòng run + sự kiện + tin báo chủ */
async function finish(
  input: RunBroadcastInput,
  deps: RunBroadcastDeps,
  api: API,
  run: BroadcastRun,
  stoppedEarly: RunBroadcastOutcome["stoppedEarly"],
  stopCode: string,
  c: BroadcastCounts,
): Promise<RunBroadcastOutcome> {
  const { tenantId } = input;
  // completed_verified/completed_partial đòi CÓ ít nhất một người nhận thật sự nhận được; 0 người nhận (dù toàn "bỏ qua"
  // chứ không hẳn "lỗi") vẫn là job KHÔNG đạt mục đích của nó ⇒ failed (claimLease đã đặt job ở "running")
  const finalStatus = c.ok > 0 ? (c.failed > 0 || c.skipped > 0 ? "completed_partial" : "completed_verified") : "failed";
  const failureCode = stopCode || (finalStatus === "failed" ? "broadcast_rate_limited" : "");
  await moveJob(tenantId, run.jobId, finalStatus, failureCode);
  const state: BroadcastRunState = stoppedEarly === "cancelled" ? "cancelled" : runStateOfJob(finalStatus);
  await updateRun(run.runRef, { state, stopCode, counts: c, ended: true });
  await emitJobEvent(tenantId, run.jobId, await nextSeq(tenantId, run.jobId), "completed");
  log.info({ event: stoppedEarly ? "stop" : "done", tenantId, runRef: run.runRef, broadcastRef: run.broadcastRef, why: stopCode, ...c }, LOG_MSG);
  if (stoppedEarly !== "cancelled") await deps.notify(api, { ...run, stopCode }, stoppedEarly ? "stopped" : "done", c, 0);
  return { jobId: run.jobId, runRef: run.runRef, counts: c, stoppedEarly };
}

// ─── [2026-10-28 06:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B6/B8 — chạy nền, điều khiển, gửi lại lỗi, chạy tiếp sau restart ───

/** mỗi số một hàng: lần chạy sau chờ lần trước xong (90 §3) */
const queues = new Map<string, Promise<unknown>>();

/** Đưa một lần chạy vào hàng của số, KHÔNG chờ (ack thư / route trả ngay). Không bao giờ ném. */
export function startBroadcastInBackground(input: RunBroadcastInput, overrides: Partial<RunBroadcastDeps> = {}): Promise<RunBroadcastOutcome | null> {
  const acc = input.pack.accountId;
  const prev = queues.get(acc) ?? Promise.resolve();
  const next = prev
    .catch(() => undefined)
    .then(() => runBroadcastNow(input, overrides))
    .catch((err) => {
      log.error({ event: "stop", why: "error", runRef: input.runRef, err: err instanceof Error ? err.message : String(err) }, LOG_MSG);
      return null;
    });
  queues.set(acc, next);
  void next.finally(() => {
    if (queues.get(acc) === next) queues.delete(acc);
  });
  return next;
}

export type ControlOp = "pause" | "resume" | "cancel" | "retry_failed";
export type ControlOutcome = { ok: true; run: BroadcastRun; newRunRef?: string } | { ok: false; code: "not_found" | "invalid_state"; message: string };

/** Điều khiển một lần chạy (site ⇒ Hub ⇒ route, doc 21 §5). Runner đọc cờ trước mỗi lần gửi ⇒ dừng sau tối đa 1 lần gửi đang bay. */
export async function controlBroadcastRun(runRef: string, op: ControlOp, overrides: Partial<RunBroadcastDeps> = {}): Promise<ControlOutcome> {
  const run = await getRun(runRef);
  if (!run) return { ok: false, code: "not_found", message: "Không có lần chạy này" };
  const final = FINAL_RUN_STATES.includes(run.state);
  if (op === "retry_failed") {
    if (!final) return { ok: false, code: "invalid_state", message: "Lần chạy chưa xong - chờ xong rồi mới gửi lại phần lỗi" };
    const sub = await retryPackOf(run);
    if (!sub) return { ok: false, code: "invalid_state", message: "Không còn người nhận lỗi tạm nào để gửi lại" };
    const newRunRef = adHocRunRef(run.broadcastRef, `retry:${runRef}:${Date.now()}`);
    void startBroadcastInBackground({ tenantId: run.tenantId, ownerUserRef: run.ownerUserRef, pack: sub, runRef: newRunRef, origin: "retry", reportThreadId: run.reportThreadId }, overrides);
    return { ok: true, run, newRunRef };
  }
  if (final) return { ok: false, code: "invalid_state", message: "Lần chạy đã xong" };
  if (op === "pause") {
    await setRunControl(runRef, "pause");
    // chưa có vòng gửi nào đang chạy (đang xếp hàng) ⇒ đổi trạng thái ngay
    if (!active.has(runRef)) await updateRun(runRef, { state: "paused" });
  } else if (op === "resume") {
    await setRunControl(runRef, "run");
    if (!active.has(runRef) && run.pack) {
      await updateRun(runRef, { state: "queued", stopCode: "" });
      log.info({ event: "resume", tenantId: run.tenantId, runRef }, LOG_MSG);
      void startBroadcastInBackground(inputOfRun(run), overrides);
    }
  } else {
    await setRunControl(runRef, "cancel");
    // đang tạm dừng / xếp hàng ⇒ không có vòng nào đọc cờ: chạy vòng để chốt phần còn lại `broadcast_cancelled`
    if (!active.has(runRef) && run.pack) void startBroadcastInBackground(inputOfRun(run), overrides);
  }
  return { ok: true, run: (await getRun(runRef))! };
}

function inputOfRun(run: BroadcastRun): RunBroadcastInput {
  return { tenantId: run.tenantId, ownerUserRef: run.ownerUserRef, pack: run.pack!, runRef: run.runRef, origin: run.origin, scheduledFor: run.scheduledFor, reportThreadId: run.reportThreadId };
}

/** gói con chỉ gồm người nhận lỗi TẠM của một lần chạy đã xong (không not_member / thread_gone / cancelled) */
async function retryPackOf(run: BroadcastRun): Promise<BroadcastPack | null> {
  if (!run.pack || !run.jobId) return null;
  const steps = await getSteps(run.jobId);
  const keep = new Set(steps.filter((s) => (s.status === "failed" || s.status === "skipped") && RETRYABLE_CODES.has(s.error_code)).map((s) => s.step_id));
  const recipients = run.pack.recipients.filter((_, i) => keep.has(stepIdOf(i)));
  return recipients.length ? { ...run.pack, recipients } : null;
}

/** Boot: lần chạy dở (đang chạy / đã bấm Tiếp) ⇒ chạy tiếp; bước đã ok không gửi lại (đếm lại từ sổ bước). Không bao giờ ném. */
export async function resumeBroadcastRuns(overrides: Partial<RunBroadcastDeps> = {}): Promise<number> {
  try {
    const runs = (await listResumableRuns()).filter((r) => r.pack && !active.has(r.runRef));
    for (const r of runs) void startBroadcastInBackground(inputOfRun(r), overrides);
    if (runs.length) log.warn({ event: "resume", n: runs.length }, LOG_MSG);
    return runs.length;
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, "Không chạy tiếp được thông báo nhóm dở dang");
    return 0;
  }
}

/** ETA còn lại của một lần chạy (giây) - route dùng */
export function broadcastEtaSeconds(run: Pick<BroadcastRun, "accountId" | "counts" | "state">): number {
  return run.state === "running" || run.state === "queued" ? etaSeconds(run.accountId, run.counts.pending) : 0;
}
