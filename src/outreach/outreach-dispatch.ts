// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-17 12:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B6/B7/B10 — thực thi một nháp ĐÃ DUYỆT: gửi ngay (chữ / kèm file) hoặc đặt lịch.
import type { API } from "zca-js";
import { botTimeZone, getTuningForAccount } from "../config/runtime-tuning-settings.js";
import { loadStoredDocument } from "../conversation/media-store.js";
import { createJob } from "../scheduler/scheduled-job-store.js";
import { tryReserveProactiveSlot } from "../scheduler/proactive-send-counter-store.js";
import { dayKeyOf } from "../shared/zone-time.js";
import { ACCOUNT_OUTREACH_COUNTER, deliverToThread, type DeliverDeps } from "./deliver-to-thread.js";
import { withSignature } from "./outreach-signature.js";
import { getDraft, type OutreachDraft, type RecipientOutcome } from "./outreach-store.js";

/** Tiền tố `created_by` của job lịch do nháp gửi thay đặt - scheduler dùng để báo lại chủ sau khi gửi */
export const OUTREACH_JOB_CREATOR = "outreach:";

/** Nội dung THẬT người nhận thấy: body riêng (nếu có) hoặc body chung, rồi chữ ký */
export const bodyFor = (d: OutreachDraft, i: number): string => withSignature(d.recipients[i]?.body?.trim() || d.body, d.signature);

const at = () => new Date().toISOString();

/**
 * Gửi ngay: từng người một, qua `deliverToThread` (mọi lớp chặn). File đính kèm đọc MỘT lần từ kho chat chủ;
 * mất file (đã bị dọn theo MEDIA_RETENTION_DAYS) ⇒ không gửi ai, báo lý do - không âm thầm gửi tin thiếu file.
 */
export async function sendDraftNow(d: OutreachDraft, api: API, now: Date, deps?: DeliverDeps): Promise<RecipientOutcome[]> {
  let file: { fileName: string; data: Buffer } | undefined;
  if (d.attachment) {
    const data = loadStoredDocument(d.attachment.relPath);
    if (!data) {
      const reason = `File "${d.attachment.fileName}" không còn trong kho (đã quá hạn lưu) - gửi lại file cho em rồi soạn lại.`;
      return d.recipients.map((r) => ({ threadId: r.threadId, name: r.name, status: "blocked" as const, reason, at: at() }));
    }
    file = { fileName: d.attachment.fileName, data };
  }
  const out: RecipientOutcome[] = [];
  for (const [i, r] of d.recipients.entries()) {
    const res = await deliverToThread(
      { accountId: d.accountId, api, threadId: r.threadId, threadType: r.threadType, text: bodyFor(d, i), traceRef: `outreach:${d.id}:${i + 1}`, now, file },
      deps,
    );
    out.push(
      res.ok
        ? { threadId: r.threadId, name: r.name, status: "sent", at: at() }
        : { threadId: r.threadId, name: r.name, status: res.block === "send_failed" ? "failed" : "blocked", reason: res.reason, at: at() },
    );
  }
  return out;
}

/**
 * Hẹn giờ (SW3): mỗi người nhận = một job `once` kind `message` trên ĐÚNG cuộc trò chuyện của họ, nội dung đã duyệt + chữ ký,
 * 0 token lúc tới giờ. Đồng hồ là scheduler của cell (D-SCH-CELL-1), không có đồng hồ thứ hai.
 * Suất trần theo SỐ được giành NGAY lúc duyệt cho NGÀY sẽ gửi (theo múi giờ bot) - không thì chủ đặt 50 lịch rồi hôm đó bung ra 50 tin.
 * Trần theo cuộc trò chuyện + "số đang chạy" vẫn do đường gửi của scheduler kiểm lúc tới giờ.
 */
export async function scheduleDraft(d: OutreachDraft): Promise<RecipientOutcome[]> {
  const tz = botTimeZone();
  const dayKey = dayKeyOf(d.sendAt, tz);
  const max = getTuningForAccount(d.accountId, "OUTREACH_MAX_PER_DAY");
  const out: RecipientOutcome[] = [];
  for (const [i, r] of d.recipients.entries()) {
    if (!(await tryReserveProactiveSlot(d.accountId, ACCOUNT_OUTREACH_COUNTER, dayKey, max))) {
      out.push({ threadId: r.threadId, name: r.name, status: "blocked", reason: `Ngày ${dayKey} đã đủ trần ${max} tin gửi thay của số.`, at: at() });
      continue;
    }
    const job = await createJob({
      accountId: d.accountId,
      threadId: r.threadId,
      threadType: r.threadType,
      name: `Gửi thay: ${r.name}`.slice(0, 120),
      kind: "message",
      payload: bodyFor(d, i),
      schedule: { kind: "once", runAtUtc: d.sendAt },
      createdBy: `${OUTREACH_JOB_CREATOR}${d.id}`,
    });
    out.push({ threadId: r.threadId, name: r.name, status: "scheduled", at: at(), jobId: job.id });
  }
  return out;
}

/**
 * Gọi từ đường gửi của scheduler SAU khi một job gửi thay đã ra Zalo: nhắn riêng cho chủ "đã gửi …".
 * Không tính trần của số (tin nội bộ về chủ). Không bao giờ ném.
 */
export async function notifyOwnerScheduledSent(job: { createdBy: string; threadId: string; name: string }, api: API, now: Date): Promise<void> {
  try {
    if (!job.createdBy.startsWith(OUTREACH_JOB_CREATOR)) return;
    const d = await getDraft(job.createdBy.slice(OUTREACH_JOB_CREATOR.length));
    if (!d) return;
    const r = d.recipients.find((x) => x.threadId === job.threadId);
    const hhmm = now.toLocaleTimeString("vi-VN", { timeZone: botTimeZone(), hour: "2-digit", minute: "2-digit" });
    await deliverToThread({
      accountId: d.accountId,
      api,
      threadId: d.ownerThreadId,
      threadType: 0,
      text: `Đã gửi theo lịch cho ${r?.name ?? job.name} lúc ${hhmm} (mã nháp ${d.code}).`,
      traceRef: `outreach-done:${d.id}`,
      now,
      countAccountCap: false,
    });
  } catch {
    /* tin báo lại là phụ - không được làm hỏng việc chốt sổ của job */
  }
}
