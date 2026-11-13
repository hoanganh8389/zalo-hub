/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-15 09:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B10 — `job-points@1`: điểm hoàn thành của MỘT kết quả + điểm hiệu quả (doc 20 §5, §6; chủ duyệt D112-9, D112-11)
//
// THUẦN, bảng điểm là DỮ LIỆU có phiên bản: đổi điểm ⇒ tăng `JOB_POINTS_REV` + fixture `contracts/fixtures/s112/job-points.v1.json` (test khẳng định hai bên bằng nhau;
// runtime KHÔNG đọc thư mục contracts/). Việc đã tính giữ `points_rev` cũ ở `job_outcomes`.

export const JOB_POINTS_CONTRACT = "job-points@1";
export const JOB_POINTS_REV = "job-points@1:2026-10-17"; // [2026-10-17 01:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B3: + nhãn "trang", "landing"

/** Kết quả `reply`: khách được trả lời (trần 20 lượt / khách / ngày áp ở `buildActivityDay`) */
export const REPLY_POINTS = 1;
/** Kết quả `automation`: một lượt lịch / kịch bản chạy xong */
export const AUTOMATION_POINTS = 3;
/** Công cụ `task` mà nhãn không có trong bảng (vd MCP site khai `tool` không kèm nhãn) */
export const OTHER_TASK_POINTS = 2;

/** Điểm theo NHÃN việc (`activity_label` của công cụ, doc 10 §3) */
export const TASK_POINTS: Readonly<Record<string, number>> = {
  "nhắc việc": 2,
  "gửi tệp": 2,
  "bình chọn": 2,
  ảnh: 3,
  "tài liệu": 3,
  "bảng tính": 3,
  "bài trình chiếu": 3,
  "giọng nói": 3,
  video: 5,
  "video từ ảnh": 5,
  nhạc: 5,
  "lịch hẹn": 5,
  "đơn hàng": 10,
  trang: 3, // [2026-10-17 01:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B3 (Q118-6, như Q116-13): đăng một trang lên website
  landing: 3, // [2026-10-17 01:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B3 (Q118-6): dựng một landing page (bản nháp thành công)
};

export const taskPointsOf = (label: string): number => TASK_POINTS[label] ?? OTHER_TASK_POINTS;

/** Kết quả hỏng (việc hỏng) luôn 0 điểm — không có hàm, chỉ là luật: chỉ kết quả THÀNH CÔNG được gọi hàm tính điểm. */
export const FAILED_POINTS = 0;

/** Tối thiểu số việc xong trong 30 ngày để chấm hiệu quả (dưới ⇒ null: "chưa đủ việc để chấm") */
export const EFFICIENCY_MIN_JOBS = 20;

/** Hệ số trưởng thành từ điểm hiệu quả 0–20 (D112-11): 0,8 → 1,2; chưa chấm được ⇒ 1 (không thưởng, không phạt) */
export const maturityFactor = (efficiency: number | null): number => (efficiency === null ? 1 : Math.round((0.8 + 0.02 * efficiency) * 1000) / 1000);

/**
 * Điểm hiệu quả 0–20 (doc 20 §6): r = điểm / (token / 10 000); so với trung vị r của mọi số trên cell cùng kỳ.
 *   hiệu quả = clamp(10 + 5 × log2(r / trung vị), 0, 20)   — bằng trung vị = 10 · gấp đôi = 15 · gấp 4 = 20 · một nửa = 5
 * `null` khi ít hơn `EFFICIENCY_MIN_JOBS` việc xong, không có token, hoặc không có trung vị.
 */
export function efficiencyScore(i: { points: number; billedTokens: number; jobsDone: number; medianR: number | null }): number | null {
  if (i.jobsDone < EFFICIENCY_MIN_JOBS || i.billedTokens <= 0 || i.points <= 0 || !i.medianR || i.medianR <= 0) return null;
  const r = i.points / (i.billedTokens / 10_000);
  const score = 10 + 5 * Math.log2(r / i.medianR);
  return Math.round(Math.max(0, Math.min(20, score)) * 10) / 10;
}

/** r của một số trong kỳ (cho trung vị của cell); null khi không đủ việc / token */
export function ratioR(points: number, billedTokens: number, jobsDone: number): number | null {
  if (jobsDone < EFFICIENCY_MIN_JOBS || billedTokens <= 0 || points <= 0) return null;
  return points / (billedTokens / 10_000);
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}
