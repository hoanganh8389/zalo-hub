/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-28 01:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 — pure: the body of POST /api/llm-purposes when the vision modal saves ONE model. The POST replaces the whole purposes
// table (a blank purpose is dropped), so every other purpose is sent back exactly as read and only `vision` changes.
export type PurposeRowLite = { primary: string; fallback: string[]; no_fallback: boolean; reasoning: string; max_tokens: number | null };

export function applyVisionModel(rows: readonly (PurposeRowLite & { id: string })[], model: string, fallbackCsv: string): Record<string, PurposeRowLite> {
  const out: Record<string, PurposeRowLite> = {};
  for (const r of rows) out[r.id] = { primary: r.primary, fallback: [...r.fallback], no_fallback: r.no_fallback, reasoning: r.reasoning, max_tokens: r.max_tokens };
  const cur = out.vision ?? { primary: "", fallback: [], no_fallback: false, reasoning: "off", max_tokens: null };
  out.vision = { ...cur, primary: model.trim(), fallback: fallbackCsv.split(",").map((s) => s.trim()).filter(Boolean) };
  return out;
}
