/**
 * Đếm số lần THỬ GỬI THẤT BẠI LIÊN TIẾP của 1 job - cột bền `delivery_attempts`
 * trên chính `scheduled_jobs`. Bền qua restart để khớp bất biến "một lời nhắc
 * chưa từng gửi được thì không bao giờ được coi là đã chạy" nhưng vẫn có ĐIỂM
 * DỪNG - thiếu cột này thì gửi hỏng liên tục sẽ lặp lại mãi mãi.
 */

import { getDb } from "../db/index.js";

/** Thử tối đa 3 lần trước khi tiêu suất chạy + ghi 'error' thật cho dashboard thấy */
export const MAX_DELIVERY_ATTEMPTS = 3;

/** Tăng bộ đếm rồi trả về giá trị MỚI - gọi mỗi lần 1 lượt CHƯA gửi được GÌ */
export async function incrementDeliveryAttempts(jobId: string): Promise<number> {
  await getDb().run("UPDATE scheduled_jobs SET delivery_attempts = delivery_attempts + 1 WHERE id = ?", [jobId]);
  const row = await getDb().get<{ delivery_attempts: number }>(
    "SELECT delivery_attempts FROM scheduled_jobs WHERE id = ?",
    [jobId],
  );
  return Number(row?.delivery_attempts ?? 0);
}

/** Đưa về 0 - gọi khi job vừa gửi được (dù chỉ 1 phần) hoặc vừa tiêu suất chạy */
export async function resetDeliveryAttempts(jobId: string): Promise<void> {
  await getDb().run("UPDATE scheduled_jobs SET delivery_attempts = 0 WHERE id = ?", [jobId]);
}
