/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-08 11:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C1…C9 — nhãn tiếng Việt + tông màu cho trang Client & MCP và Trace (THUẦN, có test).
// Một chỗ cho mọi mã máy (would, status, attention, kind) ⇒ chữ người đọc; component không tự đặt nhãn.

export type Tone = "blue" | "gray" | "green" | "red" | "amber";

export const WOULD_LABEL: Record<string, string> = {
  run: "Gọi ngay (chỉ đọc, đủ input)",
  ask_inputs: "Hỏi thêm thông tin còn thiếu",
  confirm_then_run: "Soạn xong, hỏi xác nhận rồi chạy",
  explain_not_configured: "Nói thật: kịch bản chưa dùng được",
  ask_channel: "Hỏi lại: đăng lên kênh nào",
  confirm_channel: "Hỏi xác nhận kênh duy nhất",
  no_channel_scenario: "Kênh đó chưa có kịch bản - nói thật",
  no_match_chat: "Không khớp - trò chuyện bình thường",
};

export function wouldLabel(would: string): string {
  return WOULD_LABEL[would] ?? would;
}

export function wouldTone(would: string): Tone {
  if (would === "run" || would === "confirm_then_run") return "green";
  if (would === "explain_not_configured" || would === "no_channel_scenario") return "amber";
  if (would === "no_match_chat") return "gray";
  return "blue";
}

export const STRENGTH_LABEL: Record<string, string> = { keyword: "khớp từ khoá", name: "khớp tên (yếu)", channel: "theo kênh" };

export const PACK_STATUS: Record<string, { label: string; tone: Tone }> = {
  ok: { label: "mới", tone: "green" },
  not_modified: { label: "không đổi", tone: "green" },
  capped: { label: "vượt trần, giữ bản cũ", tone: "red" },
  owner_mismatch: { label: "site trả gói của chủ khác - không lưu", tone: "red" },
  hub_unreachable: { label: "Hub không trả lời, giữ bản cũ", tone: "red" },
  site_has_no_source: { label: "site không có nguồn", tone: "gray" },
  site_newer: { label: "site báo bản mới", tone: "amber" },
  never_pulled: { label: "chưa kéo lần nào", tone: "gray" },
};

export function packStatus(status: string): { label: string; tone: Tone } {
  return PACK_STATUS[status] ?? { label: status, tone: "gray" };
}

export const PACK_SCOPE_LABEL: Record<string, string> = { number: "cả số", owner: "riêng chủ", person: "riêng một người", base: "cả số (khách xem được)" };

export const ATTENTION_LABEL: Record<string, string> = {
  site_newer: "lệch bản (site báo bản mới)",
  mcp_error: "lỗi tools/list",
  capped: "gói vượt trần",
  owner_mismatch: "gói sai chủ",
  not_configured: "kịch bản chưa dùng được",
  pack_error: "kéo gói lỗi",
};

/** Chip lọc ở trang danh sách (doc 50 §1b): Tất cả · Cần xem · Lệch bản · Lỗi MCP */
export type ClientChip = "" | "attention" | "drift" | "mcp";

export function clientMatchesChip(attention: readonly string[], chip: ClientChip): boolean {
  if (chip === "") return true;
  if (chip === "attention") return attention.length > 0;
  if (chip === "drift") return attention.includes("site_newer");
  return attention.includes("mcp_error");
}

export const LOG_KIND_LABEL: Record<string, string> = {
  invalidate: "Site báo đổi",
  pack_sync: "Kéo gói",
  tools_list: "tools/list",
  job_result: "Kết quả kịch bản", // [2026-10-08 02:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-11
  job_due: "Việc tới hạn",
  scenario_match: "Khớp kịch bản",
};

export const OUTCOME_LABEL: Record<string, string> = {
  ran: "đã chạy",
  asked: "đã hỏi lại",
  refused_not_configured: "từ chối - chưa cấu hình",
  model_ignored: "model bỏ qua gợi ý",
  no_match: "không khớp",
};

export const PRINCIPAL_LABEL: Record<string, string> = { owner: "Chủ tài khoản", staff: "Nhân sự", guest: "Khách vãng lai" };

export const INPUT_SOURCE_LABEL: Record<string, string> = { ask_user: "Hỏi người nhắn", site_default: "Mặc định site" };

/** `cell_tool:compose` ⇒ "Trợ lý tự làm (compose)" */
export function inputSourceLabel(source: string | undefined): string {
  if (!source) return "-";
  if (source.startsWith("cell_tool:")) return `Trợ lý tự làm (${source.slice("cell_tool:".length)})`;
  return INPUT_SOURCE_LABEL[source] ?? source;
}

/** 1536 ⇒ "1,5 KB"; 8388608 ⇒ "8 MB" */
export function fmtBytes(n: number | null | undefined): string {
  const v = Number(n ?? 0);
  if (v >= 1024 * 1024) return `${(v / (1024 * 1024)).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} MB`;
  if (v >= 1024) return `${(v / 1024).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} KB`;
  return `${v.toLocaleString("vi-VN")} B`;
}

/** Phần trăm dùng của một thanh, kẹp 0…100 (cap 0 ⇒ 0) */
export function pctOf(used: number, cap: number): number {
  if (!cap || cap <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((used / cap) * 1000) / 10));
}

/** "22:39:12" theo giờ máy xem; "-" khi rỗng/hỏng */
export function clockOf(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  const p = (x: number) => String(x).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** Tên file tải nhật ký: client-mcp-log-k7-YYYYMMDD-HHmm.json */
export function logFileName(tenantId: number, now = new Date()): string {
  const p = (x: number) => String(x).padStart(2, "0");
  return `client-mcp-log-k${tenantId}-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}.json`;
}

/** Câu mẫu của tab Thử câu (mockup khung B) - không có dữ liệu thật của khách */
export const TRY_PRESETS: { label: string; text: string }[] = [
  { label: "đăng web (sự cố)", text: "đăng web chủ đề về dinh dưỡng đặc biệt cho người bệnh gout nhé" },
  { label: "đăng bài… (chưa rõ kênh)", text: "đăng bài về chăm sóc da mùa thu giúp mình" },
  { label: "lên web… (theo kênh)", text: "viết bài lên web về ưu đãi tháng này" },
  { label: "\"đang\" ≠ \"đăng\"", text: "mình đang bận, lát nói tiếp nhé" },
  { label: "tra đơn (thiếu mã)", text: "tra đơn giúp mình với" },
  { label: "đăng fb", text: "đăng fb bài giới thiệu dịch vụ mới" },
];

// [2026-10-12 01:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P32 (doc 70 §3.3) — "Xem mẫu" của gói notebook_meta: đếm thẻ sổ theo trạng thái skeleton
// (chiều ghi) và liệt kê chủ đề + tags từng sổ (chiều tìm dùng chúng để chấm điểm). Thuần.
export type NotebookCardRow = { notebook_id?: number; title?: string; topic?: string; tags?: string[]; skeleton_status?: string };
export function notebookCardsText(items: readonly NotebookCardRow[]): string {
  const count: Record<string, number> = {};
  for (const it of items) {
    const st = it.skeleton_status || "chưa có thẻ (site cũ hoặc chưa dựng)";
    count[st] = (count[st] ?? 0) + 1;
  }
  const head = `Thẻ sổ (skeleton): ${Object.entries(count).map(([k, n]) => `${n} ${k}`).join(" · ")}`;
  const lines = items.slice(0, 20).map((it) => `#${it.notebook_id ?? "?"} ${it.title ?? ""} — ${it.topic ? `«${it.topic}»` : "chưa có chủ đề"}${it.tags?.length ? ` · tags: ${it.tags.join(", ")}` : ""}`);
  return [head, ...lines].join("\n");
}
