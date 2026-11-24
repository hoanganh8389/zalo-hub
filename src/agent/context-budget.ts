/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-19 03:52 PM Johnny Chu - Chu Hoàng Anh] doc 122 §8.1 (W6, R-CTX-BUDGET) — ngân sách ngữ cảnh ĐÚNG: cửa sổ nhỏ nhất của chuỗi model, trừ system + bộ tool + chỗ cho câu trả lời. Thuần hàm.

/**
 * ngân sách cho PHẦN TIN NHẮN (lịch sử + tin hiện tại) =
 *     min(cấu hình, cửa sổ nhỏ nhất của chuỗi)        — "trần input"
 *   − token của system prompt (đo thật, ước theo KY_TU_MOI_TOKEN)
 *   − token của bộ tool SẼ GỬI (đo thật: JSON schema mỗi tool)
 *   − chỗ cho câu trả lời  = min(LLM_MAX_OUTPUT_TOKENS, 25% cửa sổ)
 * rồi `nganSachAnToan` (hệ số an toàn của ước lượng) áp ở chỗ gọi hàm cắt. Sàn 1.500 token: lượt luôn giữ được câu hỏi hiện tại.
 */
import { asSchema } from "ai";
import { KY_TU_MOI_TOKEN } from "./token-estimate.js";

export const MIN_HISTORY_TOKENS = 1500;

export const tokensOfChars = (chars: number): number => Math.ceil(chars / KY_TU_MOI_TOKEN);

export type BudgetInput = {
  /** trần cấu hình (agent.contextWindow ?? LLM_CONTEXT_WINDOW) */
  configured: number;
  /** cửa sổ nhỏ nhất của chuỗi model; undefined = không biết */
  windowMin: number | undefined;
  systemTokens: number;
  toolTokens: number;
  maxOutput: number;
};

export type BudgetResult = { cap: number; base: number; reserve: number; limitedBy: "configured" | "model_window" };

export function historyBudget(i: BudgetInput): BudgetResult {
  const byWindow = i.windowMin !== undefined && i.windowMin < i.configured;
  const base = byWindow ? i.windowMin! : i.configured;
  const reserve = Math.min(i.maxOutput, Math.floor(base * 0.25));
  const cap = Math.max(MIN_HISTORY_TOKENS, base - i.systemTokens - i.toolTokens - reserve);
  return { cap, base, reserve, limitedBy: byWindow ? "model_window" : "configured" };
}

type ToolLike = { description?: string; inputSchema?: unknown };
const schemaChars = new Map<string, number>();

/** Số ký tự mô tả + JSON schema của MỘT tool, nhớ theo (tên + mô tả) để không dựng lại schema mỗi lượt */
async function charsOfTool(key: string, t: ToolLike): Promise<number> {
  const desc = t.description ?? "";
  const ck = `${key}:${desc.length}`;
  const hit = schemaChars.get(ck);
  if (hit !== undefined) return hit;
  let n = key.length + desc.length + 40;
  try {
    n += JSON.stringify(await asSchema(t.inputSchema as never).jsonSchema).length;
  } catch {
    n += 900; // không dựng được schema: ước trung bình đo thật (≈ 1.000 ký tự / tool)
  }
  schemaChars.set(ck, n);
  return n;
}

/** token của các tool SẼ GỬI (`only` = tập đang bật; bỏ trống = tất cả) */
export async function toolTokens(tools: Readonly<Record<string, ToolLike | undefined>>, only?: ReadonlySet<string> | null): Promise<number> {
  let chars = 0;
  for (const [k, t] of Object.entries(tools)) if (t && (!only || only.has(k))) chars += await charsOfTool(k, t);
  return tokensOfChars(chars);
}
