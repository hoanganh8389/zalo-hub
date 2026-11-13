// [2026-10-13 08:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B57 — MỘT hàm định giá cho mọi lời gọi LLM (lượt chính, lời gọi phụ, cổng LLM): `recordLlmUsage` là chỗ duy nhất ghi sổ nên cổng cũng đi qua đây.
// Thứ tự: `usage.cost` của nhà cung cấp → bảng giá tay (`manual`) → danh mục OpenRouter (`price_table`) → không có (`none`, giá 0, lên danh sách "thiếu giá").
import { ensureModelsCatalog, isModelsCatalogWarm, priceFromCatalog, warmModelsCatalog } from "../platform/models-catalog.js";
import type { CostSource } from "./ledger-math.js";
import { getManualPrices, manualPriceFor, type ManualPriceRow } from "./manual-prices.js";

export type CostInput = {
  providerCostUsd: number | null | undefined;
  model: string;
  promptTokens: number;
  completionTokens: number;
  cachedTokens?: number;
  /** chỉ test: bảng tay thay cho bảng đã lưu */
  manualRows?: ManualPriceRow[];
};

export async function resolveLlmCost(i: CostInput): Promise<{ costUsd: number; source: CostSource }> {
  if (typeof i.providerCostUsd === "number" && Number.isFinite(i.providerCostUsd)) return { costUsd: i.providerCostUsd, source: "provider" };
  const total = i.promptTokens + i.completionTokens;
  if (i.model) {
    const manual = manualPriceFor(i.manualRows ?? getManualPrices(), i.model, i.promptTokens, i.completionTokens, i.cachedTokens ?? 0);
    if (manual !== null) return { costUsd: manual, source: "manual" };
  }
  // [2026-10-13 07:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B35 (G6) — làm ấm danh mục TRƯỚC khi định giá: đệm nguội ⇒ cost 0 âm thầm
  if (i.model && total > 0 && !isModelsCatalogWarm()) await ensureModelsCatalog();
  const priced = i.model ? priceFromCatalog(i.model, i.promptTokens, i.completionTokens) : null;
  if (priced !== null) return { costUsd: priced, source: "price_table" };
  if (total > 0) warmModelsCatalog();
  return { costUsd: 0, source: "none" };
}
