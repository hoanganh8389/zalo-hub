import type { ModelPolicy } from "../entitlement/schema.js";
import type { PurposeConfig } from "../platform/config-store.js";
import { isAllowed } from "./model-allowed.js";

export type ModelSource = "agent" | "purpose_primary" | "purpose_fallback" | "cell_default";

export type ChooseModelInput = {
  /** Model riêng của agent (bundle `agents[].model`), rỗng = không đặt */
  agentModel?: string | null;
  /** Cấu hình của mục đích (`platform.purposes[purpose]`), null = platform config chưa có mục đích này */
  purpose?: PurposeConfig | null;
  /** `snapshot.model_policy`; null = không giới hạn (chỉ cell-local mới không có snapshot) */
  policy?: ModelPolicy | null;
  /** Model của trang Providers trên cell */
  cellDefault?: string | null;
};

export type ChooseModelResult = { ok: true; model: string; source: ModelSource } | { ok: false; code: "model_not_allowed"; tried: string[] };

/**
 * C-2 thứ tự chọn model (01 §C-2), hàm thuần:
 *   1. model riêng của agent, nếu được phép theo C-1;
 *   2. `purposes[p].primary` nếu được phép;
 *   3. phần tử đầu tiên được phép trong `fallback` (bỏ bước này khi `no_fallback`);
 *   4. model trang Providers của cell nếu được phép;
 *   5. không có ⇒ `model_not_allowed` (lượt im lặng + trace).
 */
export function chooseModel(input: ChooseModelInput): ChooseModelResult {
  const tried: string[] = [];
  const thu = (m: string | null | undefined): boolean => {
    const s = (m ?? "").trim();
    if (!s) return false;
    tried.push(s);
    return isAllowed(s, input.policy);
  };
  if (thu(input.agentModel)) return { ok: true, model: input.agentModel!.trim(), source: "agent" };
  if (thu(input.purpose?.primary)) return { ok: true, model: input.purpose!.primary.trim(), source: "purpose_primary" };
  if (!input.purpose?.no_fallback) {
    for (const f of input.purpose?.fallback ?? []) if (thu(f)) return { ok: true, model: f.trim(), source: "purpose_fallback" };
  }
  if (thu(input.cellDefault)) return { ok: true, model: input.cellDefault!.trim(), source: "cell_default" };
  return { ok: false, code: "model_not_allowed", tried };
}

/** Model dự phòng còn lại (đã lọc quyền, bỏ model đã chọn) - gửi OpenRouter `models[]` để nó tự chuyển khi model chính lỗi */
export function allowedFallbacks(chosen: string, purpose: PurposeConfig | null | undefined, policy: ModelPolicy | null | undefined): string[] {
  if (!purpose || purpose.no_fallback) return [];
  const seen = new Set([chosen.trim().toLowerCase()]);
  const out: string[] = [];
  for (const f of purpose.fallback) {
    const k = f.trim().toLowerCase();
    if (!k || seen.has(k) || !isAllowed(f, policy)) continue;
    seen.add(k);
    out.push(f.trim());
  }
  return out;
}
