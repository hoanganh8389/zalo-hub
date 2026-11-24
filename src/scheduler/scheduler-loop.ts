/**
 * Vòng tick: quét job đến hạn -> kiểm PRE-FLIGHT (account/thread + trần ngày,
 * rẻ, không đụng LLM nếu chặn) -> quyết định run/run-late/skip-forward ->
 * clear-before-dispatch -> dispatch KHÔNG AWAIT.
 *
 * "Không await dispatch trong tick" là luật cứng nhất ở đây (goclaw học bằng
 * máu: `wg.Wait()` trong vòng lặp làm đứng cả scheduler) - một job agent có thể
 * chạy vài phút, chặn tick kế là chặn MỌI thread khác. Các bước sổ sách (đọc
 * job, ghi next_run_at) là I/O DB ngắn nên await được - chỉ `runScheduledJob`
 * là không.
 *
 * KHÔNG bọc `runOnThreadChain` quanh cả `runScheduledJob` ở đây (khoá thread
 * chỉ giữ ĐÚNG lúc gửi thật, trong `deliverProactively`).
 */

import { botTimeZone, getTuning } from "../config/runtime-tuning-settings.js";
import { getDb } from "../db/index.js";
import { createLogger } from "../shared/logger.js";
import { resetDeliveryAttempts } from "./delivery-attempt-store.js";
import { finishRun, interruptStaleRuns, openRun } from "./job-run-log-store.js";
import { computeNextRun, decideDueAction } from "./next-run.js";
import { checkAccountAndThreadReady, checkProactiveDailyCap } from "./proactive-send-guard.js";
import { runScheduledJob } from "./run-scheduled-job.js";
import { concludeCapBlockedAtTick } from "./scheduled-job-cap-guard.js";
import { listDueJobs, markJobBlocked, purgeFinishedOnceJobs, scheduleOf, setNextRun, type ScheduledJob } from "./scheduled-job-store.js";
import { bizcityIsBroadcastAnchorJob } from "./job-publish-scenario.js";
import { bizcityProcessDueBroadcastJob } from "../broadcast/broadcast-schedule.js";

const log = createLogger("scheduler-loop");

let timer: NodeJS.Timeout | undefined;

/**
 * Phục hồi lời nhắc 'once' bị GIÀNH (`next_run_at = NULL` bởi
 * clear-before-dispatch) nhưng process bị giết TRƯỚC khi kịp `markRun`. Thiếu
 * bước này lời nhắc biến mất VĨNH VIỄN (`listDueJobs` lọc `next_run_at IS NOT NULL`).
 * Mặt trái CÓ CHỦ ĐÍCH: cửa sổ mili-giây "đã gửi nhưng chưa markRun" có thể gửi
 * trùng lần 2 lúc boot - đổi lấy việc xoá được cửa sổ MẤT lời nhắc.
 */
async function reviveClaimedOnce(): Promise<number> {
  return (
    await getDb().run(
      `UPDATE scheduled_jobs SET next_run_at = run_at
       WHERE enabled = 1 AND next_run_at IS NULL AND schedule_kind = 'once'
         AND run_at IS NOT NULL AND (max_runs IS NULL OR run_count < max_runs)`,
    )
  ).changes;
}

/** Gọi sau `startAllAccounts()` lúc boot. An toàn khi gọi lại (no-op nếu đã chạy). */
export async function startScheduler(): Promise<void> {
  if (!getTuning("SCHEDULER_ENABLED")) {
    log.info("SCHEDULER_ENABLED=false - không đăng ký vòng tick, job vẫn nằm nguyên trong DB");
    return;
  }
  if (timer) return; // đã chạy rồi - gọi 2 lần không được nhân đôi vòng tick

  const interrupted = await interruptStaleRuns();
  if (interrupted > 0) {
    log.warn({ interrupted }, "Đánh dấu các lượt job dở dang từ lần chạy trước là 'interrupted'");
  }

  const revived = await reviveClaimedOnce();
  if (revived > 0) {
    log.warn(
      { revived },
      "Phục hồi next_run_at cho lời nhắc 'once' bị giành (clear-before-dispatch) nhưng process bị giết trước khi kịp chạy xong",
    );
  }

  // Chạy NGAY, không đợi hết SCHEDULER_TICK_MS đầu tiên - job quá hạn được xử
  // lý liền qua đúng cơ chế grace/skip-forward vẫn dùng mỗi tick.
  void runSchedulerTick();
  timer = setInterval(() => void runSchedulerTick(), getTuning("SCHEDULER_TICK_MS"));
  timer.unref();
  log.info({ tickMs: getTuning("SCHEDULER_TICK_MS") }, "Scheduler đã khởi động");
}

/** Gọi trong `shutdown()`. An toàn khi gọi dù chưa từng start. */
export function stopScheduler(): void {
  if (!timer) return;
  clearInterval(timer);
  timer = undefined;
}

/** Tick đang chạy dở - chặn hai tick chồng nhau khi DB chậm (MySQL) */
let tickDangChay = false;

/** PHASE-0.91 SP-C: dọn lịch "một lần" đã xong - tối đa mỗi giờ một lần, trong chính vòng tick */
const PURGE_EVERY_MS = 3600_000;
let lastPurgeMs = 0;

export async function maybePurgeFinished(now: Date): Promise<number> {
  if (now.getTime() - lastPurgeMs < PURGE_EVERY_MS) return 0;
  lastPurgeMs = now.getTime();
  const days = getTuning("SCHEDULER_DONE_RETENTION_DAYS");
  const n = await purgeFinishedOnceJobs(new Date(now.getTime() - days * 86_400_000).toISOString());
  if (n > 0) log.info({ purged: n, days }, "Đã dọn lịch 'một lần' đã xong");
  return n;
}

/** Test seam: cho lần dọn kế chạy ngay */
export function resetPurgeClockForTest(): void {
  lastPurgeMs = 0;
}

/**
 * 1 lần quét job đến hạn. Export riêng (không chỉ gọi được qua `setInterval`)
 * để test gọi trực tiếp, không phải chờ timer thật.
 */
export async function runSchedulerTick(now: Date = new Date()): Promise<void> {
  // Đọc lại MỖI tick: SCHEDULER_ENABLED là tham số chỉnh-nóng.
  if (!getTuning("SCHEDULER_ENABLED")) return;
  if (tickDangChay) return;
  tickDangChay = true;

  // Một job hỏng không được giết vòng lặp - bọc TOÀN BỘ tick.
  try {
    const due = await listDueJobs(now.toISOString());
    pruneStaleReasons(due);
    for (const job of due) {
      await processDueJob(job, now);
    }
    await maybePurgeFinished(now);
    // [2026-10-11 09:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P11 — a long deep research says it is still working (≤ 2 messages, Q99-2);
    // dynamic import: harness-deliver reaches back into scheduler modules. Never blocks the tick.
    void import("../harness/harness-deliver.js").then((m) => m.harnessHeartbeatTick(now.getTime())).catch(() => {});
    // [2026-10-12 12:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P27 — MPR deep research (site job) now has a cell ledger ⇒ same ≤ 2 heartbeats + "lost" at 30 min
    void import("../agent/deep-job-store.js").then((m) => m.deepJobHeartbeatTick(now.getTime())).catch(() => {});
  } catch (err) {
    log.error({ err }, "Tick lỗi - vòng lặp vẫn tiếp tục ở lần kế");
  } finally {
    tickDangChay = false;
  }
}

/** Lý do chặn LẦN GẦN NHẤT mỗi job - chỉ log lại khi lý do ĐỔI, tránh spam mỗi 30s */
const lastPreflightReason = new Map<string, string>();

/** Job KHÔNG CÒN due (bị xoá, hoặc `next_run_at` đã đổi) thì bỏ dấu vết chặn cũ - tránh rò rỉ bộ nhớ */
function pruneStaleReasons(due: ScheduledJob[]): void {
  if (lastPreflightReason.size === 0) return;
  const dueIds = new Set(due.map((j) => j.id));
  for (const id of lastPreflightReason.keys()) {
    if (!dueIds.has(id)) lastPreflightReason.delete(id);
  }
}

async function processDueJob(job: ScheduledJob, now: Date): Promise<void> {
  try {
    // [2026-10-28 06:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B4 — dòng lịch thông báo nhóm: đường riêng (không preflight thread 1-1, không trần
    // tin chủ động, trễ > 2 h ⇒ bỏ lần đó). Hàm tự ghi next_run trước khi chạy và KHÔNG chờ vòng gửi.
    if (bizcityIsBroadcastAnchorJob(job)) {
      await bizcityProcessDueBroadcastJob(job, now);
      return;
    }
    // Kiểm phần RẺ (không tốn LLM) TRƯỚC clear-before-dispatch. Chặn ở đây thì
    // KHÔNG đụng next_run_at/run_count/enabled - tick sau tự thử lại.
    const preflight = await checkAccountAndThreadReady(job.accountId, job.threadId);
    if (!preflight.ok) {
      if (lastPreflightReason.get(job.id) !== preflight.reason) {
        lastPreflightReason.set(job.id, preflight.reason);
        log.warn({ jobId: job.id, reason: preflight.reason }, "Job chưa dispatch được - tick sau thử lại");
        await markJobBlocked(job.id, preflight.reason);
        // KHÔNG PHẢI vì gửi hỏng - đường chặn phổ biến nhất trong sản xuất
        await resetDeliveryAttempts(job.id);
      }
      return;
    }
    lastPreflightReason.delete(job.id);

    const schedule = scheduleOf(job, botTimeZone());
    // 'once' dùng `run_at` (mốc GỐC) để tính độ trễ + nhãn "nhắc trễ".
    const scheduledFor = schedule.kind === "once" ? job.runAt! : job.nextRunAt!;
    const action = decideDueAction(
      { schedule, nextRunAt: new Date(scheduledFor), onceGraceMinutes: getTuning("SCHEDULER_ONCE_GRACE_MINUTES") },
      now,
    );

    // Clear-before-dispatch: ghi next_run_at MỚI trước khi dispatch.
    const nextRunAt = schedule.kind === "once" ? null : computeNextRun(schedule, new Date(scheduledFor), now);
    await setNextRun(job.id, nextRunAt);

    if (action === "skip-forward") {
      const runId = await openRun(job.id);
      await finishRun(runId, {
        status: "skipped",
        detail: "Bỏ lượt vì đã trễ quá cửa sổ grace - dời sang lần kế tiếp.",
      });
      log.info({ jobId: job.id, nextRunAt }, "Job trễ quá grace - bỏ lượt, dời lịch");
      await resetDeliveryAttempts(job.id);
      return;
    }

    // Lọc SỚM trần ngày TRƯỚC dispatch - THUẦN ĐỌC, không giữ chỗ.
    const timeZone = job.timezone || botTimeZone();
    const cap = await checkProactiveDailyCap(job.accountId, job.threadId, timeZone, now);
    if (!cap.ok) {
      void concludeCapBlockedAtTick(job, cap.reason, cap.notifyCapHitOnce, timeZone, now);
      return;
    }

    // KHÔNG await: đúng luật cứng nhất của cả vòng tick (xem doc đầu file).
    void runScheduledJob(job, { late: action === "run-late", scheduledFor, now });
  } catch (err) {
    // 1 job hỏng không được giết tick - các job KHÁC trong CÙNG tick vẫn được xử lý
    log.error({ jobId: job.id, err }, "Lỗi xử lý 1 job đến hạn - bỏ qua job này, tick vẫn tiếp tục");
  }
}
