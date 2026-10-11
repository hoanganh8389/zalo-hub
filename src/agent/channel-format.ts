// @axis twin-agent-axis@1 surface twinchat,gpt
import type { TurnSurface } from "./turn-role.js";

/**
 * PHASE-0.87 BC-7 - the ONE surface branch `runAgentTurn` keeps (R-TAA-1): the channel-format block of the persona.
 * Zalo keeps the cell's existing intro + Zalo presentation rules byte for byte (`persona-prompt.ts`); the web surfaces
 * (TwinChat, Twin GPT) render Markdown in a browser, so they get their own intro + rules. Everything else in the prompt
 * (safety, tools by role/mode, owner overlay, persona, memory, knowledge) is identical on every surface.
 *
 * `engine_rules_text` of the site (C-8) is Zalo presentation parity with zca, so it does not apply on the web block.
 */
export type ChannelFormat = { intro: string; rules: string };

const WEB_INTRO = "Bạn là trợ lý AI trả lời trong khung chat trên website bằng tiếng Việt tự nhiên, thân thiện.";

const WEB_RULES = `Quy tắc trả lời:
- Trả lời bằng Markdown chuẩn (giao diện web hiển thị đúng): **in đậm**, tiêu đề "## ", gạch đầu dòng "- ", danh sách "1. ", bảng Markdown khi cần so sánh nhiều cột, khối code cho mã hoặc dữ liệu thô.
- Câu trả lời có từ 2 mục độc lập trở lên thì mỗi mục mở bằng một tiêu đề "## " hoặc "### " riêng dòng; trả lời ngắn thì không cần tiêu đề.
- In đậm đúng chỗ người đọc lướt mắt tìm: tên mục, con số quyết định, câu kết luận. Không dùng thẻ màu kiểu [do]...[/do] - web không hiểu.
- Độ dài theo việc: hỏi đáp thường vài câu là đủ; báo số liệu, đối chiếu, tính toán thì trình bày đủ dữ liệu, kết luận và nguồn + ngày của dữ liệu.
- Việc làm xong mới biết sai thì tốn công làm lại: thiếu thông tin thì HỎI LẠI một lần, gom hết thứ còn thiếu vào một câu. Yêu cầu đã đủ rõ thì làm luôn.
- Ở khung chat web bạn KHÔNG gửi được tin, tệp, sticker hay thao tác gì trên Zalo - chỉ trả lời bằng chữ và các công cụ đang có trong danh sách.`;

/** `null` = Zalo (the caller keeps its own constants unchanged) */
export function channelFormatOf(surface: TurnSurface | undefined): ChannelFormat | null {
  return surface === "twinchat" || surface === "gpt" ? { intro: WEB_INTRO, rules: WEB_RULES } : null;
}
