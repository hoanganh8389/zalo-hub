// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-18 11:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3 (doc 80 §3.3) — hết 3 giờ gom mà chủ chưa "kết thúc họp" ⇒ MỘT tin nhắc trong chính chat đó.
//
// Dùng lịch nhắc có sẵn của cell (scheduled_jobs, kind "message", một lần) - không thêm vòng quét mới. Lịch mang đuôi `#<8 hex của phiên>`
// để kết thúc / huỷ / gom xoá đúng lịch của phiên đó. Chat đã đủ số lịch ⇒ không đặt (phiên vẫn kết thúc được trong 24 giờ).
// Scheduler nạp LƯỜI: scheduled-job-store → … → tool-catalog → meeting-tool → module này (vòng import khi nạp tĩnh).
import { botTimeZone, getTuning } from "../config/runtime-tuning-settings.js";
import { createLogger } from "../shared/logger.js";
import { MEETING_TTL_MIN, type MeetingSession } from "./meeting-store.js";

const log = createLogger("meeting-reminder");

/** đuôi tên lịch của một phiên (pure) */
export function meetingReminderSuffix(meetingId: string): string {
  return ` #${meetingId.replace(/^mtg_/, "").slice(0, 8)}`;
}

/** tên + nội dung tin nhắc (pure) */
export function meetingLapseJob(s: Pick<MeetingSession, "id" | "topic">): { name: string; payload: string } {
  const topic = s.topic || "không tên";
  const suffix = meetingReminderSuffix(s.id);
  return {
    name: `Kết thúc họp "${topic}"?`.slice(0, 80 - suffix.length) + suffix,
    payload: `Cuộc họp "${topic}" đã mở 3 giờ nên em ngừng gom tin. Boss nhắn "kết thúc họp" để em soạn biên bản nháp, hoặc "huỷ họp" nếu không cần.`,
  };
}

/** Đặt tin nhắc ở mốc hết giờ gom. true = đã đặt. Không throw. */
export async function scheduleMeetingLapse(s: Pick<MeetingSession, "id" | "topic" | "accountId" | "threadId">, who: { threadType: number; senderId: string }, now: Date): Promise<boolean> {
  try {
    const { checkThreadJobCap } = await import("../scheduler/scheduled-job-thread-cap.js");
    const cap = await checkThreadJobCap(s.accountId, s.threadId);
    if (!cap.ok) return false;
    const { parseSchedule } = await import("../scheduler/schedule-parser.js");
    const parsed = parseSchedule({ kind: "once", inMinutes: MEETING_TTL_MIN }, { timeZone: botTimeZone(), minIntervalMinutes: getTuning("SCHEDULER_MIN_INTERVAL_MINUTES"), now });
    if (!parsed.ok) return false;
    const { createJob } = await import("../scheduler/scheduled-job-store.js");
    const job = meetingLapseJob(s);
    await createJob({ accountId: s.accountId, threadId: s.threadId, threadType: who.threadType, name: job.name, kind: "message", payload: job.payload, schedule: parsed.schedule, createdBy: who.senderId, now });
    return true;
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Không đặt được tin nhắc hết giờ họp");
    return false;
  }
}

/** Xoá tin nhắc của phiên (kết thúc / huỷ / gom xong). Trả về số lịch đã xoá. Không throw. */
export async function clearMeetingLapse(accountId: string, threadId: string, meetingId: string): Promise<number> {
  try {
    const { deleteJob, listJobsForThread } = await import("../scheduler/scheduled-job-store.js");
    const suffix = meetingReminderSuffix(meetingId);
    let n = 0;
    for (const j of await listJobsForThread(accountId, threadId)) {
      if (j.kind === "message" && j.name.endsWith(suffix) && (await deleteJob(accountId, threadId, j.id))) n++;
    }
    return n;
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Không xoá được tin nhắc hết giờ họp");
    return 0;
  }
}
