/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 03:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G2/F2 — nối vòng tư vấn vào lượt: kết quả tool tìm ⇒ khối đã chọn; tóm tắt catalog_map khi có ý định sản phẩm
import type { HubMcpResult } from "../../brain-core/mcp/hub-mcp-client.js";
import { bizcityCatalogMapForTurn, bizcityCatalogMapSummary, bizcityProductIntent, type BizCityCatalogMapGroup } from "../../brain-core/packs/catalog-map.js";
import { readPack } from "../../brain-core/packs/store.js";
import { interpretMcpResult } from "../tools/mcp-result.js";
import { recordPackRead, type TurnAxis } from "../turn-axis.js";
import { bizcityConsultBlock, bizcityConsultNearBudget, bizcityConsultNearFit } from "./consult-block.js";
import { bizcityOnConsultPicked, bizcityPickConsult, bizcitySetConsultTraceSink, CONSULT_DEFAULT_MIN_SCORE } from "./consult-pick.js";
import { parseConsultResult, type BizCityConsultItem } from "./consult-result.js";
// [2026-10-09 04:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G5/CU2 — móc vết tư vấn ghi `consult_traces` (nền, không chờ, không ném) + `meta.consult` của lượt
import { bizcityRecordConsultTrace } from "../../conversation/consult-trace-store.js";
import { bizcityConsultGroupOf } from "../../conversation/consult-groups.js";
import { bizcityConsultGroupRefOf, bizcityConsultMetaOf } from "./consult-meta.js";

bizcitySetConsultTraceSink((e) => {
  void bizcityRecordConsultTrace(e, { groupOf: bizcityConsultGroupOf }).catch(() => {});
});

/** Tool tìm phía client trả `consult-result@1` (đợt này: sản phẩm; sau: booking.*, …) */
import { bizcityRememberOffered, offeredKey } from "./offered-products.js";
export const CONSULT_RESULT_TOOLS: ReadonlySet<string> = new Set(["commerce.search_products"]);

/**
 * Kết quả OK của một tool tìm ⇒ chữ model đọc (KHỐI ĐÃ CHỌN, không phải JSON thô) + món đã chọn vào `axis.consultItems`
 * (send_product_card chỉ nhận ref ở đó). Không phải consult-result / site lỗi ⇒ null (caller giữ đường cũ `mcpResultText`).
 * `consult.enabled = false` ⇒ vẫn ghi món (thẻ dùng được) nhưng trả null: model đọc JSON như luật persona cũ.
 * Mỗi lần chọn gọi `bizcityOnConsultPicked` (vết tư vấn R-BCB-10, ghi `consult_traces` từ S95-G5).
 */
/** [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-2: a chat channel has cards unless the page owner switched the card tool off */
export function bizcityChannelHasCards(axis: { surface?: string; toolsOff?: readonly string[] } | undefined): boolean {
  return axis?.surface !== "channel" || !(axis.toolsOff ?? []).includes("send_channel_card");
}

export function bizcityConsultToolText(axis: TurnAxis | undefined, toolName: string, args: Record<string, unknown>, r: HubMcpResult): string | null {
  if (!CONSULT_RESULT_TOOLS.has(toolName)) return null;
  const oc = interpretMcpResult(r);
  if (oc.kind !== "ok") return null;
  const parsed = parseConsultResult(oc.data);
  if (!parsed) return null;
  const minScore = axis?.consult?.minScore ?? CONSULT_DEFAULT_MIN_SCORE;
  const q = typeof args.q === "string" ? args.q : undefined; // [2026-10-11 12:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G2b (R-BCB-9 ngoại lệ gọi đúng tên): chữ khách nhắc ⇒ nhận ra món gọi đúng tên
  const pick = bizcityPickConsult<BizCityConsultItem>(parsed, { minScore, query: q });
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] D95-16 v1.1 — ngân sách của lời gọi ⇒ món gần nhất vượt ngân sách khi không món nào đạt
  const needObj = args.need && typeof args.need === "object" && !Array.isArray(args.need) ? (args.need as Record<string, unknown>) : {};
  const budgetMax = typeof needObj.budget_max === "number" ? needObj.budget_max : typeof needObj.budget_max === "string" && needObj.budget_max.trim() !== "" && Number.isFinite(Number(needObj.budget_max)) ? Number(needObj.budget_max) : undefined;
  const near = pick.picks.length === 0 ? bizcityConsultNearBudget(parsed.items, minScore, budgetMax) : null;
  const nearFit = pick.picks.length === 0 && !near ? bizcityConsultNearFit(parsed.items, minScore, budgetMax) : null; // v1.1b
  if (axis) {
    const have = axis.consultItems ?? [];
    for (const it of [...pick.picks, ...(near ? [near] : []), ...(nearFit ? [nearFit] : [])]) if (!have.some((x) => x.ref === it.ref)) have.push(it); // món gần nhất cũng gửi thẻ được (khi khách muốn xem)
    axis.consultItems = have;
    // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.115: remember what was offered to this customer, so an order placed later can name the product without a second (slow) search
    bizcityRememberOffered(offeredKey(axis), [...pick.picks, ...(near ? [near] : []), ...(nearFit ? [nearFit] : [])].map((it) => ({ ref: it.ref, title: it.title })));
    const need = args.need && typeof args.need === "object" && !Array.isArray(args.need) ? Object.keys(args.need as Record<string, unknown>).slice(0, 12) : [];
    // [2026-10-09 04:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-CU2 — meta.consult (lần tìm cuối của lượt); ms = dòng mcp_calls của chính lời gọi này
    const ms = [...(axis.mcpCalls ?? [])].reverse().find((c) => c.tool === toolName)?.ms ?? 0;
    axis.consultTrace = bizcityConsultMetaOf({ toolName, parsed, pick, minScore, needKeys: need, ms });
    try {
      bizcityOnConsultPicked({
        tenantId: axis.tenantId,
        accountId: axis.accountId,
        // [2026-10-09 04:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G5 — lượt khách không có person_ref (không đoán) ⇒ platform_ref (băm số + UID), cùng một người trên số này
        personRef: axis.contact?.person_ref ?? axis.contact?.platform_ref ?? "",
        domain: parsed.domain,
        needKeys: need,
        candidates: parsed.items.map((i) => ({ ref: i.ref, score: i.match.score, basis: i.match.basis, excluded: (i.match.excluded_by ?? []).length > 0 })),
        suggested: pick.picks.map((p) => p.ref),
        excluded: pick.excluded,
        belowThreshold: pick.belowThreshold,
        askNext: pick.askNext,
        groupRef: bizcityConsultGroupRefOf(args, parsed.items),
      });
    } catch {
      /* vết tư vấn không bao giờ làm hỏng lượt */
    }
  }
  if (axis?.consult && axis.consult.enabled === false) return null;
  return bizcityConsultBlock(parsed, pick, minScore, { budgetMax, near, nearFit, cards: bizcityChannelHasCards(axis), ...(axis?.surface === "channel" ? { cardTool: "send_channel_card" } : {}) }); // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-L30: Messenger has no product-card tool
}

/**
 * Mục prompt "Nhóm hàng của shop" (≤ 1500 byte) - CHỈ khi câu có ý định sản phẩm và số có gói `catalog_map`. Lượt khách lọc
 * theo `axis.productCatIds` (+ con cháu); chủ/nhân sự thấy mọi nhóm. Không có gói / không ý định / lỗi ⇒ "".
 */
export async function bizcityCatalogMapSectionForTurn(p: { tenantId: number; accountId: string; text: string; axis?: TurnAxis }): Promise<string> {
  if (p.tenantId <= 0 || !p.text.trim()) return "";
  const r = await readPack<BizCityCatalogMapGroup>(p.tenantId, p.accountId, "catalog_map", { role: p.axis?.role ?? "customer", modes: p.axis?.modes ?? [], userHash: p.axis?.userHash ?? "" }).catch(() => null);
  if (!r?.ok || r.items.length === 0) return "";
  const groups = p.axis?.role === "customer" || !p.axis ? bizcityCatalogMapForTurn(r.items, p.axis?.productCatIds) : r.items;
  if (groups.length === 0 || !bizcityProductIntent(p.text, groups.map((g) => g.name))) return "";
  recordPackRead(p.axis, { kind: "catalog_map", version: r.pack.version, as_of: r.pack.asOf });
  const sum = bizcityCatalogMapSummary(groups);
  return sum ? `${sum}\n(Dữ liệu tính tới ${r.pack.asOf || "lần đồng bộ gần nhất"}; chỉ là nhóm hàng — không báo giá/tồn từng món từ đây.)` : "";
}
