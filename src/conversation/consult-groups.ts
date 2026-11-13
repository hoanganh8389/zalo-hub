/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 04:04 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G5/G6/G7 — nhóm hàng của vết tư vấn từ gói `catalog_map` (bản đồ nhóm, không có món):
// chuẩn hoá `group_ref` về `cat:<id>`, lấy `ask_first` để suy "câu khách phải tự nói", đổi ref ⇒ tên nhóm cho dashboard. Thiếu gói ⇒ giữ nguyên.
import { getDb } from "../db/index.js";
import { SITE_PACK_HASH } from "../brain-core/packs/store.js";
import type { BizCityCatalogMapGroup } from "../brain-core/packs/catalog-map.js";
import type { BizCityConsultGroupInfo } from "./consult-trace-store.js";

/** Nhóm của số; số chưa có gói ⇒ gói của một số khác cùng tenant (catalog_map là của shop, giống nhau mọi số) */
export async function bizcityCatalogGroups(tenantId: number, accountId?: string): Promise<BizCityCatalogMapGroup[]> {
  const rows = await getDb().all<{ account_id: string; items: string }>(
    "SELECT account_id, items FROM projection_packs WHERE tenant_id = ? AND kind = 'catalog_map' AND user_hash = ?",
    [tenantId, SITE_PACK_HASH],
  );
  const row = rows.find((r) => r.account_id === accountId) ?? rows[0];
  if (!row) return [];
  try {
    const v = JSON.parse(row.items) as unknown;
    return Array.isArray(v) ? (v as BizCityCatalogMapGroup[]).filter((g) => g && Number.isInteger(g.id) && typeof g.name === "string") : [];
  } catch {
    return [];
  }
}

const norm = (s: string) => s.normalize("NFC").trim().toLowerCase();

/** `cat:<id>` hoặc tên nhóm ⇒ nhóm trong gói */
export function bizcityFindGroup(groups: readonly BizCityCatalogMapGroup[], groupRef: string): BizCityCatalogMapGroup | null {
  const m = /^cat:(\d+)$/.exec(groupRef.trim());
  if (m) return groups.find((g) => g.id === Number(m[1])) ?? null;
  const n = norm(groupRef);
  return n ? (groups.find((g) => norm(g.name) === n) ?? null) : null;
}

/** deps.groupOf của store: nhóm ⇒ {ref: cat:<id>, askFirst}; không thấy ⇒ null (store giữ ref gốc, không suy missing_ask) */
export async function bizcityConsultGroupOf(tenantId: number, accountId: string, groupRef: string): Promise<BizCityConsultGroupInfo | null> {
  const g = bizcityFindGroup(await bizcityCatalogGroups(tenantId, accountId), groupRef);
  return g ? { ref: `cat:${g.id}`, askFirst: Array.isArray(g.ask_first) ? g.ask_first : [] } : null;
}

/** Nhãn người đọc của một group_ref (tên nhóm) - không có gói ⇒ chính ref */
export function bizcityGroupLabel(groups: readonly BizCityCatalogMapGroup[], groupRef: string): string {
  if (!groupRef) return "(chưa rõ nhóm)";
  return bizcityFindGroup(groups, groupRef)?.name ?? groupRef;
}

const CONSULT_MISSING_ASK_MAX = 60;

/** Khoá nhu cầu ⇒ từ gợi trong câu hỏi đầu của nhóm. Khoá người dùng tự nói mà `ask_first` không hỏi tới ⇒ "câu khách phải tự nói" */
const ASK_HINTS: Record<string, RegExp> = {
  age: /tuổi|tháng|age/i,
  for_whom: /cho ai|dùng cho|người dùng|bé|ai dùng/i,
  goals: /nhu cầu|mục đích|mong muốn|muốn/i,
  constraints: /dị ứng|kiêng|tránh|bệnh|không dùng được/i,
  budget_max: /ngân sách|giá|tầm tiền|bao nhiêu tiền/i,
  form: /dạng|loại|hình thức/i,
};

export function bizcityMissingAsk(needKeys: readonly string[], askFirst: readonly string[] | null): string[] {
  if (!askFirst) return [];
  const text = askFirst.join(" | ");
  const lower = text.toLowerCase();
  // khoá lạ (model đặt tên tự do) ⇒ so chữ thường, không dựng regex từ khoá (tránh ném vì ký tự đặc biệt)
  const asked = (k: string) => (ASK_HINTS[k] ? ASK_HINTS[k]!.test(text) : lower.includes(k.replace(/_/g, " ").toLowerCase()));
  return needKeys.filter((k) => k !== "age_unit" && !asked(k)).map((k) => k.slice(0, CONSULT_MISSING_ASK_MAX));
}
