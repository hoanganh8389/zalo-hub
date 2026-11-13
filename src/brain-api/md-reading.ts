/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 09:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B12 (doc 20 §4, D140-6) — new file: the vault Markdown of one read file, `md-reading@1`, built by CODE (no model call). PURE.
// The site owns the frontmatter (twin-vault@1, VA-2: a body can never bring its own) and quotes ai_notes as "Ghi chú AI (không phải văn bản gốc)" (VA-3), so:
//   body_md  = the SOURCE's own words, by page ("### Trang n" headings only, nothing invented)
//   ai_notes = what the machine made of it: Tóm tắt (about + points) · Thông tin chính (fields, ⚠ where unsure) · Chỗ chưa đọc rõ (failed / pending pages)
// The `read.doc` part of the frontmatter is projected by the site from meta.doc / meta.read (S140-L2).
import { DOC_TYPE_INFO, type DocMeta } from "./doc-meta.js";

export const MD_READING_CONTRACT = "md-reading@1";
const NOTES_MAX = 7900;

export type MdReadingInput = {
  about?: string;
  points?: readonly string[];
  doc?: DocMeta | null;
  pages?: readonly { n: number; text: string; method?: string }[];
  /** plain text when the source is not paged (office / text / one image) */
  text?: string;
  pagesTotal?: number;
  pagesFailed?: readonly number[];
  pending?: readonly number[];
};

const money = (n: number, cur = "VND"): string => `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ".")}${cur === "VND" ? " đ" : ` ${cur}`}`;
const dmy = (iso: string): string => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso);
const cell = (s: string): string => s.replace(/\|/g, "/").replace(/\s+/g, " ").trim();
/** "seller_tax_id" ⇒ "Seller tax id" for fields without a Vietnamese label */
const FIELD_LABEL: Record<string, string> = {
  number: "Số", series: "Ký hiệu", seller_name: "Bên bán", seller_tax_id: "MST bên bán", buyer_name: "Bên mua", buyer_tax_id: "MST bên mua", subtotal: "Cộng tiền hàng",
  vat_rate: "Thuế suất", vat: "Tiền thuế", total: "Tổng thanh toán", payment_method: "Hình thức thanh toán", paid: "Đã trả", payer: "Người nộp", payee: "Người nhận",
  reason: "Lý do", amount: "Số tiền", amount_words: "Số tiền bằng chữ", shop: "Nơi bán", valid_until: "Hiệu lực đến", from_name: "Bên báo giá", to_name: "Gửi tới",
  customer_name: "Khách", remaining: "Còn nợ", kind: "Loại", party_a: "Bên A", party_b: "Bên B", signed_on: "Ngày ký", effective_until: "Hiệu lực đến", value: "Giá trị",
  payment_schedule: "Lịch thanh toán", penalty: "Phạt", delivery_due: "Hạn bàn giao", drawing_title: "Tên bản vẽ", drawing_number: "Số hiệu", project: "Công trình / dự án",
  scale: "Tỉ lệ", sheet_size: "Khổ giấy", drawn_by: "Người vẽ", checked_by: "Người kiểm", approved_by: "Người duyệt", revision: "Lần sửa", full_name: "Họ tên",
  job_title: "Chức danh", company: "Công ty", phone: "Điện thoại", email: "Email", address: "Địa chỉ", website: "Website", need: "Nhu cầu", doc_kind: "Loại giấy",
  birth_date: "Ngày sinh", id_last4: "Số giấy (4 số cuối)", expires_on: "Hết hạn", bank: "Ngân hàng", period: "Kỳ", date: "Ngày",
};
const labelOf = (k: string): string => FIELD_LABEL[k] ?? k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

function scalar(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Math.abs(v) >= 1000 ? money(v) : String(v);
  if (typeof v === "boolean") return v ? "có" : "không";
  return String(v);
}

/** the "Thông tin chính" rows: type, date, parties, totals, dues, then scalar fields; list fields as small tables. Pure. */
export function keyFactsMarkdown(doc: DocMeta): string {
  const unsure = new Set((doc.uncertain ?? []).map((u) => u.split(".")[0]!));
  const mark = (k: string): string => (unsure.has(k) ? "⚠ chưa chắc" : "✔");
  const rows: string[] = ["| Trường | Giá trị | Chắc chắn |", "|---|---|---|"];
  rows.push(`| Loại tài liệu | ${DOC_TYPE_INFO[doc.type].label} | ${doc.type_conf !== undefined && doc.type_conf < 0.8 ? "⚠ chưa chắc" : "✔"} |`);
  if (doc.date) rows.push(`| Ngày trên giấy | ${dmy(doc.date)} | ${mark("date")} |`);
  for (const p of doc.parties ?? []) rows.push(`| ${cell(labelOf(p.role === "party_a" ? "party_a" : p.role === "party_b" ? "party_b" : p.role === "seller" ? "seller_name" : p.role === "buyer" ? "buyer_name" : p.role))} | ${cell(p.name)}${p.tax_id ? ` (MST ${p.tax_id})` : ""} | ✔ |`);
  if (doc.totals) rows.push(`| Tổng tiền | ${money(doc.totals.amount, doc.totals.currency)}${doc.totals.vat !== undefined ? ` (VAT ${money(doc.totals.vat, doc.totals.currency)})` : ""}${doc.totals.direction === "in" ? " — tiền vào" : doc.totals.direction === "out" ? " — tiền ra" : ""} | ${mark("total") === "✔" && mark("amount") === "✔" ? "✔" : "⚠ chưa chắc"} |`);
  for (const [i, d] of (doc.dues ?? []).entries()) rows.push(`| ${cell(d.label || `Đợt ${i + 1}`)} | ${dmy(d.date)} — ${money(d.amount)} | ${unsure.has("dues") ? "⚠ chưa chắc" : "✔"} |`);
  const lists: string[] = [];
  for (const [k, v] of Object.entries(doc.fields ?? {})) {
    if (Array.isArray(v)) {
      const objs = v.filter((x): x is Record<string, string | number | boolean | null> => !!x && typeof x === "object");
      if (objs.length) {
        const cols = [...new Set(objs.flatMap((o) => Object.keys(o)))].slice(0, 6);
        lists.push(`**${labelOf(k)}**${unsure.has(k) ? " ⚠ chưa chắc" : ""}\n\n| ${cols.map(labelOf).join(" | ")} |\n|${cols.map(() => "---").join("|")}|\n${objs.slice(0, 30).map((o) => `| ${cols.map((c) => cell(scalar(o[c]))).join(" | ")} |`).join("\n")}`);
      } else if (v.length) rows.push(`| ${cell(labelOf(k))} | ${cell(v.map(scalar).join(", "))} | ${mark(k)} |`);
      continue;
    }
    if (["total", "subtotal", "vat", "value", "amount"].includes(k) && doc.totals) continue; // already in "Tổng tiền"
    const s = scalar(v);
    if (s) rows.push(`| ${cell(labelOf(k))} | ${cell(s)} | ${mark(k)} |`);
  }
  return [rows.join("\n"), ...lists].join("\n\n");
}

/** body_md + ai_notes of one read file. Pure. */
export function bizcityMdReading(i: MdReadingInput): { body_md: string; ai_notes: string } {
  const pages = (i.pages ?? []).filter((p) => p.text.trim());
  const total = i.pagesTotal ?? pages.length;
  const body =
    pages.length > 1 || (total > 1 && pages.length)
      ? ["## Nội dung đọc được", ...pages.map((p) => `### Trang ${p.n}${total ? `/${total}` : ""}${p.method && p.method !== "text_layer" ? " (đọc chữ từ ảnh)" : ""}\n\n${p.text.trim()}`)].join("\n\n")
      : (pages[0]?.text ?? i.text ?? "").trim();

  const notes: string[] = [];
  const about = (i.about ?? "").trim();
  const points = (i.points ?? []).map((p) => p.trim()).filter(Boolean);
  const hasFacts = !!i.doc && i.doc.type !== "photo" && i.doc.type !== "other";
  // nothing but the one-paragraph reading ⇒ the plain paragraph (the 0.133 shape: ai_notes = about)
  if (!points.length && !hasFacts && !(i.pagesFailed ?? []).length && !(i.pending ?? []).length && !(i.doc?.uncertain ?? []).length) return { body_md: body, ai_notes: about };
  if (about || points.length) notes.push(["## Tóm tắt", about, ...points.map((p) => `- ${p}`)].filter(Boolean).join("\n"));
  if (i.doc && i.doc.type !== "photo" && i.doc.type !== "other") notes.push(`## Thông tin chính\n\n${keyFactsMarkdown(i.doc)}`);
  const unclear: string[] = [];
  for (const n of i.pagesFailed ?? []) unclear.push(`- Trang ${n}: mờ hoặc chưa đọc được — nhắn "đọc lại trang ${n}" để em thử cách khác.`);
  if (i.pending?.length) unclear.push(`- Còn ${i.pending.length} trang (từ trang ${i.pending[0]}) đang đọc nền — xong em cập nhật bản này.`);
  for (const u of i.doc?.uncertain ?? []) if (!/^\d/.test(u)) unclear.push(`- Chưa chắc: ${labelOf(u.split(".")[0]!)}${u.includes(".") ? ` (mục ${Number(u.split(".")[1]) + 1})` : ""}.`);
  if (unclear.length) notes.push(["## Chỗ chưa đọc rõ", ...[...new Set(unclear)]].join("\n"));
  let ai = notes.join("\n\n");
  if (ai.length > NOTES_MAX) ai = `${ai.slice(0, NOTES_MAX)}\n…`;
  return { body_md: body, ai_notes: ai };
}
