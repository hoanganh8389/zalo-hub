/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-18 07:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — "tạo ảnh / vẽ / tờ rơi / poster / thiệp …" do CELL gọi tool vẽ bằng mã.

/**
 * Ca thật 18/10 19:34 (nhóm "Truyền - Phiên Bản Số": ảnh + "TẠO ẢNH BỨC ẢNH CHÚC 20/10 CHO CÔ KIM THUỶ MASTER AI") và 19:38 (chủ: "tạo tờ rơi giới thiệu với logo
 * zalo brain, nội dung: …"): model qua provider này KHÔNG gọi được tool ⇒ chỉ kể "Tôi sẽ tạo ảnh… Concept… Bố cục…" mà không có ảnh nào; lượt sau lưới chặn bắt câu
 * kể ⇒ "em xin đính chính" lặp lại. Cùng nguyên tắc với soạn hợp đồng / gửi thay: CELL quyết và gọi `create_image` bằng mã; model chỉ làm một lời gọi nhỏ
 * KHÔNG tool để viết prompt vẽ (chữ tiếng Việt cần in giữ nguyên văn). Có ảnh trong tin / chủ nhắc "ảnh này, logo, ảnh mẫu" ⇒ vẽ DỰA TRÊN ảnh gần nhất
 * (`sua_anh_da_gui`); còn lại ⇒ vẽ mới. Tool tự báo "Đang vẽ…", tự gửi ảnh, tự tính suất / giới hạn.
 */
import type { SmallLlm } from "./outreach-wording.js";

const CREATE = /(?<!\p{L})(?:tạo|vẽ|làm|thiết kế|design|dựng|ra)\s+(?:(?:giúp|cho|hộ)\s+(?:em|anh|chị|mình|tôi)\s+)?(?:(?:một|1|cái|tấm|bức)\s+)?(?:ảnh|hình|bức ảnh|tấm ảnh|hình ảnh|poster|banner|tờ rơi|flyer|thiệp|ấn phẩm|thumbnail|ảnh bìa|bìa|card|post(?:er)?|logo|biển hiệu|standee)(?!\p{L})/iu;
const EDIT = /^\s*(?:sửa|chỉnh|đổi)\s+(?:lại\s+)?(?:ảnh|hình|tấm ảnh|tờ rơi|poster|banner|thiệp)(?:\s+(?:này|đó|vừa rồi|vừa vẽ))?\s*[:：,-]?\s*(.{2,})$/isu;
/** nhắc tới một ảnh có sẵn: vẽ DỰA TRÊN ảnh đó */
const USES_IMAGE = /(?<!\p{L})(?:ảnh này|hình này|ảnh mẫu|ảnh trên|ảnh vừa gửi|theo ảnh|từ ảnh|dựa (?:trên|theo) ảnh|với logo|logo này|có logo|dùng logo|kèm logo|gương mặt|khuôn mặt|ảnh của)(?!\p{L})/iu;

export const isCreateImageRequest = (t: string): boolean => CREATE.test(t.normalize("NFC")) && !/(?<!\p{L})(?:hợp đồng|file word|file excel|tài liệu|báo giá|landing ?page|trang web|website)(?!\p{L})/iu.test(t.normalize("NFC"));
export const editImageText = (t: string): string | null => EDIT.exec(t.normalize("NFC"))?.[1]?.trim() ?? null;

export type ImageFlowDeps = {
  /** gọi tool `create_image` thật (execute) */
  draw(input: { mode: "ve_moi" | "sua_anh_da_gui"; prompt: string; caption?: string }): Promise<unknown>;
  llm?: SmallLlm;
  /** tin hiện tại có ảnh không */
  batchHasImage: boolean;
  /** cuộc trò chuyện có ảnh gần đây không (để "sửa ảnh" / "với logo") */
  hasRecentImage(): Promise<boolean>;
  /** mô tả (đã có sẵn từ bộ đọc ảnh) của ảnh tham chiếu, nếu có */
  refDescription(): Promise<string>;
  log?: (msg: string, data?: Record<string, unknown>) => void;
  /** [2026-10-18 07:48 PM Johnny Chu - Chu Hoàng Anh] mấy tin gần nhất của người gửi (cũ → mới, không gồm tin này): "tạo ảnh đi" lấy đề vẽ từ đây (ca thật 19:47) */
  recentAsks?(): Promise<string[]>;
  /** [2026-11-17 08:53 PM Johnny Chu - Chu Hoàng Anh] the assistant's recent answers in this chat (old → new): "tạo ảnh tóm tắt các tính năng" draws THAT content (ca ZEUS 20:51: empty cards) */
  recentAnswers?(): Promise<string[]>;
};

/** the request points at content already in the chat (a summary / a list / "what is above") */
const REFERS = /(?<!\p{L})(?:tóm\s+tắt|tổng\s+hợp|liệt\s+kê|danh\s+sách|các\s+tính\s+năng|tính\s+năng|chức\s+năng|nội\s+dung\s+(?:trên|này|vừa|đó)|ở\s+trên|vừa\s+rồi|vừa\s+nói|bên\s+trên)(?!\p{L})/iu;
/** fixed lines the cell writes itself — never the content to draw */
const FIXED = /^\s*(?:@[^\n]{1,60}?\s+)?(?:Em xin đính chính|Em chưa vẽ|Em gửi ảnh ở trên|Đang vẽ ảnh)/u;
const MENTION = /^@[^\n]{1,60}?\s+(?=\S)/u;
const listLines = (t: string): number => t.split("\n").filter((l) => /^\s*(?:[-•*+–]|\d{1,2}[.)])\s+\S/u.test(l)).length;

/** Pure: the answer whose content the picture shows — the newest list-like answer (≥ 3 list lines), else the newest long one (≥ 200 chars); fixed cell lines skipped. */
export function contentToDraw(answers: readonly string[]): string {
  const real = answers.map((a) => String(a ?? "").normalize("NFC").trim()).filter((a) => a !== "" && !FIXED.test(a));
  for (let i = real.length - 1; i >= 0; i--) if (listLines(real[i]!) >= 3) return real[i]!.replace(MENTION, "");
  for (let i = real.length - 1; i >= 0; i--) if (real[i]!.length >= 200) return real[i]!.replace(MENTION, "");
  return "";
}
export type ImageFlowResult = { reply: string } | undefined;

const PROMPT_SYSTEM =
  "Bạn viết PROMPT cho model vẽ ảnh. Chỉ trả về DUY NHẤT phần prompt, không giải thích. Viết tiếng Anh, mô tả: chủ đề, bố cục, phong cách, màu, ánh sáng, chất lượng. " +
  "Chữ TIẾNG VIỆT cần in lên ảnh: chép NGUYÊN VĂN trong ngoặc kép, ngắn gọn (tối đa 4 dòng, mỗi dòng ≤ 12 từ) — rút từ lời người dùng, không bịa khẩu hiệu mới. " +
  "Có NỘI DUNG CẦN THỂ HIỆN thì đó là nguồn chữ: rút thành tiêu đề + tối đa 8 ý ngắn (mỗi ý ≤ 8 từ), đúng ý gốc, không thêm ý mới; bố cục thẻ / danh sách đọc được. " +
  "Có ảnh tham chiếu thì giữ đúng nhân vật / logo trong ảnh đó (không đổi gương mặt, không vẽ logo khác). Không thêm thương hiệu, số điện thoại, địa chỉ người dùng không nói. ≤ 1200 ký tự.";

export async function writeImagePrompt(request: string, refDesc: string, llm?: SmallLlm, content = ""): Promise<{ prompt: string; via: "llm" | "raw" }> {
  const raw = (content ? `${request}\n${content}` : request).replace(/\s+/g, " ").trim().slice(0, 3800);
  const contentPart = content ? `\n\nNỘI DUNG CẦN THỂ HIỆN (câu trả lời trước của trợ lý trong cuộc chat — chỉ dùng nếu yêu cầu đang nói tới nội dung này; yêu cầu nói chuyện khác thì bỏ qua):\n${content.slice(0, 1800)}` : "";
  if (!llm) return { prompt: raw, via: "raw" };
  try {
    const out = (await llm(PROMPT_SYSTEM, `YÊU CẦU CỦA NGƯỜI DÙNG:\n${request.trim().slice(0, 2000)}${contentPart}${refDesc ? `\n\nẢNH THAM CHIẾU (mô tả):\n${refDesc.slice(0, 1200)}` : ""}`, { maxTokens: 700, timeoutMs: 25_000 }))
      .replace(/^```[a-z]*\s*|```$/g, "")
      .trim();
    return out.length >= 20 ? { prompt: out.slice(0, 3800), via: "llm" } : { prompt: raw, via: "raw" };
  } catch {
    return { prompt: raw, via: "raw" };
  }
}

const errorOf = (out: unknown): string | null => {
  // [2026-10-18 07:59 PM Johnny Chu - Chu Hoàng Anh] ca thật 19:58: create_image trả "Đã vẽ và GỬI ảnh …" (không phải "Đã tạo và GỬI file") ⇒ bị coi là lỗi.
  // Tool báo lỗi luôn bằng object {ok:false, loi}; chuỗi = đã vẽ + gửi xong.
  if (typeof out === "string") return null;
  const o = out as { loi?: unknown; ok?: unknown } | null;
  if (o && typeof o.loi === "string") return o.loi;
  return o && o.ok === false ? "không rõ lý do" : null;
};

export async function runImageFlow(text: string, d: ImageFlowDeps): Promise<ImageFlowResult> {
  const t = text.normalize("NFC").trim();
  if (!t) return undefined;
  const edit = editImageText(t);
  const create = !edit && isCreateImageRequest(t);
  if (!edit && !create) return undefined;
  // câu ngắn ("tạo ảnh đi", "vẽ luôn đi") ⇒ đề vẽ là yêu cầu chi tiết gần nhất của người gửi
  let brief = edit ?? t;
  if (!edit && t.length < 40 && d.recentAsks) {
    const prev = (await d.recentAsks().catch(() => [] as string[])).filter((x) => x.trim().length >= 40).at(-1);
    if (prev) brief = `${prev.trim()}\n${t}`;
  }
  const base = d.batchHasImage || (!!edit || USES_IMAGE.test(brief) ? await d.hasRecentImage() : false);
  const mode: "ve_moi" | "sua_anh_da_gui" = base ? "sua_anh_da_gui" : "ve_moi";
  const refDesc = base ? await d.refDescription().catch(() => "") : "";
  // [2026-11-17 08:53 PM Johnny Chu - Chu Hoàng Anh] "tạo ảnh tóm tắt …": the request only names the content, the content comes from the chat
  const content = !edit && REFERS.test(brief) && d.recentAnswers ? contentToDraw(await d.recentAnswers().catch(() => [] as string[])) : "";
  const { prompt, via } = await writeImagePrompt(brief, refDesc, d.llm, content);
  d.log?.("image_flow.draw", { mode, via, chars: prompt.length, content: content.length });
  let out: unknown;
  try {
    out = await d.draw({ mode, prompt });
  } catch (err) {
    out = { ok: false, loi: err instanceof Error ? err.message : String(err) };
  }
  const loi = errorOf(out);
  if (loi) return { reply: `Em chưa vẽ được ảnh ạ: ${loi}` };
  return { reply: "Em gửi ảnh ở trên ạ. Cần chỉnh gì Boss nhắn “sửa ảnh: …” (ví dụ đổi màu nền, thêm dòng chữ, bỏ chi tiết) là em vẽ lại theo ảnh này." };
}
