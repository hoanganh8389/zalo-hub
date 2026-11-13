// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-28 06:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B7 — 2 tin Zalo cho chủ số mỗi lần chạy (doc 30 §6, D146-12): bắt đầu + xong/dừng.
// Gửi vào thread 1-1 của chủ trên CHÍNH số đang gửi, không tính trần gửi của số (tin nội bộ). Không bao giờ ném.
import type { API } from "zca-js";
import { botTimeZone } from "../config/runtime-tuning-settings.js";
import { deliverToThread } from "../outreach/deliver-to-thread.js";
import type { BroadcastCounts, BroadcastRun } from "./broadcast-run-store.js";

export type BroadcastNoticeKind = "start" | "done" | "stopped" | "skipped_late";

const STOP_WHY: Record<string, string> = {
  broadcast_rate_limited: "Zalo từ chối 3 lần liền",
  broadcast_daily_cap: "đã chạm mức gửi mặc định trong ngày của số",
  broadcast_session_lost: "số mất kết nối Zalo",
  broadcast_attachment_failed: "không tải được tệp đính kèm",
  broadcast_rev_mismatch: "nội dung đã sửa sau khi bật lịch",
  broadcast_cancelled: "đã huỷ phần còn lại",
  broadcast_disabled: "tính năng thông báo nhóm đang tắt cho số này",
};

function nhanNguoiNhan(run: Pick<BroadcastRun, "pack">): string {
  const r = run.pack?.recipients ?? [];
  const g = r.filter((x) => x.kind === "group").length;
  const u = r.length - g;
  return [g ? `${g} nhóm` : "", u ? `${u} khách` : ""].filter(Boolean).join(" và ") || "0 người nhận";
}

/** Câu chữ THUẦN (test đọc thẳng) - không UID, không nội dung tin */
export function broadcastNoticeText(kind: BroadcastNoticeKind, run: Pick<BroadcastRun, "pack" | "title" | "broadcastRef" | "scheduledFor" | "stopCode">, counts: BroadcastCounts, etaMinutes = 0): string {
  const ten = run.title || run.broadcastRef;
  if (kind === "start") return `📣 Bắt đầu gửi *${ten}* tới ${nhanNguoiNhan(run)}${etaMinutes > 0 ? ` (~${etaMinutes} phút)` : ""}. Muốn dừng nhắn: dừng ${run.broadcastRef} (tiếp / huỷ cũng vậy), hoặc vào trang Lịch thông báo.`;
  if (kind === "done") return `✅ Xong *${ten}*: ${counts.ok}/${counts.total}${counts.failed ? ` · ${counts.failed} lỗi` : ""}${counts.skipped ? ` · ${counts.skipped} bỏ qua` : ""}. Xem chi tiết ở trang Lịch thông báo.`;
  if (kind === "skipped_late") {
    const gio = run.scheduledFor ? new Date(run.scheduledFor).toLocaleString("vi-VN", { timeZone: botTimeZone(), hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" }) : "";
    return `⏰ Lần gửi *${ten}*${gio ? ` lúc ${gio}` : ""} bị lỡ quá 2 giờ (số không chạy lúc đó) - đã bỏ lần này, các lần sau vẫn theo lịch.`;
  }
  const why = STOP_WHY[run.stopCode] ?? "có lỗi";
  return `⚠️ Dừng *${ten}* ở ${counts.ok}/${counts.total}: ${why}${counts.skipped ? ` (${counts.skipped} người nhận chưa gửi)` : ""}. Muốn gửi tiếp phần chưa gửi, bấm "Gửi lại các nhóm lỗi" ở trang Lịch thông báo (đề xuất: chờ 30 phút rồi gửi lại).`;
}

export type NotifyDeps = { deliver: typeof deliverToThread };

export async function notifyBroadcastOwner(
  api: API | undefined,
  run: Pick<BroadcastRun, "pack" | "title" | "broadcastRef" | "scheduledFor" | "stopCode" | "reportThreadId" | "accountId" | "runRef">,
  kind: BroadcastNoticeKind,
  counts: BroadcastCounts,
  etaMinutes = 0,
  deps: NotifyDeps = { deliver: deliverToThread },
): Promise<void> {
  if (!api || !run.reportThreadId) return;
  try {
    await deps.deliver({
      accountId: run.accountId,
      api,
      threadId: run.reportThreadId,
      threadType: 0,
      text: broadcastNoticeText(kind, run, counts, etaMinutes),
      traceRef: `broadcast-${kind}:${run.runRef}`,
      now: new Date(),
      countAccountCap: false,
    });
  } catch {
    /* tin báo là phụ - không được làm hỏng lần chạy */
  }
}
