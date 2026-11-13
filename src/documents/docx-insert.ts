/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-18 13:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 K6 — chèn ĐOẠN VĂN MỚI vào .docx GỐC (điều khoản chủ dặn thêm), tô nổi để chủ thấy ngay đây là đoạn thêm.

import { patchZip } from "./zip-patch.js";

/**
 * Chèn một đoạn `<w:p>` mới NGAY SAU đoạn nguyên văn `after`. Đoạn mới sao chép `<w:pPr>` của đoạn đó (cùng căn lề, giãn dòng) và chứa MỘT run tô vàng.
 *  - `after` khớp mờ khoảng trắng (như `fillDocx`), tìm trên chữ gộp của cả đoạn (các `<w:t>` ghép lại);
 *  - không có `after` hoặc không khớp ⇒ chỗ dự phòng: TRƯỚC đoạn chứa "đại diện" gần cuối văn bản (khối chữ ký), không có nữa ⇒ trước `<w:sectPr>` cuối thân;
 *  - nhiều mục chèn sau CÙNG một đoạn giữ đúng thứ tự đưa vào;
 *  - chỉ `word/document.xml`; không đụng bảng, ảnh, style, đầu/chân trang; KHÔNG tự đánh "Điều N".
 */

export type InsertItem = { after: string; text: string };
export type Placed = "after" | "fallback" | "failed";

const PARAGRAPH = /<w:p(?=[\s>])[\s\S]*?<\/w:p>/g;
const T_NODE = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g;
const PPR = /<w:pPr>[\s\S]*?<\/w:pPr>/;

const unesc = (s: string): string => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const squash = (s: string): string => s.replace(/[\s ]+/g, " ").trim().toLowerCase();

const textOf = (p: string): string => [...p.matchAll(T_NODE)].map((m) => unesc(m[1] ?? "")).join("");
const clean = (s: string): string => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/\s+/g, " ").trim();

/** đoạn mới: cùng pPr, một run tô vàng */
function newParagraph(source: string, text: string): string {
  const ppr = PPR.exec(source)?.[0] ?? "";
  return `<w:p>${ppr}<w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`;
}

type Para = { start: number; end: number; xml: string; text: string };

function paragraphsOf(xml: string): Para[] {
  const out: Para[] = [];
  for (const m of xml.matchAll(PARAGRAPH)) out.push({ start: m.index!, end: m.index! + m[0].length, xml: m[0], text: squash(textOf(m[0])) });
  return out;
}

/**
 * @returns file mới + chỗ đặt của TỪNG mục (cùng thứ tự đầu vào). `failed` = không tìm được chỗ nào (file không có `word/document.xml` hợp lệ).
 */
export function insertParagraphsAfter(data: Buffer, items: readonly InsertItem[]): { data: Buffer; placed: Placed[] } {
  const placed: Placed[] = items.map(() => "failed");
  const todo = items.map((it, i) => ({ i, after: squash(it.after ?? ""), text: clean(it.text) })).filter((x) => x.text !== "");
  if (todo.length === 0) return { data, placed };

  const patched = patchZip(
    data,
    (name) => name === "word/document.xml",
    (_name, raw) => {
      let xml = raw.toString("utf8");
      const paras = paragraphsOf(xml);
      if (paras.length === 0) return raw;
      // vị trí chèn → danh sách đoạn mới (theo thứ tự đưa vào); chèn từ cuối lên đầu để vị trí không lệch
      const inserts = new Map<number, string[]>();
      const add = (at: number, p: string): void => void inserts.set(at, [...(inserts.get(at) ?? []), p]);
      const signature = [...paras].reverse().find((p) => p.text.includes("đại diện") || p.text.includes("dai dien"));
      const bodyEnd = xml.lastIndexOf("<w:sectPr");
      for (const t of todo) {
        const hit = t.after ? paras.find((p) => p.text.includes(t.after)) : undefined;
        if (hit) {
          add(hit.end, newParagraph(hit.xml, t.text));
          placed[t.i] = "after";
        } else if (signature) {
          add(signature.start, newParagraph(signature.xml, t.text));
          placed[t.i] = "fallback";
        } else if (bodyEnd > 0) {
          add(bodyEnd, newParagraph(paras[paras.length - 1]!.xml, t.text));
          placed[t.i] = "fallback";
        }
      }
      for (const at of [...inserts.keys()].sort((a, b) => b - a)) xml = xml.slice(0, at) + inserts.get(at)!.join("") + xml.slice(at);
      return Buffer.from(xml, "utf8");
    },
  );
  return { data: patched.data, placed };
}

/** chữ của file .docx thân văn bản, từng đoạn (để kiểm/hiển thị) */
export function docxParagraphTexts(data: Buffer): string[] {
  let xml = "";
  patchZip(data, (n) => n === "word/document.xml", (_n, raw) => ((xml = raw.toString("utf8")), raw));
  return paragraphsOf(xml).map((p) => unesc(textOf(p.xml)));
}
