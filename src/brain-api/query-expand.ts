/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 06:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-Mb (doc 81 §4 + §10) — new file: the cell expands a free-text "ảnh / tài liệu nào có …" question
// into journal.find v2 args (terms · match · person · kinds), PURE, no model. Matching is on the folded form (lower case, no diacritics) so "truong hoc" and
// "trường học" hit the same group; the site folds every term again, so terms are sent as written in the group (with diacritics). Synonyms are a SMALL
// code-defined list (no planner, no model, TC-10 / R-DISPATCH). Nothing to expand ⇒ `expanded: false` and the caller keeps its old `q` call.
import { fold } from "./entry-meta.js";

/** small on purpose: each group = one idea; first entry is the canonical phrase */
export const SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ["trường học", "nhà trường", "học sinh", "khai giảng", "lớp học", "trường"],
  ["cây", "cây trồng", "cây cảnh", "vườn"],
  ["du lịch", "tour", "chuyến đi", "nghỉ dưỡng"],
  ["hợp đồng", "hđ", "contract", "thỏa thuận"],
  ["hóa đơn", "hoá đơn", "invoice", "bill", "biên lai"],
  ["công nợ", "khoản nợ", "nợ", "ghi nợ"],
  ["sức khỏe", "sức khoẻ", "bệnh viện", "khám bệnh", "đơn thuốc"],
  ["báo giá", "bảng giá", "quotation"],
  ["sinh nhật", "tiệc", "liên hoan"],
  ["nhà đất", "bất động sản", "sổ đỏ", "căn hộ"],
];
/** members sent as terms but never a trigger on their own (folded): "thị trường" is not a school, "no" is not a debt */
const NO_TRIGGER = new Set(["truong", "no", "tiec"]);
/** dropped before a name (doc 81 §2 `norm`) */
export const HONORIFICS = ["anh", "chị", "chi", "cô", "co", "chú", "chu", "em", "bác", "bac", "ông", "ong", "bà", "ba", "cậu", "dì", "mr", "mrs", "ms"];
const HONOR_FOLDED = new Set(HONORIFICS.map(fold));
/** the "what kind of row" words ⇒ kinds (doc 81 §10) */
const KIND_WORDS: readonly { words: readonly string[]; kinds: readonly string[] }[] = [
  { words: ["ảnh", "hình", "hình ảnh", "photo", "tấm ảnh"], kinds: ["common.photo", "media.image.output"] },
  { words: ["tài liệu", "văn bản", "file", "hồ sơ"], kinds: ["common.document", "media.document.output", "common.note"] },
  { words: ["công nợ"], kinds: ["fin.debt", "fin.cash"] },
];
/** filler words, compared WITH diacritics ("thì" is filler, "thị" in "thị trường" is not); the particle "nha" is left out: typed without diacritics it is "nhà" */
const STOP_VI = new Set(["tìm", "kiếm", "tra", "xem", "có", "gì", "nào", "những", "liên", "quan", "đến", "tới", "về", "cho", "mình", "giúp", "giùm", "với", "hộ", "ơi", "nhé", "ạ", "đi", "lại", "lưu", "đã", "trong", "sổ", "của", "là", "thì", "mà", "này", "kia", "đó", "ở", "đâu", "không", "chưa", "nhớ", "lần", "trước", "cái", "chiếc", "một", "các", "mấy", "được", "ấy", "đang", "chụp", "gửi", "hôm", "nay", "qua", "tất", "cả", "giờ", "rồi", "anh", "chị", "em", "tôi", "bác", "cô", "chú", "ông", "bà", "sếp", "boss"]);
/** the same for a word typed WITHOUT diacritics — only the unambiguous ones (no "nha", "thi", "ma", "da", "do", "so", "ho", "ca", "lan") */
const STOP_ASCII = new Set(["tim", "kiem", "tra", "xem", "co", "gi", "nao", "nhung", "lien", "quan", "den", "toi", "ve", "cho", "minh", "giup", "gium", "voi", "oi", "nhe", "a", "di", "lai", "luu", "trong", "cua", "la", "nay", "kia", "dau", "khong", "chua", "truoc", "cai", "chiec", "mot", "cac", "may", "duoc", "dang", "chup", "gui", "hom", "qua", "tat", "roi", "anh", "chi", "em", "bac", "ong", "sep", "boss"]);
const SEPARATORS = new Set([",", ";", "/", "và", "va", "hoặc", "hoac", "hay"]);
const isStop = (w: string): boolean => STOP_VI.has(w) || (w === fold(w) && STOP_ASCII.has(w));

export type FindExpansion = { expanded: boolean; terms: string[]; match: "all" | "any"; person?: { name: string }; kinds?: string[] };

const has = (hay: string, needle: string): boolean => (` ${hay} `).includes(` ${needle} `);

/** "ông Phương Nam" ⇒ "Phương Nam": an honorific followed by 1-3 capitalised words; never a digit run (R-CID-11). Pure. */
export function personOf(text: string): string {
  const words = text.replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
  for (let i = 0; i < words.length - 1; i++) {
    if (!HONOR_FOLDED.has(fold(words[i]!))) continue;
    const name: string[] = [];
    for (let j = i + 1; j < words.length && name.length < 3; j++) {
      const w = words[j]!;
      if (!/^\p{Lu}/u.test(w) || /\d/.test(w)) break;
      name.push(w);
    }
    if (name.length) return name.join(" ");
  }
  return "";
}

/** One question ⇒ journal.find v2 args. Pure. */
export function expandFindQuery(question: string): FindExpansion {
  const raw = String(question ?? "").slice(0, 300).normalize("NFC");
  const person = personOf(raw);
  // kinds are read WITH diacritics ("ảnh" is a photo, "anh" is a person) — the fold comes after
  let tokens = raw.toLowerCase().replace(/[^\p{L}\p{N}\s,;/]/gu, " ").replace(/([,;/])/g, " $1 ").split(/\s+/).filter(Boolean);
  if (person) {
    const p = person.toLowerCase().split(/\s+/);
    for (let i = 0; i + p.length <= tokens.length; i++) {
      if (p.every((w, k) => tokens[i + k] === w)) {
        const from = i > 0 && HONOR_FOLDED.has(fold(tokens[i - 1]!)) ? i - 1 : i;
        tokens = [...tokens.slice(0, from), ...tokens.slice(i + p.length)];
        break;
      }
    }
  }
  let lower = tokens.join(" ");
  const kinds: string[] = [];
  for (const k of KIND_WORDS) {
    for (const w of k.words) {
      if (has(lower, w)) {
        for (const kind of k.kinds) if (!kinds.includes(kind)) kinds.push(kind);
        lower = ` ${lower} `.split(` ${w} `).join(" ").trim();
      }
    }
  }
  // segments on "," ";" "/" "và" "hoặc" "hay"; fillers dropped on the diacritic form; then folded
  const segments: string[] = [];
  let cur: string[] = [];
  for (const w of lower.split(/\s+/).filter(Boolean)) {
    if (SEPARATORS.has(w)) {
      segments.push(fold(cur.join(" ")));
      cur = [];
    } else if (!isStop(w)) cur.push(w);
  }
  segments.push(fold(cur.join(" ")));
  const terms: string[] = [];
  let synonyms = false;
  const push = (t: string): void => {
    if (terms.length < 12 && !terms.some((x) => fold(x) === fold(t))) terms.push(t);
  };
  for (const phrase of segments) {
    if (!phrase) continue;
    const triggers = (g: readonly string[]): string[] => g.map(fold).filter((s) => !NO_TRIGGER.has(s) && has(phrase, s));
    const group = SYNONYM_GROUPS.find((g) => triggers(g).length > 0);
    if (group) {
      synonyms = true;
      // the longest member that matched is cut out; what is left of the phrase ("hợp đồng THUÊ") stays a term of its own (scored higher when both hit)
      const hit = triggers(group).sort((a, b) => b.length - a.length)[0]!;
      const left = ` ${phrase} `.replace(` ${hit} `, " ").trim();
      if (left) push(left);
      for (const s of group) push(s);
    } else push(phrase);
  }
  const out: FindExpansion = { expanded: synonyms || !!person, terms, match: synonyms ? "any" : "all" };
  if (person) out.person = { name: person };
  if (kinds.length) out.kinds = kinds;
  return out;
}
