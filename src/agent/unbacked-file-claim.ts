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

// [2026-11-14 09:49 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B2 (ca thật 21:43 "hôm nay anh lưu gì" ⇒ the listing was replaced by "Em xin đính chính … CHƯA tạo, sửa hay gửi file nào") —
// a past-tense sentence that names a ledger code which THIS turn's tools returned (journal_find / notebook_search …) REPORTS the record, it is not a claim of what the bot just did.
// Only claim sentences without such a code still trip the guard ("đã gửi file cho anh" with nothing behind it).
const LEDGER_CODE = /(?<![\p{L}\p{N}])(?:TL|JE|OUT|JB|EV|NB)-\d{1,12}(?![\p{N}])/giu;
/** the ledger codes the tools of this turn returned. Pure. */
export function codesInToolResults(steps: readonly ToolStep[] | undefined): Set<string> {
  const out = new Set<string>();
  for (const s of steps ?? []) {
    for (const r of s.toolResults ?? []) {
      const o = r.output;
      const t = textOf(o) || (o && typeof o === "object" ? JSON.stringify(o) : "");
      for (const m of t.matchAll(LEDGER_CODE)) out.add(m[0].toUpperCase());
    }
  }
  return out;
}
// [2026-11-17 11:02 AM Johnny Chu - Chu Hoàng Anh] ca thật nhóm ZEUS 16/11 23:53 + 23:55: "@Biz AI liệt kê / giới thiệu các tính năng" ⇒ cả câu trả lời bị thay bằng
// "Em xin đính chính … CHƯA tạo, sửa hay gửi file nào". Một câu KỂ KHẢ NĂNG ("em có thể tạo ảnh…", "Boss gửi ý tưởng, em sẽ tạo ảnh…", "• Đang soạn hợp đồng → gửi file
// Word") không phải lời nhận đã làm. Câu như vậy được bỏ qua khi nó KHÔNG ở thì quá khứ (không "đã / vừa"): câu có từ điều kiện / khả năng, hoặc là dòng liệt kê
// trong một câu trả lời giới thiệu tính năng. "Đã gửi file cho anh" không có gì phía sau vẫn bị chặn như cũ.
const PAST = /(?<!\p{L})(?:đã|vừa)\s/iu;
const CAPABILITY_SENTENCE =
  /(?<!\p{L})(?:có\s+thể|có\s+khả\s+năng|giúp\s+được|làm\s+được|hỗ\s+trợ|nếu|khi\s+(?:anh|chị|boss|bạn|sếp|mọi\s+người|khách)|ví\s+dụ|chẳng\s+hạn|(?:anh|chị|boss|bạn|sếp|khách)\s+(?:chỉ\s+cần\s+)?(?:gửi|nhắn|cần|muốn|yêu\s+cầu|nói|tag|gõ))(?!\p{L})|→|=>/iu;
const CAPABILITY_REPLY = /(?<!\p{L})(?:tính\s+năng|chức\s+năng|em\s+có\s+thể|em\s+làm\s+được|em\s+hỗ\s+trợ|em\s+giúp\s+được|khả\s+năng\s+của\s+em)(?!\p{L})/iu;
const LIST_LINE = /^\s*(?:[-•*+–]|\d{1,2}[.)]|[\p{Extended_Pictographic}️‍]+)\s*/u;
/** a sentence that describes what the bot CAN do, not what it did. Pure. */
export function describesCapability(sentence: string, capabilityReply: boolean): boolean {
  if (PAST.test(sentence)) return false;
  return CAPABILITY_SENTENCE.test(sentence) || (capabilityReply && LIST_LINE.test(sentence));
}

/** a claim sentence that names none of `codes` — the ones that still mean "the bot says it did something it did not". Pure. */
export function unbackedClaims(text: string, codes: ReadonlySet<string>): number {
  return unbackedClaimSentences(text, codes).length;
}

/** [2026-11-17 11:20 AM Johnny Chu - Chu Hoàng Anh] the claim sentences themselves — the log names the one that tripped the guard (owner: "vẫn là em xin đính chính" with no way to see why). Pure. */
export function unbackedClaimSentences(text: string, codes: ReadonlySet<string>, capabilityQuestion = false): string[] {
  const hits: string[] = [];
  const p = plain(text);
  const capabilityReply = CAPABILITY_REPLY.test(p) && p.split("\n").filter((l) => LIST_LINE.test(l)).length >= 3;
  for (const sentence of p.split(/\n+|(?<=[.!?…])\s+/)) {
    if (!CLAIMS.some((re) => re.test(sentence))) continue;
    if (describesCapability(sentence, capabilityReply)) continue;
    if (capabilityQuestion && !PAST.test(sentence)) continue; // the person asked what the bot CAN do: a present / future sentence answers that
    const named = [...sentence.matchAll(LEDGER_CODE)].map((m) => m[0].toUpperCase());
    if (named.some((c) => codes.has(c))) continue;
    hits.push(sentence.trim());
  }
  return hits;
}

// [2026-11-17 11:21 AM Johnny Chu - Chu Hoàng Anh] ca nhóm ZEUS 17/11 11:20 (lần 3, log unbacked_file_claim có thật) — the person asked about the bot's features:
// only past-tense claims ("đã gửi file …") still trip the guard.
const ASKS_CAPABILITY =
  /(?<!\p{L})(?:tính\s+năng|chức\s+năng|làm\s+được\s+(?:những\s+)?(?:gì|việc\s+gì)|giúp\s+được\s+(?:gì|những\s+gì)|khả\s+năng|giới\s+thiệu\s+(?:lại\s+)?(?:về\s+)?(?:em|bản\s+thân|các|những|tính))(?!\p{L})/iu;
/** the person's message asks what the bot can do. Pure. */
export function asksCapabilities(userText: string): boolean {
  return ASKS_CAPABILITY.test(String(userText ?? "").normalize("NFC"));
}

export function guardUnbackedFileClaim(text: string, steps: readonly ToolStep[] | undefined, opts: { userText?: string } = {}): { text: string; replaced: boolean; fakeCodes?: number; claim?: string } {
  if (!turnDeliveredFile(steps) && claimsFile(text)) {
    const hits = unbackedClaimSentences(text, codesInToolResults(steps), asksCapabilities(opts.userText ?? ""));
    if (hits.length > 0) return { text: UNBACKED_FILE_NOTICE, replaced: true, claim: hits[0]!.slice(0, 200) };
  }
  const s = stripFakeLedgerCodes(text);
  return { text: s.text, replaced: false, ...(s.removed > 0 ? { fakeCodes: s.removed } : {}) };
}
