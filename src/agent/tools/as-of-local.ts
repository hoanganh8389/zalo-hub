/**
 * Bizcity Central Brain - mốc dữ liệu `as_of` kèm GIỜ ĐỊA PHƯƠNG cho model (R-TAA-8: model phải nêu thời điểm của dữ liệu).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 *
 * Lỗi thật 2026-10-11 (chat chủ số): site trả `as_of` UTC, cell chuyển nguyên chuỗi `2026-10-11T14:40:00Z` cho model; model lấy phần giờ và nói
 * "cập nhật lúc 14:40 theo giờ Việt Nam" trong khi lúc đó là 21:40 giờ Việt Nam. Sửa tại cell: GIỮ chuỗi gốc (kiểm chứng được, test cũ vẫn khớp) và
 * thêm bản đã quy đổi theo BOT_TIMEZONE đứng cạnh, để model có sẵn giờ đúng thay vì tự đổi.
 */
// [2026-10-11 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101 đánh giá chat thật — new file.

import { DateTime } from "luxon";
import { env } from "../../config/env.js";

/** `2026-10-11T14:40:00Z` ⇒ ` (21:40 11/10/2026 giờ Việt Nam)`; không phải mốc ISO hợp lệ (vd "không rõ", rỗng) ⇒ "". Không bao giờ ném. */
export function asOfLocalSuffix(iso: string | null | undefined, timeZone: string = env.BOT_TIMEZONE): string {
  const raw = (iso ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}T/.test(raw)) return "";
  const dt = DateTime.fromISO(raw, { setZone: true });
  if (!dt.isValid) return "";
  const local = dt.setZone(timeZone);
  if (!local.isValid) return "";
  return ` (${local.toFormat("HH:mm dd/MM/yyyy")} ${timeZone === "Asia/Ho_Chi_Minh" ? "giờ Việt Nam" : timeZone})`;
}

/** Chuỗi gốc + giờ địa phương: dùng ở mọi chỗ ghi `as_of ${...}` cho model. */
export function asOfWithLocal(iso: string | null | undefined, timeZone?: string): string {
  const raw = (iso ?? "").trim();
  return `${raw || "không rõ"}${asOfLocalSuffix(raw, timeZone)}`;
}
