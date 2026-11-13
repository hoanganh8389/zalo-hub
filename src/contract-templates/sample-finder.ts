/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-18 13:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 K1 — tìm FILE MẪU để soạn hợp đồng: file .docx chủ vừa gửi → mẫu đã đăng ký → .docx khác trong kho chat. Thuần hàm. K2 (journal) cắm vào cùng giao diện `Sample`.

/**
 * Không dùng embedding (cron của site có thể chưa chạy xong cho file Zalo): chỉ khớp theo TÊN, không dấu. Nguồn và điểm (doc 82 §9.4):
 *   recent   `.docx` chủ gửi trong 60 phút: +100 (và +50 nếu lời lệnh nói "file này / mẫu này / vừa gửi / theo file")
 *   template mẫu đã đăng ký:                  +10 mỗi từ khoá khớp tên (tên mẫu hoặc tên file)
 *   chat     `.docx` khác trong kho chat:     +5 mỗi từ khoá khớp tên file
 * Chỉ đề cử khi điểm ≥ 5 hoặc thuộc `recent`. Chủ nói rõ "theo file này" ⇒ chỉ `recent`. Tối đa 6.
 */

export type Sample =
  | { source: "recent" | "chat"; name: string; fileName: string; relPath: string; savedAt: number; score: number; hits: number }
  | { source: "template"; name: string; fileName: string; templateId: string; savedAt: number; score: number; hits: number }
  // [2026-10-18 Johnny Chu - Chu Hoàng Anh] PHASE-0.120 K2 — hợp đồng đã lưu trong sổ (journal), lấy file gốc theo mã TL-…
  | { source: "journal"; name: string; fileName: string; docCode: string; savedAt: number; score: number; hits: number };

export type SampleDoc = { relPath: string; fileName: string; savedAt: number };
/** một hàng `doc` của gói doc_index (đã lọc quyền ở cell) */
export type SampleJournal = { code: string; title: string; kind: string; state: string; docDate: string; tags?: readonly string[] };
export type SampleTemplate = { id: string; name: string; fileName: string; savedAt: string };

const strip = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();

/** chữ lệnh và chữ nối: KHÔNG phải từ khoá của loại hợp đồng */
const STOP = new Set(
  [
    "soan", "lam", "lap", "tao", "viet", "chuan", "bi", "hop", "dong", "cho", "toi", "anh", "chi", "em", "giup", "nhe", "di", "voi", "theo", "mau", "file", "nay", "do", "vua", "gui", "moi", "mot", "ban", "cong", "ty",
    "khach", "hang", "cua", "va", "la", "de", "roi", "xong", "sau", "ben", "so", "tai", "lieu", "van", "thong", "thanh", "dung", "kem", "can", "muon", "ve", "tu", "co", "khong", "nua",
  ].map(strip),
);
// "hop dong" là chữ lệnh nhưng "hợp đồng" đứng một mình không phân biệt mẫu nào ⇒ bỏ; còn "dich vu du lich" giữ

/** từ khoá loại hợp đồng trong lời lệnh ("soạn hợp đồng dịch vụ du lịch cho công ty ABC" ⇒ dich, vu, du, lich). Tên khách sau "cho/với" bị cắt. */
export function keywordsOf(text: string): string[] {
  let t = strip(text);
  // "nha" bị bỏ khỏi chữ nối/chữ thừa: trùng với "nhà" (hợp đồng thuê nhà)
  // [2026-10-24 06:07 PM Johnny Chu - Chu Hoàng Anh] R-DIRECT-FIRST (owner 17:4x "soạn cho anh cái hợp đồng thuê nhà" ⇒ the real template in the register was not found):
  // the words BEFORE "hợp đồng" are the command ("soạn cho anh cái") — the cut below ran on them and kept nothing. Only what follows "hợp đồng" names the kind.
  const at = t.indexOf("hop dong");
  if (at >= 0) t = t.slice(at);
  t = t.replace(/\s+(cho|voi|gui|nhe|giup)\s+.*$/, " ").replace(/\d[\d./-]*/g, " ");
  return [...new Set(t.split(/[^a-z0-9]+/).filter((w) => w.length >= 2 && !STOP.has(w)))];
}

/** lời lệnh chỉ rõ file chủ vừa gửi */
export function mentionsRecentFile(text: string): boolean {
  return /(?:file|mau|tai lieu|hop dong)\s+(?:nay|vua gui|vua roi|do|tren)|theo file|theo mau nay|vua gui/.test(strip(text));
}

const hits = (keywords: readonly string[], ...names: string[]): number => {
  const hay = strip(names.join(" "));
  return keywords.filter((k) => hay.includes(k)).length;
};

export const MAX_SAMPLES = 6;
export const RECENT_MS = 60 * 60_000;

export function findSamples(input: {
  text: string;
  now: number;
  /** MỌI .docx trong kho chat của chủ (mới nhất trước hay không đều được) */
  chatDocs: readonly SampleDoc[];
  templates: readonly SampleTemplate[];
  journal?: readonly SampleJournal[];
}): Sample[] {
  const keywords = keywordsOf(input.text);
  const explicit = mentionsRecentFile(input.text);
  const out: Sample[] = [];
  const seen = new Set<string>();
  const stem = (f: string): string => strip(f).replace(/\.docx$/, "").replace(/[^a-z0-9]+/g, " ").trim();

  const recent = input.chatDocs.filter((d) => input.now - d.savedAt <= RECENT_MS).sort((a, b) => b.savedAt - a.savedAt);
  for (const d of recent) {
    const key = stem(d.fileName);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ source: "recent", name: d.fileName, fileName: d.fileName, relPath: d.relPath, savedAt: d.savedAt, score: 100 + (explicit ? 50 : 0) + 10 * hits(keywords, d.fileName), hits: hits(keywords, d.fileName) });
  }
  if (explicit && out.length > 0) return out.slice(0, MAX_SAMPLES);

  for (const t of input.templates) {
    const key = stem(t.fileName);
    const score = 10 * hits(keywords, t.name, t.fileName);
    // không có từ khoá nào (câu chỉ nói "soạn hợp đồng") và chỉ có ít mẫu: vẫn đề cử để chủ chọn
    const eligible = score >= 5 || (keywords.length === 0 && input.templates.length <= MAX_SAMPLES);
    if (!eligible || seen.has(`t:${t.id}`)) continue;
    seen.add(`t:${t.id}`);
    seen.add(key);
    out.push({ source: "template", name: t.name, fileName: t.fileName, templateId: t.id, savedAt: Date.parse(t.savedAt) || 0, score: Math.max(score, 5), hits: score / 10 });
  }

  // sổ tài liệu: hợp đồng đã lưu (kind biz.contract…) hoặc tên/thẻ nhắc hợp đồng/mẫu; điểm 5 mỗi từ khoá khớp tên + thẻ, +3 nếu kind là hợp đồng
  for (const j of input.journal ?? []) {
    if (!/^TL-[0-9]+$/.test(j.code) || /fail|error|lỗi/i.test(j.state)) continue;
    const isContract = /^biz[.]contract/.test(j.kind);
    if (!isContract && !/hop dong|mau|contract|template/.test(strip(`${j.title} ${(j.tags ?? []).join(" ")}`))) continue;
    const score = 5 * hits(keywords, j.title, ...(j.tags ?? [])) + (isContract ? 3 : 0);
    const key = stem(j.title);
    if (score < 5 && !(isContract && keywords.length === 0) || seen.has(key)) continue;
    seen.add(key);
    out.push({ source: "journal", name: j.title, fileName: j.title, docCode: j.code, savedAt: Date.parse(j.docDate) || 0, score: Math.max(score, 5), hits: hits(keywords, j.title, ...(j.tags ?? [])) });
  }

  const older = input.chatDocs.filter((d) => input.now - d.savedAt > RECENT_MS).sort((a, b) => b.savedAt - a.savedAt);
  for (const d of older) {
    const key = stem(d.fileName);
    const score = 5 * hits(keywords, d.fileName);
    if (score < 5 || seen.has(key)) continue;
    seen.add(key);
    out.push({ source: "chat", name: d.fileName, fileName: d.fileName, relPath: d.relPath, savedAt: d.savedAt, score, hits: score / 5 });
  }

  return out.sort((a, b) => b.score - a.score || b.savedAt - a.savedAt).slice(0, MAX_SAMPLES);
}

/**
 * [2026-10-18 04:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §11 — giám đốc không muốn bị hỏi lại "theo mẫu nào" khi vừa gửi file:
 * chọn THẲNG một mẫu khi rõ, chỉ trả null (⇒ hỏi chủ) khi thật sự không phân biệt được. Thuần hàm.
 *   1. mẫu khớp nhiều từ khoá nhất, duy nhất ⇒ mẫu đó ("soạn lại hợp đồng thanh toán tour Phương Nam" ⇒ hop-dong-thanh-toan-tour-phuong-nam.docx);
 *   2. hoà điểm (> 0) ⇒ file chủ vừa gửi mới nhất trong nhóm hoà; hoà mà không có file vừa gửi ⇒ hỏi;
 *   3. không từ khoá nào khớp ⇒ file .docx chủ vừa gửi (≤ 60 phút) mới nhất; không có ⇒ hỏi.
 */
export function pickSample(samples: readonly Sample[]): Sample | null {
  if (samples.length === 0) return null;
  const top = Math.max(...samples.map((s) => s.hits));
  const newestRecent = (list: readonly Sample[]): Sample | null => [...list].filter((s) => s.source === "recent").sort((a, b) => b.savedAt - a.savedAt)[0] ?? null;
  if (top > 0) {
    const best = samples.filter((s) => s.hits === top);
    return best.length === 1 ? best[0]! : newestRecent(best);
  }
  return newestRecent(samples);
}
