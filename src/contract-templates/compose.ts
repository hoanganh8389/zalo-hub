/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-17 11:17 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT1/CT2 — new file: khai báo trường của hợp đồng mẫu + kế hoạch điền cho khách mới. Thuần hàm.

import { dateLikeSample, formatVnd, moneyStyleOf, parseDate, parseVnd, wordsLikeSample } from "./vnd.js";

/**
 * PHASE-0.120 doc 70 - khuôn khoá cứng (D120-20): một hợp đồng mẫu = file .docx gốc + danh sách TRƯỜNG. Mỗi trường là một đoạn chữ MẪU nằm nguyên văn trong file
 * (`sample`) cùng loại của nó. Soạn cho khách mới = thay đúng các `sample` bằng giá trị mới; mọi chữ khác (điều khoản) giữ nguyên.
 *
 * Model chỉ ĐỀ XUẤT trường (sau khi đọc file); mã kiểm: `sample` phải xuất hiện thật trong file, không trùng, không lồng nhau. Tiền / bằng chữ / ngày do code tính (BR-2).
 */

export const FIELD_KINDS = ["text", "number", "money", "money_words", "date"] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];

export type TemplateField = {
  key: string;
  label: string;
  /** đoạn chữ MẪU, nguyên văn trong file (vd "Công ty TNHH Du lịch Biển Xanh", "36.000.000", "ngày 16 tháng 10 năm 2026") */
  sample: string;
  kind: FieldKind;
  required: boolean;
  /** chỉ `money_words`: khoá của trường `money` mà chữ này đọc ra */
  of?: string;
  /** `party` = trường chứa tên BÊN B (khách); dùng để hỏi lại khi người nhận khác bên B (BR-9). Tối đa một trường */
  role?: "party";
  /**
   * [2026-10-17 11:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 Q120-9: chủ chốt "bỏ trống số hợp đồng". `blank` = khi soạn mà KHÔNG có giá trị thì để TRỐNG (`BLANK_MARK`) cho chủ tự điền trong Word - cell không đặt số,
   * không gợi ý số, và số CŨ của mẫu không bao giờ còn sót lại. Có giá trị thì dùng giá trị. Chỉ kiểu text / number.
   */
  blank?: boolean;
};

export const MAX_FIELDS = 40;
export const MAX_SAMPLE_OCCURRENCES = 30;
/** [2026-10-17 11:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 Q120-9: chỗ để trống cho chủ tự điền (ba chấm Unicode, hiện rõ trên văn bản in) */
export const BLANK_MARK = "………";
const KEY_RE = /^[a-z][a-z0-9_]{0,29}$/;

export const countOccurrences = (text: string, needle: string): number => {
  if (!needle) return 0;
  let n = 0;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) n++;
  return n;
};

/** Chữ thường để so khớp: gộp mọi khoảng trắng (Word hay chèn dấu cách kép / không ngắt) */
export const squash = (s: string): string => s.replace(/[\s ]+/g, " ").trim();

export type FieldDefCheck = { ok: boolean; errors: string[]; counts: Record<string, number> };

/**
 * Kiểm danh sách trường với CHỮ THẬT của file. `templateText` đã `squash`. Lỗi gồm cả tên trường để model/chủ sửa đúng chỗ.
 */
export function validateFieldDefs(fields: readonly TemplateField[], templateText: string): FieldDefCheck {
  const errors: string[] = [];
  const counts: Record<string, number> = {};
  if (fields.length === 0) errors.push("Cần ít nhất một trường thay đổi theo khách.");
  if (fields.length > MAX_FIELDS) errors.push(`Tối đa ${MAX_FIELDS} trường.`);
  const keys = new Set<string>();
  const text = squash(templateText);
  for (const f of fields) {
    const tag = `trường "${f.key}"`;
    if (!KEY_RE.test(f.key)) errors.push(`${tag}: khoá chỉ gồm a-z, 0-9, _ (bắt đầu bằng chữ, ≤ 30 ký tự).`);
    if (keys.has(f.key)) errors.push(`${tag}: trùng khoá.`);
    keys.add(f.key);
    if (!f.label.trim() || f.label.length > 60) errors.push(`${tag}: nhãn 1–60 ký tự.`);
    const sample = squash(f.sample);
    if (sample.length < 2 || sample.length > 200) errors.push(`${tag}: đoạn mẫu phải dài 2–200 ký tự.`);
    const n = countOccurrences(text, sample);
    counts[f.key] = n;
    if (sample.length >= 2 && n === 0) errors.push(`${tag}: đoạn mẫu "${sample.slice(0, 60)}" KHÔNG có trong file (phải chép nguyên văn từ file).`);
    if (n > MAX_SAMPLE_OCCURRENCES) errors.push(`${tag}: đoạn mẫu xuất hiện ${n} lần (> ${MAX_SAMPLE_OCCURRENCES}) - quá chung chung, chọn đoạn dài hơn.`);
    if (f.kind === "money_words") {
      const of = fields.find((x) => x.key === f.of);
      if (!of || of.kind !== "money") errors.push(`${tag}: kiểu money_words phải có "of" trỏ tới một trường money.`);
    }
    if (f.blank && f.kind !== "text" && f.kind !== "number") errors.push(`${tag}: chỉ trường text / number mới để trống được (tiền, bằng chữ, ngày phải có giá trị).`);
    if (f.kind === "money" && !/\d/.test(sample)) errors.push(`${tag}: kiểu money phải là đoạn có chữ số (vd "36.000.000").`);
    if (f.kind === "date" && dateLikeSample(sample, { y: 2000, m: 1, d: 1 }) === null) errors.push(`${tag}: kiểu date cần đoạn mẫu có ngày dạng "16/10/2026" hoặc "16 tháng 10 năm 2026".`);
  }
  // [2026-10-17 11:27 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT3: tối đa một trường "party"
  if (fields.filter((f) => f.role === "party").length > 1) errors.push('chỉ một trường được đánh dấu role "party" (bên B).');
  // hai trường không được trùng đoạn mẫu, và đoạn này không được nằm trong đoạn kia (khớp chồng lấn ⇒ thay không xác định)
  for (let i = 0; i < fields.length; i++) {
    for (let j = i + 1; j < fields.length; j++) {
      const a = squash(fields[i]!.sample);
      const b = squash(fields[j]!.sample);
      if (!a || !b) continue;
      if (a === b) errors.push(`trường "${fields[i]!.key}" và "${fields[j]!.key}": cùng một đoạn mẫu.`);
      else if (a.includes(b) || b.includes(a)) errors.push(`trường "${fields[i]!.key}" và "${fields[j]!.key}": đoạn mẫu này nằm trong đoạn kia - chọn đoạn không chồng lấn.`);
    }
  }
  return { ok: errors.length === 0, errors, counts };
}

export type ComposeChange = { key: string; label: string; from: string; to: string; occurrences: number };
export type ComposePlan = {
  ok: boolean;
  /** cặp thay đã sẵn sàng đưa cho `fillDocx` (đúng thứ tự `changes`) */
  replacements: { find: string; replace: string }[];
  changes: ComposeChange[];
  /** trường bắt buộc chưa có giá trị (nhãn) - có phần tử ⇒ KHÔNG dựng file (BR-3) */
  missing: string[];
  /** nhãn các trường được ĐỂ TRỐNG (blank, không có giá trị) - chủ phải tự điền trước khi gửi khách */
  blanks: string[];
  errors: string[];
  warnings: string[];
  /** giá trị mới của trường `role: "party"` ("" nếu mẫu không đánh dấu hoặc chưa có giá trị) */
  party: string;
};

const cleanText = (s: string): string => s.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();

/**
 * @param values khoá → giá trị người dùng đưa; `money_words` KHÔNG nhận giá trị (tự tính từ trường money), nếu có thì bỏ qua và cảnh báo
 */
// [2026-10-18 04:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §11 — `keep`: chủ SOẠN LẠI chính hợp đồng của mình ⇒ trường chủ không nhắc GIỮ NGUYÊN chữ trong file
// (không hỏi lại, không để trống); chỉ trường có giá trị mới mới bị thay.
export function planCompose(fields: readonly TemplateField[], values: Readonly<Record<string, string>>, templateText: string, opts: { keep?: boolean } = {}): ComposePlan {
  const plan: ComposePlan = { ok: false, replacements: [], changes: [], missing: [], blanks: [], errors: [], warnings: [], party: "" };
  const known = new Set(fields.map((f) => f.key));
  for (const k of Object.keys(values)) {
    if (!known.has(k)) plan.errors.push(`Không có trường "${k}" trong mẫu (các trường: ${[...known].join(", ")}).`);
  }
  const text = squash(templateText);
  const moneyOf = new Map<string, number>();

  // tiền trước (bằng chữ cần số tiền)
  for (const f of fields.filter((x) => x.kind === "money")) {
    const raw = values[f.key];
    if (raw === undefined || raw.trim() === "") continue;
    const n = parseVnd(raw);
    if (n === null) plan.errors.push(`${f.label}: "${raw}" không phải số tiền hợp lệ (cần số nguyên đồng, vd 1.200.000; không nhận số thập phân hay đơn vị "triệu").`);
    else moneyOf.set(f.key, n);
  }

  for (const f of fields) {
    const sample = squash(f.sample);
    const raw = values[f.key];
    let to: string | null = null;
    if (f.kind === "money_words") {
      if (raw !== undefined && raw.trim() !== "") plan.warnings.push(`${f.label}: bằng chữ do cell tự tính từ số tiền, giá trị bạn đưa bị bỏ qua.`);
      const n = f.of ? moneyOf.get(f.of) : undefined;
      if (n === undefined) {
        if (f.required && !opts.keep) plan.missing.push(f.label);
        continue;
      }
      to = wordsLikeSample(n, sample);
      if (to === null) plan.errors.push(`${f.label}: số tiền quá lớn để đọc thành chữ.`);
    } else {
      if (raw === undefined || raw.trim() === "") {
        if (opts.keep) continue;
        if (f.blank) {
          plan.blanks.push(f.label);
          plan.replacements.push({ find: sample, replace: BLANK_MARK });
          plan.changes.push({ key: f.key, label: f.label, from: sample, to: BLANK_MARK, occurrences: countOccurrences(text, sample) });
        } else if (f.required) plan.missing.push(f.label);
        continue;
      }
      if (f.kind === "money") {
        const n = moneyOf.get(f.key);
        if (n === undefined) continue; // lỗi đã ghi ở trên
        to = sample.replace(/\d(?:[\d.,]*\d)?/, formatVnd(n, moneyStyleOf(sample)));
      } else if (f.kind === "date") {
        const ymd = parseDate(raw);
        if (!ymd) {
          plan.errors.push(`${f.label}: "${raw}" không phải ngày hợp lệ (dùng dd/mm/yyyy).`);
          continue;
        }
        to = dateLikeSample(sample, ymd);
      } else if (f.kind === "number") {
        const v = raw.trim();
        if (!/^\d[\d.,]*$/.test(v)) {
          plan.errors.push(`${f.label}: "${raw}" không phải số.`);
          continue;
        }
        to = v;
      } else {
        to = cleanText(raw);
        if (to.length > 300) {
          plan.errors.push(`${f.label}: dài quá 300 ký tự.`);
          continue;
        }
      }
    }
    if (to === null || to === "") continue;
    if (to === sample) plan.warnings.push(`${f.label}: giá trị mới GIỐNG mẫu ("${sample.slice(0, 40)}") - giữ nguyên, kiểm lại có đúng không.`);
    plan.replacements.push({ find: sample, replace: to });
    plan.changes.push({ key: f.key, label: f.label, from: sample, to, occurrences: countOccurrences(text, sample) });
  }
  const partyField = fields.find((f) => f.role === "party");
  plan.party = (partyField && plan.changes.find((c) => c.key === partyField.key)?.to) || "";
  plan.ok = plan.errors.length === 0 && plan.missing.length === 0;
  return plan;
}
