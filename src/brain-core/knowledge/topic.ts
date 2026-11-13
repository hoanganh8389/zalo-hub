// [2026-10-25 Johnny Chu - Chu Hoàng Anh] PHASE-0.136 S136-M5b (doc 50 §5, Q136-15 = 1) — the TOPIC words of a customer question for the site's
// "Câu hỏi chưa có kiến thức": never the sentence, never a name or a number. This is a privacy filter (what may leave the cell), not intent
// understanding: it keeps at most 5 plain content words and drops everything that could identify a person.

const MAX_WORDS = 5;

/** Forms of address (the word after them is often a name, so it goes too) */
const HONORIFICS = new Set(["anh", "chị", "chi", "em", "cô", "chú", "bác", "ông", "bà", "bạn", "cháu", "con", "dì", "cậu", "mợ", "thím", "a", "c", "e"]);

/** Function words and chat fillers that say nothing about the topic */
const STOP = new Set([
  "ạ", "ơi", "nhé", "nha", "nhá", "à", "ư", "hả", "hở", "vậy", "vay", "thế", "the", "đi", "luôn", "với", "voi", "và", "va", "của", "cua", "là", "la",
  "thì", "thi", "mà", "ma", "cho", "được", "duoc", "đc", "dc", "này", "nay", "kia", "đó", "do", "gì", "gi", "nào", "nao", "sao", "bao", "nhiêu", "nhieu",
  "không", "khong", "ko", "k", "có", "co", "hỏi", "hoi", "muốn", "muon", "cần", "can", "xin", "giúp", "giup", "vui", "lòng", "long", "shop", "ad", "admin",
  "mình", "minh", "tôi", "toi", "tui", "tớ", "to", "mấy", "may", "các", "cac", "những", "nhung", "một", "mot", "ở", "o", "đây", "day", "khi", "nếu", "neu",
  "về", "ve", "để", "de", "trong", "ra", "vào", "vao", "lên", "len", "rồi", "roi", "đã", "da", "sẽ", "se", "đang", "dang", "bên", "ben", "cũng", "cung",
  "ok", "oke", "dạ", "vâng", "ừ", "uh", "hi", "hello", "chào", "chao", "cảm", "ơn", "cam", "on", "thanks", "giá", "gia",
]);

/**
 * Pure. ≤ 5 lower-case words; drops URLs, e-mails, @mentions, any token with a digit, capitalised words after the first (names), forms of
 * address and the word right after one, stop words, 1-letter tokens. "" when nothing is left (the site then only counts the question).
 * Note: "giá" is a stop word on purpose — "giá bao nhiêu" alone carries no topic; the product word next to it does.
 */
export function customerTopicOf(text: string): string {
  const raw = String(text ?? "")
    .normalize("NFC")
    .replace(/https?:\/\/\S+|www\.\S+/giu, " ")
    .replace(/\S+@\S+/gu, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/u)
    .filter(Boolean);
  const out: string[] = [];
  let skipNext = false;
  raw.forEach((tok, i) => {
    if (out.length >= MAX_WORDS) return;
    const w = tok.toLocaleLowerCase("vi");
    if (skipNext) {
      skipNext = false;
      return;
    }
    if (HONORIFICS.has(w)) {
      skipNext = true;
      return;
    }
    if (/\p{N}/u.test(w)) return;
    if (i > 0 && /^\p{Lu}/u.test(tok)) return; // a capitalised word mid-sentence is most likely a name
    if (w.length < 2 || STOP.has(w)) return;
    if (!out.includes(w)) out.push(w);
  });
  return out.join(" ").slice(0, 60);
}
