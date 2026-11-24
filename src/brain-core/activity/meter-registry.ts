/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-15 03:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B3/B4 — `activity-meter@1`: kênh nào đo được gì, công cụ nào là "việc" (doc 10 §3, §4)
//
// Một chỗ cho mọi quyết định ĐO HOẠT ĐỘNG của cell — thuần, không DB, không mạng:
//   • METER_CHANNELS   mỗi nền tảng của sổ cái (`token_ledger.platform`) khai nhãn hiển thị + loại thread / sự kiện nó được phép trả + số trạng thái (gauge) nó báo được.
//   • threadKindOf / eventKindOf   chuẩn hoá một gợi ý của adapter về đúng từ vựng; không gợi ý ⇒ mặc định của nền tảng (KHÔNG đoán nhóm: nhóm phải do adapter nói rõ).
//   • activityClassOfTool          công cụ nào là `task` (việc có kết quả cho người dùng, A9). KHÔNG đoán theo tiền tố tên: một bảng tường minh + một biến môi trường mở rộng.
//
// Khác doc 10 §4 ở MỘT điểm: khai báo `meter` KHÔNG nằm trong `channel-declaration@1` (fixture đó phản chiếu sang PHP và khoá vai) mà ở bảng riêng này, khoá theo
// `platform` của SỔ CÁI (`zalo_personal`, `web`, `messenger`…) — vì sổ cái dùng `zalo_personal`, còn khai báo kênh dùng `zalo`. Test `meter-registry.test.ts` khẳng định mọi
// nền tảng đã khai báo ở `DECLARED_PLATFORMS` có một dòng ở đây.
import type { ActivityClass, EventKind, ThreadKind } from "../ledger/ledger-math.js";

export type MeterGauge = "groups_joined" | "connections_active";

export type MeterChannel = {
  /** tên hiện trong bản tin */
  label: string;
  thread_kinds: readonly ThreadKind[];
  event_kinds: readonly EventKind[];
  gauges: readonly MeterGauge[];
};

export const METER_CHANNELS: Readonly<Record<string, MeterChannel>> = {
  zalo_personal: { label: "Zalo", thread_kinds: ["direct", "group"], event_kinds: ["message", "reaction"], gauges: ["groups_joined"] },
  web: { label: "Web", thread_kinds: ["web"], event_kinds: ["message"], gauges: [] },
  messenger: { label: "Messenger", thread_kinds: ["direct"], event_kinds: ["message", "postback"], gauges: ["connections_active"] },
  fb: { label: "Bình luận Fanpage", thread_kinds: ["comment"], event_kinds: ["comment"], gauges: ["connections_active"] },
  fb_group: { label: "Nhóm Facebook", thread_kinds: ["comment"], event_kinds: ["comment"], gauges: [] },
  zalo_oa: { label: "Zalo OA", thread_kinds: ["direct"], event_kinds: ["message"], gauges: ["connections_active"] },
  ig: { label: "Instagram", thread_kinds: ["direct", "comment"], event_kinds: ["message", "comment"], gauges: [] },
  tiktok_shop: { label: "TikTok Shop", thread_kinds: ["direct"], event_kinds: ["message"], gauges: [] },
  shopee: { label: "Shopee", thread_kinds: ["direct"], event_kinds: ["message"], gauges: [] },
  scheduler: { label: "Lịch hẹn", thread_kinds: ["internal"], event_kinds: ["system"], gauges: [] },
};

const DEFAULT_THREAD_KIND: Readonly<Record<string, ThreadKind>> = {
  zalo_personal: "direct",
  web: "web",
  messenger: "direct",
  fb: "comment",
  fb_group: "comment",
  zalo_oa: "direct",
  scheduler: "internal",
};
const DEFAULT_EVENT_KIND: Readonly<Record<string, EventKind>> = { fb: "comment", fb_group: "comment", scheduler: "system" };

export const meterOf = (platform: string): MeterChannel | null => METER_CHANNELS[platform] ?? null;

/**
 * Loại thread của một lượt. Gợi ý của adapter được tôn trọng NẾU nền tảng khai báo loại đó; sai từ vựng hoặc ngoài khai báo ⇒ mặc định của nền tảng
 * (không bao giờ ném: sổ cái không được hỏng vì một nhãn). Nền tảng chưa khai báo ⇒ `direct`.
 */
export function threadKindOf(platform: string, hint?: string | null): ThreadKind {
  const m = meterOf(platform);
  if (hint && m && (m.thread_kinds as readonly string[]).includes(hint)) return hint as ThreadKind;
  return DEFAULT_THREAD_KIND[platform] ?? "direct";
}

export function eventKindOf(platform: string, hint?: string | null): EventKind {
  const m = meterOf(platform);
  if (hint && m && (m.event_kinds as readonly string[]).includes(hint)) return hint as EventKind;
  return DEFAULT_EVENT_KIND[platform] ?? "message";
}

/**
 * Công cụ dựng sẵn được tính là "việc" (D112-7): có kết quả cụ thể cho người dùng. Tra cứu, đọc, nhớ, bước trung gian (embeddings, rerank, OCR…) ⇒ `none`.
 * Tên là khoá `key` của danh mục công cụ cell (`contracts/fixtures/catalog/cell-tool-catalog.json`).
 */
export const TASK_TOOLS: ReadonlySet<string> = new Set([
  "schedule_task", // nhắc việc / lịch hẹn
  "send_file", // gửi tệp hộ
  "create_poll",
  "create_image",
  "create_music",
  "create_video",
  "create_voice",
  "create_photo_video",
  "create_word_document",
  "create_excel_file",
  "create_powerpoint_file",
  "create_markdown_file",
  "create_html_file",
  "create_csv_file",
  "create_text_file",
  "wp.landing.draft", // [2026-10-17 01:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B3 (Q118-6): site MCP, chỉ lần thành công (không tính lần gọi lại trả bản nháp cũ)
  "wp.page.publish", // [2026-10-17 01:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B3 (Q118-6): chỉ lần `status = done` (bản xem trước ghi tên `wp.page.publish.preview`)
  "order.place", // [2026-10-16 03:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-B6: đặt đơn thật qua chat (chỉ lần `status = done`; bản xem trước ghi tên `order.place.preview`, không là việc) — nhãn "đơn hàng" ở activity-day.ts
]);

/**
 * [2026-10-16 03:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-B4: tool dựng sẵn là "việc" nhưng KHÔNG tự ghi sổ (không gọi `meterTool`/`recordToolUsage`) ⇒ vòng agent ghi MỘT hàng sổ thay (`recordBuiltinTaskRun`).
 * Bất biến (test): TASK_TOOLS = (tool tự đo: create_image/music/video/voice/photo_video, order.place) ∪ tập này — thêm tool việc mới mà quên cả hai là test đỏ.
 */
export const OBSERVER_RECORDED_TASK_TOOLS: ReadonlySet<string> = new Set([
  "schedule_task",
  "send_file",
  "create_poll",
  "create_word_document",
  "create_excel_file",
  "create_powerpoint_file",
  "create_markdown_file",
  "create_html_file",
  "create_csv_file",
  "create_text_file",
]);

/** `ACTIVITY_TASK_TOOLS_EXTRA="woo_create_order,book_slot"` — công cụ MCP của site tính là việc (site chưa có manifest `activity_class`, doc 10 §3). Đọc mỗi lần gọi: không cần khởi động lại. */
function extraTaskEntries(): Map<string, string> {
  // [2026-10-15 09:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B10 — mỗi mục có thể kèm nhãn việc: "woo_create_order=đơn hàng,book_slot=lịch hẹn" (nhãn quyết điểm ở job-points@1)
  const raw = process.env.ACTIVITY_TASK_TOOLS_EXTRA ?? "";
  const m = new Map<string, string>();
  for (const part of raw.split(",")) {
    const [tool, label] = part.split("=").map((s) => s.trim());
    if (tool) m.set(tool, label ?? "");
  }
  return m;
}

function extraTaskTools(): Set<string> {
  return new Set(extraTaskEntries().keys());
}

/** Nhãn khai kèm công cụ MCP qua `ACTIVITY_TASK_TOOLS_EXTRA` ("tool=nhãn"); không khai ⇒ null */
export function extraTaskLabelOf(tool: string): string | null {
  return extraTaskEntries().get(tool) || null;
}

export function activityClassOfTool(tool: string | null | undefined): ActivityClass {
  if (!tool) return "none";
  return TASK_TOOLS.has(tool) || extraTaskTools().has(tool) ? "task" : "none";
}
