/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B23 — phạm vi "tệp đang đọc" cho sổ cái token (60 §3, D140-16)
//
// Chuỗi đọc MỘT tệp bọc việc của nó trong `bizcityWithUsageSubject("TL-123", …)`. Mọi hàng sổ ghi bên trong phạm vi đó (llm · tool · activity,
// kể cả lời gọi cổng runOcr/runVision) mang `subject_ref` = tham chiếu của tệp — `appendLedgerRow` đọc `bizcityCurrentUsageSubject()` khi người
// gọi không nói rõ. Ngoài phạm vi ⇒ null (hàng như cũ, băm như cũ). Tham chiếu sai dạng ⇒ chỉ chạy `fn`, không gắn gì.
import { AsyncLocalStorage } from "node:async_hooks";

/** `TL-<id>` (dòng journal của tệp) hoặc `file:<msgId>` khi tệp chưa có TL */
export const USAGE_SUBJECT_RE = /^(TL-\d{1,12}|file:[A-Za-z0-9_.-]{1,64})$/;

const storage = new AsyncLocalStorage<{ subjectRef: string }>();

/** Chạy `fn` trong phạm vi tệp `subjectRef`; phạm vi lồng nhau ⇒ tệp trong cùng thắng */
export function bizcityWithUsageSubject<T>(subjectRef: string, fn: () => Promise<T>): Promise<T> {
  if (typeof subjectRef !== "string" || !USAGE_SUBJECT_RE.test(subjectRef)) return fn();
  return storage.run({ subjectRef }, fn);
}

/** Tham chiếu tệp của phạm vi đang chạy, ngoài phạm vi ⇒ null */
export function bizcityCurrentUsageSubject(): string | null {
  return storage.getStore()?.subjectRef ?? null;
}

/** Chuẩn hoá một tham chiếu tường minh: hợp lệ ⇒ giữ, còn lại ⇒ null */
export function bizcityUsageSubjectOf(v: unknown): string | null {
  return typeof v === "string" && USAGE_SUBJECT_RE.test(v) ? v : null;
}
