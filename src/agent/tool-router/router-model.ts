/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-19 03:06 PM Johnny Chu - Chu Hoàng Anh] doc 122 §4.1 + quyết định 19/10 — lời gọi model NHỎ của cell (bộ chọn tool, sau này lớp ý định / thẻ chọn)
// đi theo mục đích `router` trên trang "Mô hình theo mục đích", KHÔNG theo model của lượt chat.

/**
 * Vì sao: v1–v1.4 gọi `makeSmallLlm(resolveModel(modelOverride))` = đúng model của lượt chat (luna-pro, suy luận pro: đắt, chậm;
 * lỗi thì OpenRouter rơi sang deepseek-chat trên DeepInfra 32k). Bộ chọn chỉ cần một JSON nhỏ ⇒ model nhanh, không suy nghĩ.
 *
 * Luật:
 *  - ô `router` có model chính ⇒ dùng mục đích `router` và BỎ model riêng của agent (`chooseModel` cho model của agent thắng mục đích,
 *    nên không bỏ thì ô `router` vô tác dụng);
 *  - ô `router` trống ⇒ giữ nguyên model của lượt (đúng chú thích UI "để trống = như chat");
 *  - lượt không thuộc tenant (cấu hình chung / khoá riêng của agent) ⇒ giữ nguyên: đường đó không đọc mục đích.
 */
import { purposeConfig } from "../../brain-core/platform/config-store.js";
import type { ModelOverride } from "../llm-provider.js";

export const ROUTER_PURPOSE = "router";

/**
 * [2026-10-19 04:08 PM Johnny Chu - Chu Hoàng Anh] doc 122 — lớp Ý ĐỊNH / thẻ làm rõ / bộ tool theo vòng chỉ chạy khi mục đích `router` CÓ model riêng (nhỏ, nhanh, không suy nghĩ).
 * Ô trống ⇒ "như chat" = luna-pro: mỗi lượt thêm một lời gọi model ĐẮT và CHẬM (ca 19/10 15:45: ý định trả null cả hai lượt vì quá giờ). Lượt không thuộc tenant ⇒ không đọc mục đích, cho chạy.
 */
export function routerModelReady(o: ModelOverride, readPurpose: (p: string) => { primary?: string } | null = purposeConfig): boolean {
  if ((o.tenantId ?? 0) <= 0) return true;
  return (readPurpose(ROUTER_PURPOSE)?.primary ?? "").trim() !== "";
}

/**
 * [2026-10-20 02:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1 (D125-2) — model LẬP KẾ HOẠCH: mục đích `plan` có model riêng ⇒ dùng nó; trống ⇒ model của lượt (model mạnh, KHÔNG rơi xuống model nhỏ của router).
 */
export function planModelOverride(o: ModelOverride, readPurpose: (p: string) => { primary?: string } | null = purposeConfig): ModelOverride {
  if ((o.tenantId ?? 0) <= 0) return o;
  return (readPurpose("plan")?.primary ?? "").trim() ? { ...o, modelName: null, purpose: "plan" } : o;
}

/**
 * [2026-10-19 07:43 PM Johnny Chu - Chu Hoàng Anh] doc 122 §15 (R-PENDING-REPLY) — model đọc câu trả lời khi cell đang chờ: mục đích `fast` (rẻ, nhanh: vd deepseek-v4.1-flash);
 * `fast` trống ⇒ `router`; cả hai trống ⇒ `null` (không gọi model đắt của lượt chat cho việc này: nơi gọi dùng regex). Lượt không tenant ⇒ model của lượt.
 */
export function fastModelOverride(o: ModelOverride, readPurpose: (p: string) => { primary?: string } | null = purposeConfig): ModelOverride | null {
  if ((o.tenantId ?? 0) <= 0) return o;
  if ((readPurpose("fast")?.primary ?? "").trim()) return { ...o, modelName: null, purpose: "fast" };
  if ((readPurpose(ROUTER_PURPOSE)?.primary ?? "").trim()) return { ...o, modelName: null, purpose: ROUTER_PURPOSE };
  return null;
}

export function routerModelOverride(o: ModelOverride, readPurpose: (p: string) => { primary?: string } | null = purposeConfig): ModelOverride {
  if ((o.tenantId ?? 0) <= 0) return o;
  const primary = (readPurpose(ROUTER_PURPOSE)?.primary ?? "").trim();
  return primary ? { ...o, modelName: null, purpose: ROUTER_PURPOSE } : o;
}
