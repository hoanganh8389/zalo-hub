/**
 * 5 mã cảnh báo VẬN HÀNH phần cell (PHASE-0.85 §Z6, C85-6) - mỗi luật một hàm
 * THUẦN `(input) => AlertDraft | null`, không chạm DB/env. `evaluator.ts` gom
 * dữ liệu thật rồi gọi các hàm này; tách riêng để test không cần DB giả.
 *
 * `help_code` zh-usage-011..015 là mã MỚI, chưa có trong catalog R-ERROR-UX
 * trung tâm - ghi ở đây tạm, cần đăng ký chính thức khi có bảng catalog dùng
 * chung (không chặn merge lane này).
 *
 * `message`/`hint` KHÔNG bao giờ chứa tên nhà cung cấp nội bộ hay khoá (C85-6
 * §luật) - dùng tên việc cho tenant hiểu ("vẽ ảnh", "giọng nói"...).
 */

export type AlertSeverity = "info" | "warning" | "critical";

export type AlertDraft = {
  code: string;
  severity: AlertSeverity;
  /**
   * `tool` rỗng = cảnh báo không gắn riêng 1 tool. `account_id` chỉ có ở
   * `zh_account_disconnected` (gắn đúng MỘT số) - khớp fixture `s85/alerts.json`
   * (site dùng để dựng link "Xem số" + lọc theo số ở K1/K3).
   */
  scope: { tool?: string; account_id?: string };
  message: string;
  hint: string;
  helpCode: string;
};

/** Tên tiếng Việt cho tenant - KHÔNG dùng key kỹ thuật của tool trong câu cảnh báo */
const TOOL_LABEL: Record<string, string> = {
  create_image: "vẽ ảnh",
  create_voice: "tạo giọng nói",
  create_music: "tạo nhạc",
  create_video: "tạo video",
  stt: "phiên âm tin nhắn thoại",
  web_search: "tìm kiếm web",
  search_free: "tra cứu (Wikipedia/arXiv/GitHub...)",
  scrape_social_data: "cào dữ liệu mạng xã hội",
  read_image: "đọc ảnh",
};

function nhanTool(tool: string): string {
  return TOOL_LABEL[tool] ?? tool;
}

/** `zh_tool_quota_reached` - một tool hết `per_day` hôm nay (cell tự phát hiện lúc `checkQuota` chặn) */
export function ruleToolQuotaReached(input: { tool: string; hitToday: boolean }): AlertDraft | null {
  if (!input.hitToday) return null;
  const ten = nhanTool(input.tool);
  return {
    code: "zh_tool_quota_reached",
    severity: "warning",
    scope: { tool: input.tool },
    message: `Đã dùng hết hạn mức "${ten}" hôm nay.`,
    hint: "Chờ sang ngày mới, hoặc nâng gói để có hạn mức cao hơn.",
    helpCode: "zh-usage-011",
  };
}

/** `zh_tool_denied_by_plan` - khách hỏi tool gói không có ≥ 3 lần/ngày (gợi ý nâng gói) */
export function ruleToolDeniedByPlan(input: { tool: string; deniedCountToday: number }): AlertDraft | null {
  if (input.deniedCountToday < 3) return null;
  const ten = nhanTool(input.tool);
  return {
    code: "zh_tool_denied_by_plan",
    severity: "info",
    scope: { tool: input.tool },
    message: `Khách đã hỏi tính năng "${ten}" ${input.deniedCountToday} lần hôm nay nhưng gói hiện tại chưa có.`,
    hint: "Cân nhắc nâng gói nếu khách thường xuyên cần tính năng này.",
    helpCode: "zh-usage-012",
  };
}

/** `zh_account_disconnected` - số mất kết nối, cần quét QR lại; > 10 phút thì nghiêm trọng */
export function ruleAccountDisconnected(input: { accountId: string; downSinceMs: number | null; nowMs: number }): AlertDraft | null {
  if (input.downSinceMs === null) return null;
  const downMin = Math.floor((input.nowMs - input.downSinceMs) / 60_000);
  if (downMin < 2) return null;
  return {
    code: "zh_account_disconnected",
    severity: downMin > 10 ? "critical" : "warning",
    scope: { account_id: input.accountId },
    message: `Số ${input.accountId} mất kết nối ${downMin} phút, cần quét lại QR.`,
    hint: "Mở Channel Gateway để quét mã QR nối lại số này.",
    helpCode: "zh-usage-013",
  };
}

/** `zh_tool_error_rate_high` - ≥ 20% lỗi trên ≥ 10 lời gọi / 1 giờ cho một tool */
export function ruleToolErrorRateHigh(input: { tool: string; calls: number; errors: number }): AlertDraft | null {
  if (input.calls < 10) return null;
  const rate = input.errors / input.calls;
  if (rate < 0.2) return null;
  const ten = nhanTool(input.tool);
  return {
    code: "zh_tool_error_rate_high",
    severity: "warning",
    scope: { tool: input.tool },
    message: `Tính năng "${ten}" đang lỗi ${Math.round(rate * 100)}% trong 1 giờ qua (${input.errors}/${input.calls} lần).`,
    hint: "Thử lại sau ít phút - nếu còn lỗi, báo quản trị viên kiểm tra dịch vụ.",
    helpCode: "zh-usage-014",
  };
}

/** `zh_provider_degraded` - nhà cung cấp NỀN TẢNG của một tool không tới được (`providers/health`) */
export function ruleProviderDegraded(input: { tool: string; configured: boolean; reachable: boolean | null }): AlertDraft | null {
  if (!input.configured || input.reachable !== false) return null;
  const ten = nhanTool(input.tool);
  return {
    code: "zh_provider_degraded",
    severity: "warning",
    scope: { tool: input.tool },
    message: `Dịch vụ đứng sau "${ten}" đang không phản hồi được.`,
    hint: "Thường tự khôi phục sau ít phút - nếu kéo dài, báo quản trị viên.",
    helpCode: "zh-usage-015",
  };
}


// [2026-10-11 06:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B26 — 3 luật cảnh báo nghiên cứu sâu theo tenant (doc 95 O6). Cầu dao toàn máy chủ và
// việc kẹt là chuyện của ops cell (thẻ Tools → Harness + dọn tự động), không đẩy vào cảnh báo của tenant. help_code zh-harness-00x là mã mới.

/** `zh_harness_tenant_paused` - cầu dao tầng tenant đang ngắt (S101-B19) */
export function ruleHarnessTenantPaused(input: { pausedUntil: string | null }): AlertDraft | null {
  if (!input.pausedUntil) return null;
  return {
    code: "zh_harness_tenant_paused",
    severity: "warning",
    scope: { tool: "harness_job" },
    message: "Nghiên cứu sâu đang tạm dừng vì nhiều việc lỗi liên tiếp trong 1 giờ qua.",
    hint: "Thử lại sau ít phút với câu hỏi gọn hơn; nếu lặp lại, báo người vận hành xem lý do lỗi.",
    helpCode: "zh-harness-001",
  };
}

/** `zh_harness_cost_cap` - tenant đã dùng hết ngân sách nghiên cứu sâu trong ngày (S101-B18) */
export function ruleHarnessCostCap(input: { costTodayUsd: number; limitUsd: number }): AlertDraft | null {
  if (!(input.limitUsd > 0) || input.costTodayUsd < input.limitUsd) return null;
  return {
    code: "zh_harness_cost_cap",
    severity: "warning",
    scope: { tool: "harness_job" },
    message: "Đã dùng hết ngân sách nghiên cứu sâu hôm nay.",
    hint: "Chờ sang ngày mới, hoặc nâng gói để có ngân sách cao hơn.",
    helpCode: "zh-harness-002",
  };
}

/**
 * `zh_harness_partial_rate` - ≥ 50 % của tối đa 10 việc gần nhất chỉ xong một phần (cần ≥ 4 việc để khỏi báo nhầm). Dấu hiệu prompt/schema kết quả
 * lệch như lần chạy thật 2026-10-11 (ba việc liền `partial/schema_invalid`).
 */
export function ruleHarnessPartialRate(input: { recentStatuses: readonly string[] }): AlertDraft | null {
  const last = input.recentStatuses.slice(0, 10);
  if (last.length < 4) return null;
  const partial = last.filter((s) => s === "partial").length;
  if (partial * 2 < last.length) return null;
  return {
    code: "zh_harness_partial_rate",
    severity: "warning",
    scope: { tool: "harness_job" },
    message: `Nhiều việc nghiên cứu sâu gần đây chỉ xong một phần (${partial}/${last.length}).`,
    hint: "Báo người vận hành: mã lỗi từng việc hiện ở thẻ Harness của dashboard cell.",
    helpCode: "zh-harness-003",
  };
}
