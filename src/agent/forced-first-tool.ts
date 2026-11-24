/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
/**
 * [2026-10-17 10:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — live Zalo 21:36 → 22:23 (turns 12568…12581, deepseek-chat, effort low, ~73k input tokens): the owner said
 * "tìm trong danh bạ những người tên Trang Hana", "tìm 097387", "gửi lại đi" and EVERY turn ended with `toolCalls: []` although `find_recipient` was in the schema
 * (the "Tool gửi thay vắng khỏi schema" log never fired). A prompt rule did not move the model, and a net on the final text always loses to the next made-up sentence.
 * So the first step of such a turn is FORCED to `find_recipient` — the same `toolChoice: { type: "tool" }` mechanism the skill-file wrap-up already uses.
 * Only step 0, only when the tool is really offered (owner + 1-1 + Zalo), only for a narrow set of owner phrasings; afterwards the model chooses freely.
 * Pure module.
 */

export const FORCED_LOOKUP_TOOL = "find_recipient";

const TITLE_ANY = String.raw`(?:chị|em|bạn|cô|chú|bác|nhóm|công\s+ty|khách)`;
const SEND_VERB = String.raw`(?<!\p{L})(?:nhắn|gửi|báo|nhắc)(?!\p{L})`;
/** "tìm / tra / kiếm … danh bạ" */
const LOOKUP_BOOK = /(?<!\p{L})(?:tìm|tra|kiếm)(?!\p{L})[^.\n]{0,40}danh\s*bạ/iu;
/** a short command "tìm Hana thôi", "em tìm Trang Hana", "tìm 097387" — the object is a Capitalised name or ≥ 5 digits */
const SHORT_FIND = /^[^\p{L}\p{N}]*(?:em\s+)?tìm\s+(?:(?:\p{Lu}[\p{L}]*)(?:\s+\p{Lu}[\p{L}]*){0,3}|\d[\d\s.+-]{4,})(?:\s+(?:thôi|đi|nhé|nha|giúp\s+anh))?[^\p{L}\p{N}]*$/iu;
/** "nhắn / gửi / báo / nhắc [cho|tới|đến|vào] <title> <Capitalised name>" or "… cho|tới|đến|vào <Capitalised name>". The name MUST be capitalised: "ok, em nhắn cho chị ý nhé" is the owner's go-ahead
 *  of an existing draft (must not re-run a lookup) and "gửi cho anh file này" is the owner himself. Checked with the `i` flag stripped (see forcedFirstTool). */
const SEND_TO = new RegExp(
  String.raw`${SEND_VERB}[^.\n]{0,60}?(?<!\p{L})(?:(?:cho|tới|đến|vào)\s+)?(?:${TITLE_ANY}|anh)\s+\p{Lu}[\p{L}]*|${SEND_VERB}[^.\n]{0,60}?(?<!\p{L})(?:cho|tới|đến|vào)\s+\p{Lu}[\p{L}]*`,
  "iu",
);
/** "nhắn <phone>" / "gửi cho 0973…" */
const SEND_PHONE = new RegExp(String.raw`${SEND_VERB}[^.\n]{0,60}?\d[\d\s.+-]{7,}`, "iu");

/** the tool to force on step 0, or undefined (let the model choose) */
export function forcedFirstTool(input: { text: string; offeredToolKeys: readonly string[]; stepNumber: number }): string | undefined {
  if (input.stepNumber !== 0) return undefined;
  if (!input.offeredToolKeys.includes(FORCED_LOOKUP_TOOL)) return undefined;
  const t = input.text.normalize("NFC").trim();
  if (t === "" || t.length > 600) return undefined;
  // the "anh Nam" / "Trang Hana" rules need REAL capitals: the `i` flag would make \p{Lu} match lowercase, so those two are checked with the flag stripped
  const tl = t.charAt(0).toLowerCase() + t.slice(1); // "Tìm Hana" / "Nhắn cho …" at the start of a message
  const strict = (re: RegExp) => new RegExp(re.source, re.flags.replace("i", "")).test(tl);
  if (LOOKUP_BOOK.test(t) || SEND_PHONE.test(t)) return FORCED_LOOKUP_TOOL;
  if (strict(SHORT_FIND)) return FORCED_LOOKUP_TOOL;
  if (strict(SEND_TO)) return FORCED_LOOKUP_TOOL;
  return undefined;
}

/**
 * [2026-10-17 11:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — `toolChoice` ép tên tool bị provider từ chối (OpenRouter 400 ở lượt 12588 và 12590), nên cell KHÔNG ép model nữa mà TỰ CHẠY `find_recipient`
 * bằng mã trước lượt LLM rồi đưa kết quả thật vào system. Hàm này tách từ khoá tra từ lời chủ: số (≥ 5 chữ số) + các từ viết hoa (tên riêng), bỏ chữ "tìm / danh bạ / chị tên …".
 */
const QUERY_STOP = new Set(
  ["tìm", "tra", "kiếm", "nhắn", "gửi", "báo", "nhắc", "zalo", "em", "anh", "chị", "bạn", "cô", "chú", "bác", "nhóm", "khách", "danh", "bạ", "số", "ok"].map((w) => w.normalize("NFC")),
);
const QUERY_NOISE = /(?<!\p{L})(?:tìm|tra|kiếm|trong|danh\s*bạ|của\s+em|của\s+anh|giúp|giùm|dùm|hộ|những|người|chị|anh|em|bạn|cô|chú|bác|tên|là|nhắn|gửi|báo|nhắc|cho|riêng|số|thôi|đi|nhé|nha|ạ|vào|tới|đến)(?!\p{L})/giu;

export function lookupQueryOf(text: string): string | undefined {
  const t = text.normalize("NFC");
  const tokens = t.split(/[\s,;:!?"'()]+/).filter(Boolean);
  const picked = tokens.filter((w) => {
    const bare = w.replace(/[.+-]/g, "");
    if (/^\d{5,}$/.test(bare)) return true;
    return /^\p{Lu}/u.test(w) && !QUERY_STOP.has(w.toLowerCase());
  });
  let q = picked.join(" ").trim();
  if (!q) q = t.replace(QUERY_NOISE, " ").replace(/\s+/g, " ").trim();
  if (!q) return undefined;
  return q.slice(0, 80);
}

/**
 * [2026-10-17 11:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — a message that ONLY asks to look somebody up ("tìm trong danh bạ …", "tìm Hana") - its answer is fully determined by the lookup,
 * so agent-loop sends the cell's own listing (lookup-reply.ts). A send request ("nhắn anh Nam …") is NOT pure: the model still has to write the draft.
 */
export function isPureLookup(text: string): boolean {
  const t = text.normalize("NFC").trim();
  if (t === "" || t.length > 200) return false;
  if (new RegExp(SEND_VERB, "iu").test(t)) return false;
  if (LOOKUP_BOOK.test(t)) return true;
  const tl = t.charAt(0).toLowerCase() + t.slice(1);
  return new RegExp(SHORT_FIND.source, SHORT_FIND.flags.replace("i", "")).test(tl);
}
