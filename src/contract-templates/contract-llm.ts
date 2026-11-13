/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-18 13:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 K4 — hai lời gọi LLM nhỏ KHÔNG tool cho soạn hợp đồng từ file mẫu: ① đề xuất TRƯỜNG, ② trích GIÁ TRỊ + đoạn thêm. Thuần hàm (LLM tiêm vào ở nơi gọi).

import { z } from "zod";
import { FIELD_KINDS, MAX_FIELDS, type TemplateField } from "./compose.js";
import { parseVnd } from "./vnd.js";

/**
 * Model chỉ ĐỀ XUẤT; mọi thứ đi qua mã: trường đi qua `validateFieldDefs` (đoạn mẫu phải có thật trong file), giá trị đi qua `planCompose` (tiền/bằng chữ/ngày do code tính).
 * Ở đây chỉ có: dựng prompt, đọc JSON dung sai, tính biểu thức nhân tiền, chuẩn hoá đoạn thêm.
 */

export const MAX_CONTRACT_PROMPT_CHARS = 30_000;
export const MAX_EXTRA_CLAUSES = 5;
export const MAX_CLAUSE_CHARS = 600;
export const MAX_EDITS = 6;

/** cắt phần GIỮA khi file quá dài (hợp đồng: đầu có các bên, cuối có chữ ký — phần giữa lặp lại điều khoản) */
export function clipMiddle(text: string, max: number = MAX_CONTRACT_PROMPT_CHARS): { text: string; clipped: boolean } {
  if (text.length <= max) return { text, clipped: false };
  const head = Math.floor(max * 0.6);
  const tail = max - head;
  return { text: `${text.slice(0, head)}\n[... đã lược phần giữa ...]\n${text.slice(text.length - tail)}`, clipped: true };
}

/* ───────────────────────────── ① trường ───────────────────────────── */

const FIELDS_SYSTEM =
  "Bạn đọc một hợp đồng mẫu tiếng Việt và liệt kê các đoạn chữ THAY ĐỔI theo từng khách hàng (bên B, địa chỉ, mã số thuế, người đại diện, số hợp đồng, ngày, tên dịch vụ/hàng hoá, số lượng, đơn giá, thành tiền, tổng, số tiền bằng chữ…). " +
  "Chỉ trả về DUY NHẤT một JSON, không giải thích, không markdown: " +
  '{"fields":[{"key":"ben_b","label":"Tên bên B","sample":"Công ty TNHH Biển Xanh","kind":"text|number|money|money_words|date","required":true,"role":"party","of":"tong","blank":true}]}. ' +
  "QUY TẮC: (1) `sample` chép NGUYÊN VĂN từ file, đúng từng chữ, đúng dấu, không rút gọn; (2) các `sample` không trùng nhau và không nằm trong nhau; (3) tối đa " +
  `${MAX_FIELDS} trường; điều khoản cố định KHÔNG đưa vào; (4) đúng MỘT trường có role "party" = tên bên B (khách); (5) số hợp đồng: kind text và blank true (để trống cho chủ tự điền); ` +
  '(6) số tiền kind money (chỉ phần chữ số, vd "36.000.000"); số tiền bằng chữ kind money_words và `of` = key của trường money tương ứng; (7) ngày kind date, `sample` là cả cụm ngày ("ngày 16 tháng 10 năm 2026" hoặc "16/10/2026"); ' +
  "(8) key chỉ gồm a-z, 0-9, _, bắt đầu bằng chữ, ≤ 30 ký tự; label tiếng Việt ≤ 60 ký tự.";

export function fieldsPrompt(contractText: string, previousErrors: readonly string[] = []): { system: string; user: string; clipped: boolean } {
  const c = clipMiddle(contractText);
  const retry = previousErrors.length > 0 ? `\n\nLần trước bị lỗi, SỬA các lỗi này:\n- ${previousErrors.slice(0, 8).join("\n- ")}` : "";
  return { system: FIELDS_SYSTEM, user: `NỘI DUNG HỢP ĐỒNG MẪU:\n${c.text}${retry}`, clipped: c.clipped };
}

const fieldJson = z.object({
  key: z.string().min(1).max(60),
  label: z.string().min(1).max(120),
  sample: z.string().min(1).max(400),
  kind: z.enum(FIELD_KINDS),
  required: z.union([z.boolean(), z.string()]).optional(),
  role: z.string().nullish(),
  of: z.string().nullish(),
  blank: z.union([z.boolean(), z.string()]).nullish(),
});

const truthy = (v: unknown, dflt: boolean): boolean => (typeof v === "boolean" ? v : typeof v === "string" ? /^(true|yes|có|1)$/i.test(v.trim()) : dflt);

export function parseJson(raw: string): unknown {
  const t = raw.replace(/```[a-z]*\n?|```/gi, "").trim();
  const a = t.indexOf("{");
  const b = t.lastIndexOf("}");
  if (a < 0 || b <= a) return undefined;
  try {
    return JSON.parse(t.slice(a, b + 1));
  } catch {
    return undefined;
  }
}

/** `{ok:false}` khi không đọc được; phần kiểm với CHỮ THẬT của file do `validateFieldDefs` làm (người gọi) */
export function parseFields(raw: string): { ok: true; fields: TemplateField[] } | { ok: false; error: string } {
  const obj = parseJson(raw) as { fields?: unknown } | undefined;
  if (!obj || !Array.isArray(obj.fields)) return { ok: false, error: "Không đọc được JSON danh sách trường." };
  const out: TemplateField[] = [];
  for (const f of obj.fields.slice(0, MAX_FIELDS + 5)) {
    const p = fieldJson.safeParse(f);
    if (!p.success) continue;
    const x = p.data;
    out.push({
      key: x.key.trim(),
      label: x.label.trim().slice(0, 60),
      sample: x.sample,
      kind: x.kind,
      required: truthy(x.required, true),
      ...(x.role === "party" ? { role: "party" as const } : {}),
      ...(x.of ? { of: x.of.trim() } : {}),
      ...(truthy(x.blank, false) && (x.kind === "text" || x.kind === "number") ? { blank: true } : {}),
    });
  }
  return out.length > 0 ? { ok: true, fields: out } : { ok: false, error: "Danh sách trường rỗng." };
}

/* ───────────────────────────── ② giá trị + lưu ý ───────────────────────────── */

const VALUES_SYSTEM =
  "Bạn trích thông tin từ lời của CHỦ để điền vào hợp đồng. Chỉ trả về DUY NHẤT một JSON, không giải thích, không markdown: " +
  '{"values":{"key":"giá trị"},"edits":[{"from":"câu/cụm NGUYÊN VĂN đang có trong hợp đồng","to":"câu thay thế"}],"extra_clauses":[{"after":"đoạn nguyên văn trong hợp đồng mà điều khoản mới đứng SAU (hoặc rỗng)","text":"điều khoản mới"}],"missing":["nhãn trường còn thiếu"]}. ' +
  "QUY TẮC: (1) chỉ điền giá trị CHỦ NÓI RÕ; không đoán, không bịa mã số thuế, địa chỉ, số tiền, tên; thiếu ⇒ KHÔNG đưa vào values mà ghi nhãn vào missing; " +
  '(2) tiền: số nguyên đồng "36000000" hoặc biểu thức nhân "30 x 1.200.000" (cell tự tính); KHÔNG điền trường tiền bằng chữ; (3) ngày dạng dd/mm/yyyy; ' +
  "(4) `extra_clauses`: chỉ khi chủ DẶN thêm điều khoản/lưu ý (phạt, thanh toán, bảo hành, thời hạn…); viết ngắn, đúng ý chủ, đúng giọng văn hợp đồng, KHÔNG thêm số liệu chủ không nói; mỗi điều khoản ≤ " +
  `${MAX_CLAUSE_CHARS} ký tự, tối đa ${MAX_EXTRA_CLAUSES}; (5) trường bắt buộc nào chưa có ở values phải nằm trong missing; ` +
  // [2026-10-18 04:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §11 — chủ đổi một điều khoản ĐANG CÓ (thanh toán → đặt cọc 30%, thời hạn, phạt…) ⇒ SỬA đúng câu đó, không chèn điều khoản trùng
  `(6) \`edits\`: khi chủ muốn ĐỔI một điều khoản ĐANG CÓ trong "NỘI DUNG HỢP ĐỒNG" (cách thanh toán, đặt cọc, thời hạn, phạt, bảo hành…), chép NGUYÊN VĂN câu/cụm cần đổi vào "from" (đúng từng chữ, dấu câu; ngắn nhất đủ để duy nhất) và viết câu mới vào "to", giữ giọng văn hợp đồng; ` +
  `phần chủ không nhắc GIỮ NGUYÊN; dùng edits thay vì extra_clauses khi đã có điều khoản cùng nội dung; tối đa ${MAX_EDITS} sửa, "to" ≤ ${MAX_CLAUSE_CHARS} ký tự; số tiền tính từ tỷ lệ (30% của tổng…) ghi rõ cả tỷ lệ và số tiền; ` +
  // [2026-10-18 07:20 PM Johnny Chu - Chu Hoàng Anh] ca thật 19:10: câu sửa bỏ mất "(Bằng chữ: …)" ⇒ hai cảnh báo "kiểm lại số/chữ"
  `câu gốc có "(Bằng chữ: …)" thì câu mới GIỮ phần bằng chữ, viết đúng theo số mới; (7) câu sửa đã chứa số mới thì KHÔNG cần đưa thêm trường tiền đó vào values (tránh thay hai lần).`;

export type PromptField = Pick<TemplateField, "key" | "label" | "kind" | "sample" | "required">;

const MAX_BODY_CHARS = 14_000;

// [2026-10-18 05:10 PM Johnny Chu - Chu Hoàng Anh] doc 82 §13 FV-4/FV-5 — `history`: khối LỊCH SỬ SỬA v1 → vn + luật không làm mất chỗ đã sửa (file-versions/version-text.ts)
export function valuesPrompt(fields: readonly PromptField[], answers: readonly string[], today: string, headings: readonly string[] = [], paragraphs: readonly string[] = [], history = ""): { system: string; user: string } {
  const lines = fields.map((f) => `- ${f.key} | ${f.label} | ${f.kind}${f.required ? " | bắt buộc" : ""} | mẫu cũ: «${f.sample.slice(0, 60)}»`);
  const heads = headings.length > 0 ? `\n\nCác đoạn trong hợp đồng (để chọn chỗ đặt điều khoản mới, chép nguyên văn vào "after"):\n${headings.slice(0, 40).map((h) => `- ${h.slice(0, 120)}`).join("\n")}` : "";
  // nguyên văn từng đoạn để model chép đúng câu cần sửa (edits); cắt giữa khi quá dài
  const body = paragraphs.length > 0 ? `\n\nNỘI DUNG HỢP ĐỒNG (từng đoạn, nguyên văn):\n${clipMiddle(paragraphs.map((p) => `¶ ${p}`).join("\n"), MAX_BODY_CHARS).text}` : "";
  return {
    system: VALUES_SYSTEM,
    user: `Hôm nay: ${today}\n\nCÁC TRƯỜNG CỦA MẪU:\n${lines.join("\n")}${heads}${body}${history.trim() ? `\n\n${history.trim()}` : ""}\n\nLỜI CHỦ (theo thứ tự):\n${answers.map((a, i) => `${i + 1}. ${a.trim()}`).join("\n")}`,
  };
}

export type ExtraClause = { after: string; text: string };
/** sửa một câu ĐANG CÓ trong hợp đồng; `from` phải nằm nguyên văn trong file (cell kiểm trước khi thay) */
export type ClauseEdit = { from: string; to: string };
export type ParsedValues = { values: Record<string, string>; extra: ExtraClause[]; edits: ClauseEdit[]; missing: string[] };

/**
 * Biểu thức nhân tiền: "30 x 1.200.000" / "30×1200000" / "30*1.200.000". Chỉ số nguyên, dấu x × *, 2–4 thừa số, kết quả ≤ 10^12. Khác ⇒ null.
 */
export function evalMoneyExpr(expr: string): number | null {
  const parts = expr.trim().split(/\s*[x×*]\s*/i);
  if (parts.length < 2 || parts.length > 4) return null;
  let total = 1;
  for (const p of parts) {
    const n = parseVnd(p.trim());
    if (n === null || n === 0) return null;
    total *= n;
    if (!Number.isSafeInteger(total) || total > 1_000_000_000_000) return null;
  }
  return total;
}

const clauseJson = z.object({ after: z.string().nullish(), text: z.string().min(1) });
const editJson = z.object({ from: z.string().min(1), to: z.string().min(1) });

export function parseValues(raw: string, fields: readonly PromptField[]): { ok: true; parsed: ParsedValues; errors: string[] } | { ok: false; error: string } {
  const obj = parseJson(raw) as { values?: unknown; extra_clauses?: unknown; edits?: unknown; missing?: unknown } | undefined;
  if (!obj || typeof obj !== "object") return { ok: false, error: "Không đọc được JSON giá trị." };
  const keys = new Map(fields.map((f) => [f.key, f] as const));
  const values: Record<string, string> = {};
  const errors: string[] = [];
  if (obj.values && typeof obj.values === "object" && !Array.isArray(obj.values)) {
    for (const [k, v] of Object.entries(obj.values as Record<string, unknown>)) {
      const f = keys.get(k);
      if (!f || (typeof v !== "string" && typeof v !== "number") || String(v).trim() === "") continue;
      if (f.kind === "money_words") continue; // bằng chữ do cell tính
      let s = String(v).trim();
      if (f.kind === "money" && /[x×*]/i.test(s)) {
        const n = evalMoneyExpr(s);
        if (n === null) {
          errors.push(`${f.label}: biểu thức "${s.slice(0, 40)}" không tính được (chỉ nhận phép nhân số nguyên, vd 30 x 1.200.000).`);
          continue;
        }
        s = String(n);
      }
      values[k] = s;
    }
  }
  const extra: ExtraClause[] = [];
  if (Array.isArray(obj.extra_clauses)) {
    for (const c of obj.extra_clauses) {
      const p = clauseJson.safeParse(c);
      if (!p.success) continue;
      const text = p.data.text.replace(/\s+/g, " ").trim().slice(0, MAX_CLAUSE_CHARS);
      if (text) extra.push({ after: (p.data.after ?? "").replace(/\s+/g, " ").trim(), text });
      if (extra.length >= MAX_EXTRA_CLAUSES) break;
    }
  }
  const edits: ClauseEdit[] = [];
  if (Array.isArray(obj.edits)) {
    for (const e of obj.edits) {
      const p = editJson.safeParse(e);
      if (!p.success) continue;
      const from = p.data.from.replace(/\s+/g, " ").trim();
      const to = p.data.to.replace(/\s+/g, " ").trim().slice(0, MAX_CLAUSE_CHARS);
      // câu quá ngắn dễ khớp nhầm nhiều chỗ ⇒ bỏ (cell kiểm thêm "có nguyên văn trong file" trước khi thay)
      if (from.length >= 8 && to && from !== to && !edits.some((x) => x.from === from)) edits.push({ from, to });
      if (edits.length >= MAX_EDITS) break;
    }
  }
  const missing = Array.isArray(obj.missing) ? obj.missing.filter((m): m is string => typeof m === "string").map((m) => m.trim()).filter(Boolean).slice(0, 20) : [];
  return { ok: true, parsed: { values, extra, edits, missing }, errors };
}

/* ───────────────────────────── ③ tự soạn một bản hợp đồng (K8) ───────────────────────────── */

import { documentBlockSchema, type DocumentBlock } from "../documents/document-content-schema.js";

export const MAX_DRAFT_BLOCKS = 90;

const DRAFT_SYSTEM =
  "Bạn soạn một bản NHÁP hợp đồng tiếng Việt theo yêu cầu của CHỦ, dưới dạng các khối văn bản. Chỉ trả về DUY NHẤT một JSON, không giải thích, không markdown: " +
  '{"title":"Tên hợp đồng","blocks":[{"type":"heading","text":"…","level":1},{"type":"paragraph","text":"…","align":"center|right|justify"},{"type":"bullets","items":["…"]},{"type":"table","headers":["…"],"rows":[["…"]]},{"type":"two_columns","left":["…"],"right":["…"]}]}. ' +
  "CẤU TRÚC chuẩn: quốc hiệu - tiêu ngữ (căn giữa), tên hợp đồng, số và ngày, căn cứ pháp lý chung (không trích số điều luật cụ thể nếu không chắc), các bên (bên A, bên B: tên, địa chỉ, mã số thuế, người đại diện, chức vụ), " +
  "các điều khoản đánh số (đối tượng, giá và thanh toán, thời hạn, quyền và nghĩa vụ, bảo mật nếu hợp, vi phạm và bồi thường, giải quyết tranh chấp, điều khoản chung), khối ký tên hai cột. " +
  "QUY TẮC AN TOÀN: (1) thông tin CHỦ chưa nói (tên, mã số thuế, địa chỉ, số điện thoại, số tài khoản, số tiền, ngày) PHẢI để chỗ trống \"………\", TUYỆT ĐỐI không bịa; (2) số liệu CHỦ đã nói (tiền, thời hạn, tỷ lệ phạt…) giữ đúng, không đổi; " +
  "(3) điều khoản chủ dặn thêm phải có trong văn bản; (4) văn phong hợp đồng, rõ ràng, không quảng cáo; (5) tối đa " +
  `${MAX_DRAFT_BLOCKS} khối, mỗi đoạn ≤ 1500 ký tự.`;

export function draftPrompt(answers: readonly string[], today: string, previousErrors: readonly string[] = [], history = ""): { system: string; user: string } {
  const retry = previousErrors.length > 0 ? `\n\nLần trước bị lỗi, SỬA:\n- ${previousErrors.slice(0, 6).join("\n- ")}` : "";
  // doc 82 §13 FV-4: bản nháp đã có lịch sử ⇒ model thấy cả chuỗi v1 → vn + luật giữ chỗ đã sửa
  return { system: DRAFT_SYSTEM, user: `Hôm nay: ${today}${history.trim() ? `\n\n${history.trim()}` : ""}\n\nLỜI CHỦ (theo thứ tự, câu sau bổ sung / sửa câu trước):\n${answers.map((a, i) => `${i + 1}. ${a.trim()}`).join("\n")}${retry}` };
}

export function parseDraft(raw: string): { ok: true; title: string; blocks: DocumentBlock[] } | { ok: false; error: string } {
  const obj = parseJson(raw) as { title?: unknown; blocks?: unknown } | undefined;
  if (!obj || !Array.isArray(obj.blocks) || obj.blocks.length === 0) return { ok: false, error: "Không đọc được JSON các khối văn bản." };
  const blocks: DocumentBlock[] = [];
  const errors: string[] = [];
  for (const [i, b] of obj.blocks.slice(0, MAX_DRAFT_BLOCKS).entries()) {
    const p = documentBlockSchema.safeParse(b);
    if (p.success) blocks.push(p.data);
    else errors.push(`khối ${i + 1}: ${p.error.issues[0]?.message ?? "không hợp lệ"}`);
  }
  if (blocks.length < 5) return { ok: false, error: errors.length > 0 ? errors.slice(0, 4).join("; ") : "Văn bản quá ngắn cho một hợp đồng." };
  const title = typeof obj.title === "string" && obj.title.trim() ? obj.title.trim().slice(0, 120) : "Hợp đồng";
  return { ok: true, title, blocks };
}
