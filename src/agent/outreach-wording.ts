/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
/**
 * [2026-10-18 00:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-N1 (doc 80 D120-32…34) — viết lại lời chủ cho tự nhiên: sửa chính tả + ngữ khí, thêm tối đa ~30%, KHÔNG phịa.
 * Model chỉ viết CHỮ (một lời gọi nhỏ, không tool); mọi thứ nó trả về đi qua `polishGuard` bằng mã: độ dài ≤ 1,3× gốc + 40 ký tự, mọi số/giờ của gốc phải còn và không có số mới,
 * không link/email mới, không tên riêng mới ngoài người nhận. Không qua hàng rào / lỗi / quá giờ ⇒ đường lùi tất định `fixBasics` (dọn chữ bằng bảng nhỏ). Pure module (LLM tiêm vào).
 */

/** `opts`: lời gọi dài (hợp đồng: danh sách trường ≈ 3500 token) xin thêm token/thời gian; mặc định 500 token cho lời gọi ngắn của luồng gửi thay */
export type SmallLlm = (system: string, user: string, opts?: { maxTokens?: number; timeoutMs?: number }) => Promise<string>;

const strip = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();

/** Lỗi gõ thiếu dấu hay gặp (cả từ, không phân biệt hoa thường). Chỉ những từ KHÔNG nhập nhằng; "toi" chỉ sửa sau giờ ("20h toi") vì có thể là "tôi". */
const WORD_FIX: Record<string, string> = {
  hop: "họp",
  nhe: "nhé",
  nha: "nha",
  ko: "không",
  khong: "không",
  dc: "được",
  duoc: "được",
  ngay: "ngày",
  sang: "sáng",
  chieu: "chiều",
  nho: "nhớ",
  bao: "báo",
  cao: "cáo",
  nop: "nộp",
  tai: "tài",
  lieu: "liệu",
};
// "bao cao" ⇒ "báo cáo", "nop bao cao", "tai lieu": chỉ sửa khi CẢ CỤM thiếu dấu (một từ lẻ như "cao"/"bao" quá nhập nhằng)
const PHRASE_FIX: [RegExp, string][] = [
  [/(?<!\p{L})ngay mai(?!\p{L})/giu, "ngày mai"],
  [/(?<!\p{L})hom nay(?!\p{L})/giu, "hôm nay"],
  [/(?<!\p{L})toi nay(?!\p{L})/giu, "tối nay"],
  [/(?<!\p{L})sang mai(?!\p{L})/giu, "sáng mai"],
  [/(?<!\p{L})chieu nay(?!\p{L})/giu, "chiều nay"],
  [/(?<!\p{L})nop bao cao(?!\p{L})/giu, "nộp báo cáo"],
  [/(?<!\p{L})bao cao(?!\p{L})/giu, "báo cáo"],
  [/(?<!\p{L})tai lieu(?!\p{L})/giu, "tài liệu"],
  [/(?<!\p{L})buoi hop(?!\p{L})/giu, "buổi họp"],
  [/(?<!\p{L})(\d{1,2}\s?(?:h|giờ)(?:\s?\d{2})?)\s+toi(?!\p{L})/giu, "$1 tối"],
];
const SAFE_WORDS = new Set(["hop", "nhe", "ko", "dc", "khong"]); // từ lẻ an toàn để sửa một mình

const cap = (s: string): string => (s ? s.charAt(0).toLocaleUpperCase("vi") + s.slice(1) : s);

/** Đường lùi tất định: dọn khoảng trắng, sửa lỗi quen, viết hoa đầu câu, thêm dấu chấm cuối. Không thêm bất kỳ thông tin nào. */
export function fixBasics(text: string): string {
  let t = text.normalize("NFC").replace(/\s+/g, " ").trim();
  if (!t) return t;
  for (const [re, to] of PHRASE_FIX) t = t.replace(re, to);
  t = t.replace(/(?<!\p{L})(\p{L}+)(?!\p{L})/gu, (w) => {
    const k = strip(w);
    if (!SAFE_WORDS.has(k) || !(k in WORD_FIX)) return w;
    const fixed = WORD_FIX[k]!;
    return w === w.toUpperCase() && w.length > 1 ? fixed.toUpperCase() : fixed;
  });
  t = cap(t);
  if (!/[.!?…)\]"”\u{1F300}-\u{1FAFF}☀-➿]$/u.test(t)) t += ".";
  return t;
}

const digitsOf = (s: string): string[] => s.match(/\d+/g) ?? [];

/** Hàng rào bằng mã cho bản model viết lại. `allowedNames`: tên người nhận được phép xuất hiện (chào "chị Trang"). */
export function polishGuard(original: string, polished: string, allowedNames: readonly string[] = []): { ok: true } | { ok: false; why: string } {
  const o = original.normalize("NFC").trim();
  const p = polished.normalize("NFC").trim();
  if (!p) return { ok: false, why: "empty" };
  if (p.length > Math.ceil(o.length * 1.3) + 40) return { ok: false, why: "too_long" };
  const url = /(?:https?:\/\/|www\.)\S+|\S+@\S+\.\S+/gi;
  const oUrls = new Set((o.match(url) ?? []).map((u) => u.toLowerCase()));
  for (const u of p.match(url) ?? []) if (!oUrls.has(u.toLowerCase())) return { ok: false, why: "new_link" };
  const od = digitsOf(o);
  const pd = digitsOf(p);
  for (const d of pd) if (!od.includes(d)) return { ok: false, why: `new_number:${d}` };
  for (const d of od) if (!p.includes(d)) return { ok: false, why: `lost_number:${d}` };
  // tên riêng: từ viết hoa KHÔNG đứng đầu câu phải có trong gốc hoặc là tên người nhận
  const known = new Set([...strip(o).split(/[^a-z0-9]+/), ...allowedNames.flatMap((n) => strip(n).split(/[^a-z0-9]+/))].filter(Boolean));
  const FREE = new Set(["zalo", "ok", "ạ", "a"]);
  for (const sentence of p.split(/[.!?\n]+\s*/)) {
    const words = sentence.split(/\s+/).filter(Boolean);
    for (let i = 1; i < words.length; i++) {
      const w = words[i]!.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
      if (!w || !/^\p{Lu}/u.test(w)) continue;
      const k = strip(w);
      if (!known.has(k) && !FREE.has(k)) return { ok: false, why: `new_name:${w}` };
    }
  }
  return { ok: true };
}

const POLISH_SYSTEM =
  "Bạn viết lại một tin nhắn Zalo của CHỦ gửi cho người khác. Giữ nguyên ý, sửa chính tả và dấu, viết câu tự nhiên, lịch sự, đúng giọng người Việt. " +
  "Xưng hô theo lời chủ; lời chủ không nói rõ thì dùng \"mình\" và gọi người nhận bằng chị/anh + tên nếu có. " +
  "Được thêm TỐI ĐA khoảng 30%: một lời chào ngắn, \"ạ\", \"nhé\". " +
  "TUYỆT ĐỐI KHÔNG thêm giờ, ngày, địa điểm, link, số điện thoại, tên người, lý do hay bất kỳ thông tin mới nào; không bỏ giờ/số của chủ; không đổi ý. " +
  "Không ký tên (hệ thống tự ký). Chỉ trả về đúng nội dung tin, một đoạn ngắn, không giải thích, không đặt trong dấu ngoặc kép.";

const POLISH_SELF_SYSTEM =
  "Bạn viết lời NHẮC gửi cho chính chủ (người ra lệnh). Giữ nguyên ý, sửa chính tả và dấu, câu ngắn gọn thân thiện, gọi chủ là \"Boss\". " +
  "TUYỆT ĐỐI KHÔNG thêm giờ, ngày, địa điểm, tên người hay thông tin mới; không bỏ số/giờ của chủ. Chỉ trả về đúng lời nhắc, một câu, không giải thích, không ngoặc kép.";

function cleanLlmText(raw: string): string {
  let t = raw.normalize("NFC").trim();
  t = t.replace(/^```[a-z]*\n?|```$/gim, "").trim();
  t = t.replace(/^(?:tin nhắn|nội dung|lời nhắc|bản viết lại)\s*[:：]\s*/i, "");
  t = t.replace(/^[“"«]\s*|\s*[”"»]$/g, "");
  t = t.replace(/\*\*|__/g, "");
  return t.trim();
}

export type PolishResult = { text: string; via: "llm" | "fallback" | "raw"; why?: string };

/**
 * Viết lại lời chủ. `raw` = chủ đòi "nguyên văn" ⇒ chỉ dọn chữ bằng mã. `llm` vắng/lỗi/quá giờ/không qua hàng rào ⇒ `fixBasics`.
 */
export async function polishMessage(o: { original: string; recipients: readonly string[]; llm?: SmallLlm; raw?: boolean; audience?: "recipient" | "owner"; timeoutMs?: number }): Promise<PolishResult> {
  const fallback = (why: string): PolishResult => ({ text: fixBasics(o.original), via: "fallback", why });
  if (o.raw) return { text: fixBasics(o.original), via: "raw" };
  if (!o.llm) return fallback("no_llm");
  try {
    const user = `Lời chủ: «${o.original.trim()}»\n${o.audience === "owner" ? "Người nhận: chính chủ" : `Người nhận: ${o.recipients.join(", ") || "(không rõ)"}`}`;
    const timeout = new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), o.timeoutMs ?? 8000).unref?.());
    const out = cleanLlmText(await Promise.race([o.llm(o.audience === "owner" ? POLISH_SELF_SYSTEM : POLISH_SYSTEM, user), timeout]));
    const g = polishGuard(o.original, out, o.recipients);
    if (!g.ok) return fallback(g.why);
    return { text: out, via: "llm" };
  } catch (err) {
    return fallback(err instanceof Error ? err.message : "error");
  }
}

/** Bản viết lại khác gốc nhiều (độ dài lệch > 15% hoặc khác đáng kể) ⇒ cell nhắc chủ "gõ nguyên văn nếu muốn giữ đúng câu của anh" */
export function differsALot(original: string, polished: string): boolean {
  const o = strip(original).replace(/[^a-z0-9]+/g, " ").trim();
  const p = strip(polished).replace(/[^a-z0-9]+/g, " ").trim();
  if (o === p) return false;
  const ow = new Set(o.split(" "));
  const pw = p.split(" ");
  const shared = pw.filter((w) => ow.has(w)).length;
  return shared / Math.max(ow.size, 1) < 0.85 || Math.abs(p.length - o.length) / Math.max(o.length, 1) > 0.15;
}
