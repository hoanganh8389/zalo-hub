import type { ModelPolicy } from "../entitlement/schema.js";

/**
 * C-1 `model_policy`: model được phép = không trùng prefix nào (`deny_prefixes`) / nằm trong `models` (`allow_list`) /
 * mọi model (`all`). So không phân biệt hoa thường (id OpenRouter là chữ thường, Hub có thể gõ tay). Không có policy
 * (cell-local) ⇒ cho phép. Model rỗng không bao giờ được phép.
 */
export function isAllowed(model: string | null | undefined, policy: ModelPolicy | null | undefined): boolean {
  const m = (model ?? "").trim().toLowerCase();
  if (!m) return false;
  if (!policy) return true;
  switch (policy.mode) {
    case "all":
      return true;
    case "allow_list":
      return (policy.models ?? []).some((x) => x.trim().toLowerCase() === m);
    case "deny_prefixes":
      return !(policy.prefixes ?? []).some((p) => p.trim() !== "" && m.startsWith(p.trim().toLowerCase()));
    default:
      return false;
  }
}
