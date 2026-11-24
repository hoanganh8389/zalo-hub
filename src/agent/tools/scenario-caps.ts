/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
/**
 * [2026-10-11 01:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.97 S97-L1 / S97-B10 (R-NB-5, R-NB-10) — lọc gói kịch bản theo QUYỀN WP của người chạy
 * (`axis.caps`, site chiếu trong bundle owner-agent-block@1.5) so với `required_caps[]` của từng kịch bản (site tính từ graph, automation-scenario 1.6.0).
 * Model không thấy kịch bản mà người này không chạy được ⇒ không hứa hão, không tốn bước. Site vẫn là nguồn có thẩm quyền lúc chạy.
 * Bundle cũ (caps undefined) ⇒ KHÔNG lọc (giữ hành vi cũ). Module THUẦN.
 */
import type { AutomationScenarioItem } from "../../brain-core/packs/pack-items.js";

/** true khi người có `caps` đủ mọi cap kịch bản cần; kịch bản không cần cap ⇒ luôn true */
export function bizcityHasCaps(required: readonly string[] | undefined, caps: readonly string[] | undefined): boolean {
  if (!required || required.length === 0) return true;
  if (caps === undefined) return true;
  return required.every((c) => caps.includes(c));
}

/** Gói sau khi bỏ kịch bản thiếu quyền; `caps` undefined ⇒ trả nguyên */
export function bizcityScenariosForCaps(items: readonly AutomationScenarioItem[], caps: readonly string[] | undefined): AutomationScenarioItem[] {
  if (caps === undefined) return [...items];
  return items.filter((it) => bizcityHasCaps(it.required_caps, caps));
}
