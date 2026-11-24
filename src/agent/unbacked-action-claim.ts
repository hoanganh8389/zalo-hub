/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-18 09:53 PM Johnny Chu - Chu Hoàng Anh] TOOL-ROUTER v1 — lưới chặn CHUNG: "đã lưu / đã ghi / đã đăng / đã cập nhật / đã thêm vào …" mà lượt không có công cụ nào chạy thật.

/**
 * Ca thật 18/10 20:31–20:33: "Dạ, em đã lưu lại ý tưởng quan trọng này vào Biên bản cuộc họp 18/10", "đã lưu đầy đủ vào hệ thống … ID: PROJ-1026-AI-COACH",
 * 20:28 "Nội dung bài viết hoàn chỉnh ✅ Ảnh minh hoạ ✅" (đăng Facebook) — không công cụ nào chạy. Các lưới riêng (sổ, gửi thay, trang, file) không bắt các câu này.
 * Lưới chung: câu KHẲNG ĐỊNH đã làm một việc ghi / đăng / cập nhật vào một chỗ lưu, và lượt KHÔNG có kết quả công cụ thành công nào (kể cả công cụ cell tự chạy) ⇒ đính chính. Thuần hàm.
 */
const CLAIMS: readonly RegExp[] = [
  /(?<!\p{L})(?:em\s+)?(?:đã|vừa)\s+(?:lưu|ghi|ghi chép|cập nhật|thêm|đưa|ghim|đăng|lên lịch|đặt lịch|tạo)\s+(?:lại\s+|đầy đủ\s+|xong\s+|thành công\s+)?(?:[^.\n]{0,40}?)(?:vào|lên|trong)\s+(?:biên bản|cuộc họp|sổ|hệ thống|lịch|danh sách|ghi chú|notebook|fanpage|facebook|trang|bộ não|second brain|dự án|công việc|kho|bảng)(?!\p{L})/iu,
  /(?<!\p{L})(?:đã|vừa)\s+(?:đăng|lên bài|đăng bài)\s+(?:lên\s+)?(?:fanpage|facebook|page|trang)(?!\p{L})/iu,
  /(?<!\p{L})(?:ID|mã)\s*[:：]\s*[A-Z]{2,}-\d{3,}[A-Z0-9-]*/u,
];

export const UNBACKED_ACTION_NOTICE =
  "Em xin đính chính: lượt này em CHƯA lưu, ghi hay đăng gì cả — tin vừa rồi của em là sai, Boss đừng dựa vào nó. Boss nhắn lại rõ việc cần làm (ví dụ “ghi vào biên bản họp: …”, “nhắc em 8h sáng mai …”) — em làm thật và báo đúng kết quả.";

const plain = (t: string): string => t.normalize("NFC").replace(/[*_`~]+/g, "");

type ToolStep = { toolResults?: { toolName?: string; output?: unknown }[] };

const failed = (o: unknown): boolean => {
  const v = o && typeof o === "object" && "value" in (o as object) ? (o as { value: unknown }).value : o;
  const x = v as { ok?: unknown; loi?: unknown } | null;
  return !!x && typeof x === "object" && (x.ok === false || typeof x.loi === "string");
};

export function turnHasSuccessfulTool(steps: readonly ToolStep[] | undefined): boolean {
  return (steps ?? []).some((s) => (s.toolResults ?? []).some((r) => !failed(r.output)));
}

export const claimsAction = (text: string): boolean => CLAIMS.some((re) => re.test(plain(text)));

/** `backedElsewhere`: lượt đã có việc thật ngoài tool (vd tệp của chủ đã vào hộp thư lưu Second Brain — "đã lưu vào sổ Ghi chú ngày …" là đúng) */
export function guardUnbackedActionClaim(text: string, steps: readonly ToolStep[] | undefined, backedElsewhere = false): { text: string; replaced: boolean } {
  if (backedElsewhere || turnHasSuccessfulTool(steps) || !claimsAction(text)) return { text, replaced: false };
  return { text: UNBACKED_ACTION_NOTICE, replaced: true };
}
