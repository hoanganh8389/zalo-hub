/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
/**
 * [2026-10-09 05:20 PM Johnny Chu - Chu Hoàng Anh] R-AF-12 — bản nháp theo tham chiếu: bài dài KHÔNG đi qua JSON của lời gọi công cụ.
 *
 * Ca thật tranghana.vn 16:42–16:53: model nhét bài 900–1200 từ vào tham số `automation_run_scenario` thì JSON hỏng (AI_InvalidToolInputError)
 * hoặc chỉ viết được ~100 từ. Văn bản thường thì viết dài được. Nên model viết bài thành CHỮ THƯỜNG ngay trước lời gọi, rồi gọi với
 * input.<tên> = "@draft"; cell điền bài vừa viết vào. Vẫn MỘT não (R-TWIN-AGENT-AXIS): không có lần gọi model thứ hai.
 * Module THUẦN: không đọc env, không log.
 */
export const DRAFT_REF = "@draft";
/** Đoạn chữ ngắn hơn ngưỡng này là lời dẫn, không phải bài nháp */
export const MIN_DRAFT_WORDS = 300;
const MAX_DRAFT_CHARS = 60000;

export function wordCount(s: string): number {
  return (s.match(/[\p{L}\p{N}]+/gu) ?? []).length;
}

type Chunk = { type: string; text?: string; delta?: string };

/** Gom chữ của model giữa hai lần gọi công cụ; đoạn đủ dài ⇒ thành bản nháp của lượt. */
export class DraftCollector {
  private buf = "";
  private best = "";

  onChunk(c: Chunk): void {
    if (c.type === "text-delta") {
      if (this.buf.length < MAX_DRAFT_CHARS) this.buf += c.text ?? c.delta ?? "";
      return;
    }
    // `tool-input-start` đến TRƯỚC khi công cụ chạy, nên bài viết ngay trước lời gọi đã có lúc execute
    if (c.type === "tool-input-start" || c.type === "tool-call" || c.type === "tool-result" || c.type === "tool-error") this.flush();
  }

  private flush(): void {
    const t = this.buf.trim();
    this.buf = "";
    if (t && wordCount(t) >= MIN_DRAFT_WORDS) this.best = t.slice(0, MAX_DRAFT_CHARS);
  }

  /** Bản nháp mới nhất đủ dài ("" nếu chưa có) */
  get draft(): string {
    return this.best;
  }
}
