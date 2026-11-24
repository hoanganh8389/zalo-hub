/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-C5 — chạy cổng nguyên liệu 1.5.0 trong lời gọi automation_run_scenario (doc 50 §7)
import type { HubMcpResult } from "../../brain-core/mcp/hub-mcp-client.js";
import { bizcityParseScenarioRef } from "../../brain-core/mcp/site-tools.js";
import type { AutomationScenarioItem } from "../../brain-core/packs/pack-items.js";
import { interpretMcpResult } from "./mcp-result.js";
import {
  askMarker,
  bizcityAskGateText,
  bizcityAskRoundsFromHistory,
  bizcityConfirmStageInputs,
  bizcityConsentConfirmedFromHistory,
  bizcityContactKnownOf,
  bizcityHaveFromContactKnown,
  bizcityMaskForReadback,
  bizcityScenarioAskPlan,
  bizcitySanitizeScenarioAsk,
  readbackMarker,
  type BizCityContactKnown,
} from "./scenario-ask-gate.js";

/**
 * Chỉ áp cho kịch bản khai 1.5.0 (`ask` hoặc input có `crm_field`/`consent`); kịch bản cũ ⇒ `applies:false` (cổng cũ giữ nguyên).
 *   1. have = tham số model ∪ contact_known (`lookup_before_ask ∋ crm` ⇒ gọi XEM TRƯỚC sớm, không confirm_token, không commit;
 *      bản che của site, đệm 30 phút theo thread);
 *   2. vòng đã hỏi = ghi chú ẩn trong lịch sử; consent "ok" = ghi chú đọc lại + câu đồng ý trong 6 tin gần nhất, hoặc lời
 *      gọi xác nhận (confirm_token: người dùng đã đồng ý bản xem trước có kèm dòng đọc lại);
 *   3. thiếu ⇒ MỘT câu hỏi gộp ≤ max ý (ghi chú ẩn `[hỏi-nguyên-liệu:<slug>]`); quá vòng ⇒ nói rõ thiếu gì + đề nghị nhân viên;
 *      consent chưa ok ⇒ kịch bản có bước xem trước của site (effects order/booking/…) thì GỘP dòng đọc lại vào bản xem trước,
 *      không thì dừng và đọc lại (ghi chú ẩn `[đọc-lại-nguyên-liệu:<slug>]`).
 * Không ném; lỗi đọc lịch sử / xem trước ⇒ coi như chưa biết thêm gì.
 */

export const CONTACT_KNOWN_TTL_MS = 30 * 60_000;
const known = new Map<string, { k: BizCityContactKnown; at: number }>();
const keyOf = (accountId: string, threadId: string) => `${accountId}|${threadId}`;

export function resetContactKnownCacheForTest(): void {
  known.clear();
}

/** Ghi lại `contact_known` của mọi kết quả run_scenario (bản xem trước) để lượt sau không hỏi lại điều CRM đã có */
export function bizcityRememberContactKnown(accountId: string, threadId: string, r: HubMcpResult, now = Date.now()): void {
  const oc = interpretMcpResult(r);
  if (oc.kind !== "ok") return;
  const k = bizcityContactKnownOf(oc.data);
  if (!k) return;
  known.set(keyOf(accountId, threadId), { k, at: now });
  if (known.size > 20_000) for (const [mk, v] of known) if (now - v.at >= CONTACT_KNOWN_TTL_MS) known.delete(mk);
}

function cachedKnown(accountId: string, threadId: string, now: number): BizCityContactKnown | null {
  const hit = known.get(keyOf(accountId, threadId));
  return hit && now - hit.at < CONTACT_KNOWN_TTL_MS ? hit.k : null;
}

export type BizCityAskGateDeps = {
  history: () => Promise<{ role: string; content: string }[]>;
  /** xem trước sớm (không confirm_token) - chỉ để đọc contact_known */
  preview: (args: Record<string, unknown>) => Promise<HubMcpResult>;
  /** ghi chú ẩn vào lịch sử (ToolContext.ghiNhanDaGui) */
  note?: (text: string) => void;
  now?: number;
};

export type BizCityAskGateResult =
  | { applies: false }
  | { applies: true; block: string; crmKnown?: undefined; appendToPreview?: undefined; fillDefaults?: undefined }
  /** qua cổng: `crmKnown` = input CRM đã biết (cổng kiểu dữ liệu cũ bỏ qua chúng, site tự điền từ contact); `appendToPreview` = dòng đọc lại gộp vào bản xem trước;
   *  `fillDefaults` = input `ask_at: confirm` còn trống ⇒ giá trị mặc định cell điền vào args.input TRƯỚC cổng cũ và lời gọi site (PHASE-0.95 S95-Q4) */
  | { applies: true; block?: undefined; crmKnown: string[]; appendToPreview?: string; fillDefaults?: Record<string, string> };

export function bizcityScenarioDeclaresAsk(it: AutomationScenarioItem): boolean {
  return !!it.ask || it.inputs.some((i) => i.crm_field !== undefined || i.consent === true || i.ask_at === "confirm");
}

/** Gộp dòng đọc lại + dòng tin xác nhận tổng (S95-Q4) thành một ghi chú cho bản xem trước */
function bizcityJoinPreviewNotes(...notes: (string | undefined)[]): string | undefined {
  const s = notes.filter((n): n is string => !!n && n.trim() !== "").join(" ");
  return s || undefined;
}

export async function bizcityScenarioAskGate(
  items: readonly AutomationScenarioItem[] | undefined,
  args: Record<string, unknown>,
  where: { accountId: string; threadId: string; needsReadBack: boolean },
  deps: BizCityAskGateDeps,
): Promise<BizCityAskGateResult> {
  const raw = typeof args.scenario_ref === "string" && args.scenario_ref ? args.scenario_ref : typeof args.scenario === "string" ? args.scenario : "";
  const ref = bizcityParseScenarioRef(raw);
  const it = ref ? items?.find((x) => x.slug === ref.slug) : undefined;
  if (!it || !bizcityScenarioDeclaresAsk(it)) return { applies: false };
  const now = deps.now ?? Date.now();
  const ask = bizcitySanitizeScenarioAsk(it.ask);
  const input = args.input && typeof args.input === "object" && !Array.isArray(args.input) ? (args.input as Record<string, unknown>) : {};
  const confirming = typeof args.confirm_token === "string" && args.confirm_token !== "";

  let k = cachedKnown(where.accountId, where.threadId, now);
  const blankIn = (n: string) => input[n] === undefined || input[n] === null || (typeof input[n] === "string" && (input[n] as string).trim() === "");
  if (!k && !confirming && ask.lookup_before_ask.includes("crm") && it.inputs.some((i) => i.required && i.crm_field && blankIn(i.name))) {
    const { confirm_token: _t, ...previewArgs } = args;
    const r = await deps.preview(previewArgs).catch(() => null);
    if (r) {
      bizcityRememberContactKnown(where.accountId, where.threadId, r, now);
      k = cachedKnown(where.accountId, where.threadId, now);
    }
  }
  const fromCrm = bizcityHaveFromContactKnown(it.inputs, k);
  const have: Record<string, unknown> = { ...fromCrm };
  for (const [n, v] of Object.entries(input)) if (!blankIn(n)) have[n] = v;

  const history = await deps.history().catch(() => []);
  const consentNames = it.inputs.filter((i) => i.consent === true).map((i) => i.name);
  const confirmed = confirming || bizcityConsentConfirmedFromHistory(history, it.slug) ? consentNames : [];
  const plan = bizcityScenarioAskPlan({ inputs: it.inputs, ask: it.ask, have, confirmed, roundsDone: bizcityAskRoundsFromHistory(history, it.slug) });

  if (plan.giveUp) return { applies: true, block: bizcityAskGateText(it, plan, have) };
  if (plan.ask.length > 0) {
    deps.note?.(plan.readback.length > 0 ? `${askMarker(it.slug)} ${readbackMarker(it.slug)}` : askMarker(it.slug));
    return { applies: true, block: bizcityAskGateText(it, plan, have) };
  }
  // cổng kiểu dữ liệu cũ bỏ qua chỗ CRM đã biết mà model không điền (site tự điền từ contact; không gửi giá trị che đi)
  const crmKnown = Object.keys(fromCrm).filter((n) => blankIn(n));
  // [2026-10-09 10:44 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-Q4 (Q95-5) — thanh toán (…) hỏi ở tin xác nhận tổng: mặc định vào bản xem trước
  const stage = bizcityConfirmStageInputs(it.inputs, input);
  const fillDefaults = Object.keys(stage.fill).length > 0 ? stage.fill : undefined;
  const confirmNote = where.needsReadBack ? stage.note : "";
  if (plan.readback.length > 0) {
    const line = plan.readback
      .map((n) => {
        const i = it.inputs.find((x) => x.name === n)!;
        return `${i.label || n}: ${bizcityMaskForReadback(i, have[n])}`;
      })
      .join(" · ");
    if (where.needsReadBack) return { applies: true, crmKnown, fillDefaults, appendToPreview: bizcityJoinPreviewNotes(`Khi đọc lại bản xem trước, đọc kèm dạng che để người dùng xác nhận: ${line} (không đọc số đầy đủ).`, confirmNote) };
    deps.note?.(readbackMarker(it.slug));
    return { applies: true, block: bizcityAskGateText(it, plan, have) };
  }
  return { applies: true, crmKnown, fillDefaults, appendToPreview: bizcityJoinPreviewNotes(confirmNote) };
}
