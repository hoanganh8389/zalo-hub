/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-17 11:17 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT2 — new file: thay chữ trong .docx GỐC (giữ định dạng), thay theo cả đoạn văn (ghép các run), một lượt.

import { patchZip } from "./zip-patch.js";

/**
 * PHASE-0.120 doc 70 D120-21 - thay `find` → `replace` trong file .docx có sẵn mà KHÔNG đổi định dạng.
 *
 * Bẫy chính: Word tách một cụm chữ thành nhiều "run" (`<w:r><w:t>`) tuỳ ý (đổi font giữa chừng, kiểm chính tả, lịch sử sửa): "Công ty ABC" có thể nằm ở
 * 3 run. Tìm trong từng `<w:t>` riêng sẽ HỤT. Nên: gom chữ cả ĐOẠN VĂN (`<w:p>`), tìm trên chuỗi gộp, rồi ghi lại — chỗ khớp đặt vào run chứa ký tự ĐẦU của
 * chỗ khớp (kế thừa định dạng của run đó), các ký tự còn lại của chỗ khớp ở run khác bị xoá.
 *
 * Quy ước:
 *   - nhiều cặp thay được xét CÙNG LÚC trên bản gốc, ưu tiên khớp dài hơn rồi từ trái sang phải, không chồng lấn ⇒ giá trị mới KHÔNG BAO GIỜ bị thay lần hai
 *     (tên khách mới chứa chữ của một trường khác thì không bị đụng);
 *   - `<w:tab/>`, `<w:br/>`, `<w:cr/>` chặn khớp: chữ hai bên một dấu tab không được dính thành một cụm;
 *   - chỉ thân văn bản, đầu trang, chân trang, chú thích; không đụng style, bảng, ảnh, thuộc tính.
 */

export type Replacement = { find: string; replace: string };

const PARTS = /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/;
const PARAGRAPH = /<w:p(?=[\s>])[\s\S]*?<\/w:p>/g;
const T_NODE = /<w:t(\s[^>]*)?>([^<]*)<\/w:t>/g;
const SENTINEL = "\u0001";

/** mẫu tìm: khoảng trắng trong `find` khớp MỌI loại khoảng trắng liền nhau (Word hay chèn dấu cách kép, dấu cách không ngắt) */
const finder = (find: string): RegExp => new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "[\\s\\u00a0]+"), "g");

const unesc = (s: string): string => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

type TNode = { start: number; end: number; attrs: string; text: string };

function tNodes(p: string): TNode[] {
  const out: TNode[] = [];
  for (const m of p.matchAll(T_NODE)) out.push({ start: m.index!, end: m.index! + m[0].length, attrs: m[1] ?? "", text: unesc(m[2] ?? "") });
  return out;
}

/** Thay trong MỘT đoạn văn. `counts[i]` cộng thêm số chỗ thay của cặp i. */
function fillParagraph(p: string, reps: readonly Replacement[], counts: number[]): string {
  const nodes = tNodes(p);
  if (nodes.length === 0) return p;

  // chuỗi gộp + bản đồ ký tự → (node, vị trí trong node); dấu tab/xuống dòng giữa hai node chèn SENTINEL (không thuộc node nào)
  let full = "";
  const where: { n: number; o: number }[] = [];
  nodes.forEach((node, n) => {
    if (n > 0 && /<w:(tab|br|cr|noBreakHyphen)\b/.test(p.slice(nodes[n - 1]!.end, node.start))) {
      full += SENTINEL;
      where.push({ n: -1, o: -1 });
    }
    for (let o = 0; o < node.text.length; o++) where.push({ n, o });
    full += node.text;
  });

  // mọi chỗ khớp của mọi cặp, rồi chọn: bắt đầu sớm trước, dài trước, không chồng lấn
  const cands: { s: number; e: number; rep: number }[] = [];
  reps.forEach((r, rep) => {
    if (!r.find.trim()) return;
    for (const m of full.matchAll(finder(r.find.trim()))) cands.push({ s: m.index!, e: m.index! + m[0].length, rep });
  });
  if (cands.length === 0) return p;
  cands.sort((a, b) => a.s - b.s || b.e - b.s - (a.e - a.s));
  const chosen: typeof cands = [];
  let cursor = 0;
  for (const c of cands) {
    if (c.s < cursor) continue;
    chosen.push(c);
    cursor = c.e;
  }

  const chars = nodes.map((n) => Array.from({ length: n.text.length }, (_, i) => n.text[i]!));
  const touched = new Set<number>();
  for (const c of chosen) {
    counts[c.rep] = (counts[c.rep] ?? 0) + 1;
    let first = true;
    for (let i = c.s; i < c.e; i++) {
      const w = where[i]!;
      if (w.n < 0) continue;
      chars[w.n]![w.o] = first ? reps[c.rep]!.replace : "";
      first = false;
      touched.add(w.n);
    }
  }

  let out = p;
  for (let n = nodes.length - 1; n >= 0; n--) {
    if (!touched.has(n)) continue;
    const node = nodes[n]!;
    const attrs = /xml:space=/.test(node.attrs) ? node.attrs : `${node.attrs} xml:space="preserve"`;
    out = `${out.slice(0, node.start)}<w:t${attrs}>${esc(chars[n]!.join(""))}</w:t>${out.slice(node.end)}`;
  }
  return out;
}

/**
 * @returns file mới + số chỗ đã thay của TỪNG cặp (cùng thứ tự đầu vào). Cặp không tìm thấy ⇒ 0 (người gọi quyết định đó là lỗi hay không).
 */
export function fillDocx(data: Buffer, reps: readonly Replacement[]): { data: Buffer; counts: number[] } {
  const counts = reps.map(() => 0);
  const clean = reps.map((r) => ({ find: r.find.replace(/[\u0000-\u001f]/g, ""), replace: r.replace.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/[\r\n]+/g, " ") }));
  const patched = patchZip(
    data,
    (name) => PARTS.test(name),
    (_name, raw) => Buffer.from(raw.toString("utf8").replace(PARAGRAPH, (p) => fillParagraph(p, clean, counts)), "utf8"),
  );
  return { data: patched.data, counts };
}
