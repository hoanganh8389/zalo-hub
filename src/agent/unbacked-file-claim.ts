/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
/**
 * [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §12 D — "đã gửi file / đã soạn xong / đã gọi công cụ" bằng miệng KHÔNG phải bằng chứng.
 * Ca thật tranghana.vn 18/10 16:02–16:06: model (provider không gọi được tool) nói "[Em đã gọi công cụ chỉnh sửa file — chờ kết quả…]", "File đã gửi:
 * [hop-dong-…_30percent.docx]", "sẽ gửi bản nháp trong 5 phút" — không file nào tới Zalo; rồi lật lại "hệ thống lỗi, không tạo được file".
 * Cùng khuôn unbacked-page-claim: câu KHẲNG ĐỊNH đã tạo/gửi file (hoặc đã gọi công cụ, hứa gửi file trong N phút) mà lượt này KHÔNG có bước giao file thật
 * (deliverFile trả DELIVERED_NOTE, hoặc send_document / send_file trả chuỗi thành công) ⇒ thay bằng lời đính chính. Thuần hàm.
 */
import { DELIVERED_NOTE } from "./tools/deliver-generated-file.js";

const CLAIMS: readonly RegExp[] = [
  // "đã gửi file", "file đã gửi", "đã gửi bản nháp/bản word/hợp đồng (ở trên)"
  /(?<!\p{L})(?:đã|vừa)\s+gửi\s+(?:lại\s+)?(?:anh|chị|em)?\s*(?:file|tệp|bản\s+(?:nháp|word|sửa|chỉnh|hợp đồng)|hợp đồng\s+(?:đã|vừa)\s+(?:sửa|soạn))(?!\p{L})/iu,
  /(?<!\p{L})(?:file|tệp)\s+(?:đã|vừa)\s+(?:được\s+)?gửi(?!\p{L})/iu,
  // "đã soạn xong bản/file/hợp đồng", "đã tạo (xong) file", "đã xuất file"
  /(?<!\p{L})(?:đã|vừa)\s+(?:soạn|tạo|xuất|dựng|chỉnh sửa|sửa)\s+xong\s+(?:bản|file|tệp|hợp đồng)(?!\p{L})/iu,
  /(?<!\p{L})(?:đã|vừa)\s+(?:tạo|xuất)\s+(?:xong\s+)?(?:file|tệp)(?!\p{L})/iu,
  // "đã gọi công cụ", "chờ kết quả (công cụ)"
  /(?<!\p{L})(?:đã|đang)\s+gọi\s+công\s+cụ(?!\p{L})|chờ\s+kết\s+quả\s+(?:công\s+cụ|trong\s+giây\s+lát)/iu,
  // [2026-10-18 06:50 PM Johnny Chu - Chu Hoàng Anh] ca 16:24: "em đã sửa lại hợp đồng theo yêu cầu", "[Em đang chuẩn bị file Word - trong lúc chờ hệ thống xử lý…]"
  /(?<!\p{L})(?:đã|vừa)\s+(?:sửa|chỉnh|chỉnh sửa|điều chỉnh|soạn|cập nhật)\s+(?:lại\s+)?(?:xong\s+)?(?:bản|file|tệp|hợp đồng)(?!\p{L})/iu,
  /(?<!\p{L})đang\s+(?:chuẩn bị|tạo|soạn|xuất|dựng)\s+(?:lại\s+)?(?:file|tệp|bản\s+word)(?!\p{L})|chờ\s+hệ\s+thống\s+xử\s+lý/iu,
  // [2026-10-18 07:48 PM Johnny Chu - Chu Hoàng Anh] ca 19:47: "Dạ, em đang tạo ảnh tờ rơi…", "Đang render ảnh chất lượng cao (3 phút)…", "em sẽ xuất file ảnh JPG/PNG"
  /(?<!\p{L})(?:đang|sẽ)\s+(?:tạo|vẽ|thiết kế|render|xuất|dựng)\s+(?:lại\s+)?(?:ảnh|hình|tờ rơi|poster|banner|thiệp|file ảnh)(?!\p{L})|(?<!\p{L})đang\s+render(?!\p{L})/iu,
  // [2026-10-18 07:41 PM Johnny Chu - Chu Hoàng Anh] ảnh / tờ rơi / poster "đã tạo xong" mà lượt không gửi ảnh thật (create_image trả DELIVERED_NOTE khi gửi thật)
  /(?<!\p{L})(?:đã|vừa)\s+(?:tạo|vẽ|thiết kế|làm)\s+(?:xong\s+)?(?:ảnh|hình|bức ảnh|tờ rơi|poster|banner|thiệp|ấn phẩm)(?!\p{L})/iu,
  // hứa giao file sau N phút ("sẽ gửi anh bản nháp trước trong 5 phút")
  /(?<!\p{L})sẽ\s+gửi[^.\n]{0,40}(?:bản\s+nháp|file|tệp|hợp đồng)[^.\n]{0,30}trong\s+\d+\s+phút/iu,
];

// [2026-10-18 07:20 PM Johnny Chu - Chu Hoàng Anh] lời đính chính TRUNG TÍNH (ca 19:13: đang chọn người nhận mà câu đính chính lại nói chuyện "soạn hợp đồng" ⇒ lạc đề)
export const UNBACKED_FILE_NOTICE =
  "Em xin đính chính: ở lượt này em CHƯA tạo, sửa hay gửi file nào — tin vừa rồi của em là sai, Boss đừng dựa vào nó. Boss nói lại giúp em việc cần làm (ví dụ “gửi file đó cho chị …”, “soạn lại hợp đồng …”, “gửi file word cho anh”) để em làm thật.";

/**
 * Mã sổ THẬT: TL-…, JE-…, OUT-… và (PHASE-0.126, journal-kinds@1.3 ref_codes — [2026-10-20 11:33 PM Johnny Chu - Chu Hoàng Anh]) TC · CN · TD · VC · KH · JB · EV · NB · SO · KN. Một dòng model tự viết "đã lưu … vào sổ "Mẫu đồ hoạ" - mã DG-1026" (ca thật 19:08) là bịa ⇒ bỏ cả dòng đó,
 * phần còn lại của câu trả lời giữ nguyên. Thuần hàm.
 */
const FAKE_LEDGER_LINE = /^.*(?:đã|vừa)\s+(?:lưu|ghi)[^\n]{0,120}(?:sổ|second brain|bộ não)[^\n]{0,80}\bmã\s+(?!(?:TL|JE|OUT|TC|CN|TD|VC|KH|JB|EV|NB|SO|KN)-)[A-Z]{2,5}-\d+.*$/gimu;
export function stripFakeLedgerCodes(text: string): { text: string; removed: number } {
  let removed = 0;
  const out = text.replace(FAKE_LEDGER_LINE, () => (removed++, "")).replace(/\n{3,}/g, "\n\n").trim();
  return { text: removed > 0 ? out : text, removed };
}

const plain = (text: string): string => text.normalize("NFC").replace(/[*_`~]+/g, "");

type ToolStep = { toolResults?: { toolName?: string; output?: unknown }[] };

const textOf = (o: unknown): string => {
  const v = o && typeof o === "object" && "value" in (o as object) ? (o as { value: unknown }).value : o;
  return typeof v === "string" ? v : "";
};

/** lượt có giao file THẬT: chuỗi DELIVERED_NOTE của deliverFile, hoặc send_document / send_file trả chuỗi (lỗi của tool là object, không phải chuỗi) */
export function turnDeliveredFile(steps: readonly ToolStep[] | undefined): boolean {
  for (const s of steps ?? []) {
    for (const r of s.toolResults ?? []) {
      const t = textOf(r.output);
      if (t.includes(DELIVERED_NOTE)) return true;
      if ((r.toolName === "send_document" || r.toolName === "send_file") && t.trim() !== "") return true;
    }
  }
  return false;
}

export function claimsFile(text: string): boolean {
  const p = plain(text);
  return CLAIMS.some((re) => re.test(p));
}

export function guardUnbackedFileClaim(text: string, steps: readonly ToolStep[] | undefined): { text: string; replaced: boolean; fakeCodes?: number } {
  if (!turnDeliveredFile(steps) && claimsFile(text)) return { text: UNBACKED_FILE_NOTICE, replaced: true };
  const s = stripFakeLedgerCodes(text);
  return { text: s.text, replaced: false, ...(s.removed > 0 ? { fakeCodes: s.removed } : {}) };
}
