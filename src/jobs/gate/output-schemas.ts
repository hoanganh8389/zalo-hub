// @axis twin-agent-axis@1 surface zalo_personal
/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-22 01:22 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W1 S128-B5 (doc 20 §2, doc 30 §3 G1/G4) — new file.
//
// OUTPUT_SCHEMAS — what a step's `data` must look like, by `schema_id` (zod, G1), its business rules (G4), the fields that are required / optional
// (with the default), the owner question for a missing field with its suggestion (GATE_ASK, R-ASK-SUGGEST option 1), and the side effect class
// (GE-5: write / external_send / money are never retried blind). W1: the schema of a step comes from its role (`schemaIdOfRole`); plan@2 (W2) names it.
// Shapes are LENIENT on purpose (passthrough, unknown list items): G1 rejects gross type errors only — the counts / sources keep their own codes.

import { z } from "zod";
import type { StepRole } from "../quest-chain.js";

export type SideEffect = "none" | "write" | "external_send" | "money";
export type FieldAsk = { q: string; suggest: string };
export type RuleProblem = { code: "value_out_of_range"; field: string; why: string };

export type OutputSchemaDef = {
  id: string;
  shape: z.ZodTypeAny;
  /** no data at all is a G1 failure (research must list sources; a ledger step must say what it booked) */
  dataRequired: boolean;
  /** fields of the business record (G4): required ⇒ missing = `required_missing`; optional ⇒ missing = default + `optional_missing` warn */
  required: readonly string[];
  optional: Readonly<Record<string, string>>;
  /** GATE_ASK — the owner question of a missing field + option 1 (the suggestion) */
  ask: Readonly<Record<string, FieldAsk>>;
  rules?: (data: Record<string, unknown>, now: Date) => RuleProblem[];
  sideEffect: SideEffect;
};

const str = z.string();
const anyList = z.array(z.unknown());
const obj = <T extends z.ZodRawShape>(s: T) => z.object(s).passthrough();
const numLike = z.union([z.number(), z.string()]);

/** the record a ledger step books (one Sổ thu chi row) — also the shape of `data.entry` of ledger.write.v1 */
const cashRow = obj({ ngay: str.optional(), loai: str.optional(), so_tien: numLike.optional(), doi_tuong: str.optional(), noi_dung: str.optional(), loai_thu: str.optional() });

const toNumber = (v: unknown): number | null => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  // "2 triệu" · "2,5tr" · "500k" · "2.000.000đ" · "2000000 VND"
  const t = v.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").toLowerCase().replace(/\s+/g, "").replace(/(vnd|dong|d)$/, "");
  const m = /^(\d+(?:[.,]\d+)*)(trieu|tr|k|nghin|ngan)?$/.exec(t);
  if (!m) return null;
  if (!m[2]) return Number(m[1]!.replace(/[.,]/g, ""));
  const n = Number(m[1]!.replace(",", "."));
  return Number.isFinite(n) ? n * (m[2] === "trieu" || m[2] === "tr" ? 1_000_000 : 1000) : null;
};

/** G4 rules of one cash row: amount > 0, a date that is not in the future, thu / chi */
function cashRules(row: Record<string, unknown>, now: Date): RuleProblem[] {
  const out: RuleProblem[] = [];
  if (row.so_tien !== undefined && row.so_tien !== "") {
    const n = toNumber(row.so_tien);
    if (n === null || n <= 0) out.push({ code: "value_out_of_range", field: "so_tien", why: "số tiền phải lớn hơn 0" });
  }
  if (typeof row.ngay === "string" && row.ngay.trim()) {
    const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(row.ngay) ?? null;
    const vn = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(row.ngay.trim());
    const d = iso ? Date.UTC(+iso[1]!, +iso[2]! - 1, +iso[3]!) : vn ? Date.UTC(+vn[3]!, +vn[2]! - 1, +vn[1]!) : NaN;
    // Vietnam day of `now`: a row dated tomorrow (VN) is in the future
    const today = new Date(now.getTime() + 7 * 3600_000);
    const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
    if (Number.isNaN(d)) out.push({ code: "value_out_of_range", field: "ngay", why: "ngày không đọc được" });
    else if (d > todayUtc) out.push({ code: "value_out_of_range", field: "ngay", why: "ngày ở tương lai" });
  }
  if (typeof row.loai === "string" && row.loai.trim() && !/^(thu|chi)$/i.test(row.loai.trim())) out.push({ code: "value_out_of_range", field: "loai", why: "loại phải là thu hoặc chi" });
  return out;
}

const CASH_ASK: Record<string, FieldAsk> = {
  loai_thu: { q: "Loại thu của khoản này là gì ạ?", suggest: "Thu khách hàng" },
  doi_tuong: { q: "Khoản này của ai (khách / người nộp) ạ?", suggest: "Khách lẻ" },
  ngay: { q: "Khoản này ghi ngày nào ạ?", suggest: "Hôm nay" },
  loai: { q: "Đây là khoản thu hay chi ạ?", suggest: "Thu" },
};

export const OUTPUT_SCHEMAS: Readonly<Record<string, OutputSchemaDef>> = {
  "research.sources.v1": { id: "research.sources.v1", shape: obj({ sources: anyList }), dataRequired: true, required: [], optional: {}, ask: {}, sideEffect: "none" },
  "document.file.v1": { id: "document.file.v1", shape: obj({ file: str.optional(), sections: anyList.optional(), limits: z.union([str, anyList]).optional() }), dataRequired: false, required: [], optional: {}, ask: {}, sideEffect: "none" },
  "ledger.write.v1": {
    id: "ledger.write.v1",
    shape: obj({ row: str.optional(), journal_id: numLike.optional(), missing: anyList.optional(), entry: cashRow.optional() }),
    dataRequired: true,
    required: ["ngay", "loai", "so_tien", "doi_tuong"],
    optional: { loai_thu: "Thu khác", noi_dung: "" },
    ask: CASH_ASK,
    rules: cashRules, // G4 passes the record (recordOf ⇒ data.entry)
    sideEffect: "write",
  },
  "cashbook.row.v1": { id: "cashbook.row.v1", shape: cashRow, dataRequired: true, required: ["ngay", "loai", "so_tien", "doi_tuong"], optional: { loai_thu: "Thu khác", noi_dung: "" }, ask: CASH_ASK, rules: cashRules, sideEffect: "write" },
  "order.extract.v1": {
    id: "order.extract.v1",
    shape: obj({ items: anyList, customer: str.optional(), total: numLike.optional() }),
    dataRequired: true,
    required: ["items"],
    optional: {},
    ask: {},
    rules: (d) => (Array.isArray(d.items) ? d.items : []).flatMap((it, k) => {
      const q = it && typeof it === "object" ? toNumber((it as { qty?: unknown }).qty ?? 1) : null;
      return q === null || q <= 0 ? [{ code: "value_out_of_range" as const, field: `items.${k}.qty`, why: "số lượng phải lớn hơn 0" }] : [];
    }),
    sideEffect: "none",
  },
  "post.v1": { id: "post.v1", shape: obj({ text: str.optional(), draft: str.optional() }), dataRequired: false, required: [], optional: {}, ask: {}, sideEffect: "external_send" },
  "delivery.receipt.v1": { id: "delivery.receipt.v1", shape: obj({ to: str, receipt: str }), dataRequired: true, required: [], optional: {}, ask: {}, sideEffect: "external_send" },
  "media.file.v1": { id: "media.file.v1", shape: obj({ file: str.optional(), text_on_image: str.optional() }), dataRequired: false, required: [], optional: {}, ask: {}, sideEffect: "none" },
  "compose.text.v1": { id: "compose.text.v1", shape: obj({ text: str.optional() }), dataRequired: false, required: [], optional: {}, ask: {}, sideEffect: "none" },
};

/** W1: the schema of a step from its role (plan@2 names it explicitly in W2) */
export function schemaIdOfRole(role: StepRole): string | null {
  return ({ research: "research.sources.v1", document: "document.file.v1", ledger: "ledger.write.v1", media: "media.file.v1", post: "post.v1", compose: "compose.text.v1" } as Record<string, string>)[role] ?? null;
}

const fold = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
const FIELD_ALIAS: Record<string, string> = { nhom: "loai_thu", nhom_thu: "loai_thu", loai_khoan_thu: "loai_thu", nguoi_nop: "doi_tuong", khach_hang: "doi_tuong", khach: "doi_tuong", ten_khach: "doi_tuong", ghi_chu: "noi_dung", mo_ta: "noi_dung", thu_chi: "loai", ngay_ghi: "ngay", so_tien_thu: "so_tien" };

/** the field names a step says are missing (`missing: ["loại thu"]` or `[{field, why}]`), as schema field names */
export function missingFieldsOf(data: Record<string, unknown> | null): string[] {
  const list = data && Array.isArray(data.missing) ? data.missing : [];
  const names = list.map((m) => (typeof m === "string" ? m : m && typeof m === "object" ? String((m as { field?: unknown }).field ?? "") : "")).map(fold).filter(Boolean);
  return [...new Set(names.map((n) => FIELD_ALIAS[n] ?? n))].slice(0, 8);
}

/** the business record inside the data (ledger.write.v1 keeps it in `entry`; cashbook.row.v1 IS the record) */
export function recordOf(schemaId: string, data: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!data) return null;
  if (schemaId === "ledger.write.v1") return data.entry && typeof data.entry === "object" ? (data.entry as Record<string, unknown>) : null;
  return data;
}
