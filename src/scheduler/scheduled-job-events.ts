/**
 * Một điểm báo "job lịch hẹn vừa đổi" cho bên ngoài store (D-SCH-CELL-1, 2026-10-03: cell là chủ nhắc việc chat, lịch
 * website chỉ là bản soi qua MCP `booking.sync_job` - xem `scheduled-job-mirror.ts`).
 *
 * Tách riêng khỏi `scheduled-job-store.ts` để store không phải import tầng MCP/Hub: store chỉ `emitJobChange`, ai cần
 * thì `onJobChange`. Không có listener (test, cell chưa nối Hub) = không làm gì. Listener lỗi KHÔNG bao giờ làm hỏng
 * thao tác DB vừa xong - nuốt ở đây.
 */

import type { ScheduledJob } from "./scheduled-job-record.js";

export type JobChange =
  /** job còn trong bảng - đọc lại bản mới nhất theo id */
  | { kind: "upsert"; id: string }
  /**
   * job vừa bị xoá - mang theo bản chụp cuối cùng vì bảng không còn row. `reason: "purged"` = vòng dọn tự động xoá một
   * lịch "một lần" đã xong (PHASE-0.91 SP-C): lịch website giữ nguyên "đã xong", không chuyển sang huỷ.
   */
  | { kind: "deleted"; job: ScheduledJob; reason?: "user" | "purged" };

type Listener = (c: JobChange) => void;

let listener: Listener | null = null;

/** Một listener duy nhất (mirror); gọi lại = thay thế, `null` = gỡ */
export function onJobChange(l: Listener | null): void {
  listener = l;
}

export function emitJobChange(c: JobChange): void {
  if (!listener) return;
  try {
    listener(c);
  } catch {
    // listener tự log; thao tác DB của store đã xong và không được hỏng theo
  }
}
