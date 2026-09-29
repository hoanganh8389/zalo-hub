import { createHourlyRateLimit } from "../shared/hourly-rate-limit.js";
import { getTuning } from "../config/runtime-tuning-settings.js";

/**
 * Trần số video mỗi thread được tạo trong 1 giờ.
 *
 * Cùng lý do image-rate-limit.ts/music-rate-limit.ts: tạo video tốn tiền thật
 * và tốn thời gian (có thể vài phút). Bot đọc tin người lạ nên đây là hàng
 * phòng thủ chính chống đốt quota - trần DÙNG CHUNG cho mọi agent theo THREAD,
 * dù mỗi agent tự cấu hình API key riêng.
 */

const limiter = createHourlyRateLimit({
  limit: () => getTuning("VIDEO_GEN_MAX_PER_HOUR"),
  buildReason: ({ used, limit, waitMinutes }) =>
    `Đã tạo ${used} video trong 1 giờ qua (trần ${limit}). Thử lại sau khoảng ${waitMinutes} phút.`,
});

export const checkVideoRateLimit = limiter.check;

/** Chỉ dùng cho test - xóa toàn bộ trạng thái đếm */
export const resetVideoRateLimit = limiter.reset;
