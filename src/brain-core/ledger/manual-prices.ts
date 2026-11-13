// [2026-10-13 08:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B57 — bảng giá TAY của cell cho nhà cung cấp không trả `usage.cost` từng lượt (mọi hãng ngoài OpenRouter).
// Lưu một khoá runtime `llm_manual_prices` (JSON mảng dòng). Dùng ở `resolveLlmCost` (llm-pricing.ts) CHỈ khi lời gọi không có `usage.cost`.
import { readSetting, writeSetting } from "../../config/settings-cache.js";

export const MANUAL_PRICES_KEY = "llm_manual_prices";
export const MANUAL_PRICES_MAX_ROWS = 200;
/** Dòng mặc định: model nào không có dòng riêng thì dùng dòng này */
export const MANUAL_PRICE_DEFAULT_MODEL = "*";

export type ManualPriceRow = {
  model: string;
  input_usd_per_mtok: number;
  output_usd_per_mtok: number;
  /** vắng ⇒ token cache tính theo giá input thường */
  cached_input_usd_per_mtok?: number;
};

export type ManualPricesResult = { ok: true; rows: ManualPriceRow[] } | { ok: false; message: string };

function nonNeg(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Kiểm + chuẩn hoá bảng giá từ thân request hoặc JSON đã lưu. Sai dòng nào ⇒ nói đúng dòng đó. */
export function validateManualPrices(input: unknown): ManualPricesResult {
  if (!Array.isArray(input)) return { ok: false, message: "Bảng giá phải là một danh sách" };
  if (input.length > MANUAL_PRICES_MAX_ROWS) return { ok: false, message: `Tối đa ${MANUAL_PRICES_MAX_ROWS} dòng` };
  const rows: ManualPriceRow[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < input.length; i++) {
    const r = input[i] as Record<string, unknown> | null;
    const n = i + 1;
    if (!r || typeof r !== "object") return { ok: false, message: `Dòng ${n}: sai dạng` };
    const model = typeof r.model === "string" ? r.model.trim() : "";
    if (!model) return { ok: false, message: `Dòng ${n}: thiếu tên model (dùng * cho giá mặc định)` };
    if (model.length > 200) return { ok: false, message: `Dòng ${n}: tên model quá dài` };
    const key = model.toLowerCase();
    if (seen.has(key)) return { ok: false, message: `Dòng ${n}: model "${model}" bị trùng` };
    seen.add(key);
    const inp = nonNeg(r.input_usd_per_mtok);
    const out = nonNeg(r.output_usd_per_mtok);
    if (inp === null) return { ok: false, message: `Dòng ${n}: giá input phải là số từ 0 trở lên` };
    if (out === null) return { ok: false, message: `Dòng ${n}: giá output phải là số từ 0 trở lên` };
    const row: ManualPriceRow = { model, input_usd_per_mtok: inp, output_usd_per_mtok: out };
    const cachedRaw = r.cached_input_usd_per_mtok;
    if (cachedRaw !== undefined && cachedRaw !== null && cachedRaw !== "") {
      const c = nonNeg(cachedRaw);
      if (c === null) return { ok: false, message: `Dòng ${n}: giá input cache phải là số từ 0 trở lên` };
      row.cached_input_usd_per_mtok = c;
    }
    rows.push(row);
  }
  return { ok: true, rows };
}

/** Bảng giá đang lưu; JSON hỏng / dòng sai ⇒ rỗng (không ném: nằm trên đường ghi sổ) */
export function getManualPrices(): ManualPriceRow[] {
  const raw = readSetting(MANUAL_PRICES_KEY);
  if (!raw) return [];
  try {
    const v = validateManualPrices(JSON.parse(raw));
    return v.ok ? v.rows : [];
  } catch {
    return [];
  }
}

export async function saveManualPrices(rows: ManualPriceRow[]): Promise<void> {
  await writeSetting(MANUAL_PRICES_KEY, JSON.stringify(rows));
}

/**
 * Giá vốn (USD) của một lời gọi theo bảng tay: dòng đúng tên model (không phân hoa/thường) thắng dòng `*`; không dòng nào ⇒ null.
 * `promptTokens` gồm cả token cache (chuẩn OpenAI); có giá cache + token cache ⇒ phần cache tính giá cache, phần còn lại giá input.
 */
export function manualPriceFor(
  rows: ManualPriceRow[],
  model: string,
  promptTokens: number,
  completionTokens: number,
  cachedTokens = 0,
): number | null {
  const m = model.trim().toLowerCase();
  const row = (m ? rows.find((r) => r.model.toLowerCase() === m) : undefined) ?? rows.find((r) => r.model === MANUAL_PRICE_DEFAULT_MODEL);
  if (!row) return null;
  const prompt = Math.max(0, promptTokens);
  const cached = row.cached_input_usd_per_mtok === undefined ? 0 : Math.min(Math.max(0, cachedTokens), prompt);
  const inputCost = (prompt - cached) * row.input_usd_per_mtok + cached * (row.cached_input_usd_per_mtok ?? 0);
  return (inputCost + Math.max(0, completionTokens) * row.output_usd_per_mtok) / 1e6;
}
