/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-C5 — cổng nguyên liệu biết CRM, consent, số vòng (doc 50 §2/§7, fixture automation/scenario.ask.json)
import type { AutomationScenarioInput, AutomationScenarioItem } from "../../brain-core/packs/pack-items.js";
import { maskPhone } from "../../brain-core/packs/pack-items.js";

/**
 * Bản khai 1.5.0 của một kịch bản: `inputs[].crm_field` (tra `contact_known` trước khi hỏi), `inputs[].consent` (giá trị có sẵn
 * vẫn đọc lại che + chờ "ok"), `ask {max_questions_per_message, max_rounds, lookup_before_ask}`. KHÔNG có trạng thái riêng:
 * mỗi lượt cell nhìn lại (tham số model + contact_known + lịch sử gần) và tính lại còn thiếu gì. Số vòng đã hỏi = số ghi chú ẩn
 * `[hỏi-nguyên-liệu:<slug>]` của bot trong lịch sử gần (tool ghi qua ghiNhanDaGui, người nhắn không thấy).
 * Bước Hỏi = MỘT câu hỏi gộp ≤ max ý (chủ giữ luật chung "thiếu thông tin thì hỏi lại đúng một câu").
 */

export const SCENARIO_CRM_FIELDS = ["name", "phone", "email", "address", "birthday"] as const;
export type BizCityCrmField = (typeof SCENARIO_CRM_FIELDS)[number];
export const SCENARIO_LOOKUPS = ["crm", "memory"] as const;
export type BizCityScenarioAsk = { max_questions_per_message: number; max_rounds: number; lookup_before_ask: ("crm" | "memory")[] };

export const SCENARIO_ASK_DEFAULT: BizCityScenarioAsk = { max_questions_per_message: 3, max_rounds: 2, lookup_before_ask: [] };
/** Lịch sử gần để tìm "ok" của consent (doc 50 §7: 6 tin) */
export const CONSENT_LOOKBACK_MESSAGES = 6;

const clamp = (v: unknown, lo: number, hi: number, dflt: number): number => {
  const n = typeof v === "number" ? v : Number.NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : dflt;
};

/** Khối `ask` của bản khai ⇒ hình chuẩn (fixture `sanitize`): 1–3 ý, 1–3 vòng, lookup ⊂ [crm, memory]; vắng ⇒ mặc định */
export function bizcitySanitizeScenarioAsk(raw: unknown): BizCityScenarioAsk {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!o) return { ...SCENARIO_ASK_DEFAULT, lookup_before_ask: [] };
  const look = Array.isArray(o.lookup_before_ask) ? o.lookup_before_ask : [];
  return {
    max_questions_per_message: clamp(o.max_questions_per_message, 1, 3, SCENARIO_ASK_DEFAULT.max_questions_per_message),
    max_rounds: clamp(o.max_rounds, 1, 3, SCENARIO_ASK_DEFAULT.max_rounds),
    lookup_before_ask: SCENARIO_LOOKUPS.filter((l) => look.includes(l)),
  };
}

export type BizCityAskPlan = { ask: string[]; readback: string[]; giveUp: boolean; missing: string[] };

const blank = (v: unknown): boolean => v === undefined || v === null || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0);
const asksUser = (p: AutomationScenarioInput): boolean => !p.source || p.source === "ask_user";

/**
 * THUẦN (fixture `cases`): need = input bắt buộc không phải site_default; miss = need − have.
 *   miss ≠ ∅ ∧ đã hỏi ≥ max_rounds vòng ⇒ giveUp (không hỏi thêm, không đọc lại);
 *   ask = các input hỏi-người còn thiếu, đúng thứ tự khai, tối đa max ý;
 *   readback = input consent ĐÃ có giá trị nhưng chưa nằm trong `confirmed`.
 */
export function bizcityScenarioAskPlan(p: { inputs: readonly AutomationScenarioInput[]; ask?: unknown; have: Record<string, unknown>; confirmed: readonly string[]; roundsDone: number }): BizCityAskPlan {
  const ask = bizcitySanitizeScenarioAsk(p.ask);
  // [2026-10-09 10:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-Q4 (Q95-5) — input `ask_at: "confirm"` có mặc định không bao giờ là "thiếu"
  // (cell điền mặc định vào bản xem trước) và không bao giờ vào câu hỏi gộp: người dùng đổi nó ở tin xác nhận tổng.
  const need = p.inputs.filter((i) => i.required && i.source !== "site_default" && !(i.ask_at === "confirm" && i.default));
  const missing = need.filter((i) => blank(p.have[i.name])).map((i) => i.name);
  if (missing.length > 0 && p.roundsDone >= ask.max_rounds) return { ask: [], readback: [], giveUp: true, missing };
  const toAsk = need.filter((i) => missing.includes(i.name) && asksUser(i) && i.ask_at !== "confirm").slice(0, ask.max_questions_per_message).map((i) => i.name);
  const readback = p.inputs.filter((i) => i.consent === true && !blank(p.have[i.name]) && !p.confirmed.includes(i.name)).map((i) => i.name);
  return { ask: toAsk, readback, giveUp: false, missing };
}

/**
 * [2026-10-09 10:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-Q4 (Q95-5) — THUẦN: input `ask_at: "confirm"` còn trống ⇒ điền `default`
 * (bản xem trước và lời xác nhận cùng giá trị ⇒ confirm_token khớp) + một dòng dặn tin xác nhận tổng nêu giá trị và hỏi gộp câu của nó.
 */
export function bizcityConfirmStageInputs(inputs: readonly AutomationScenarioInput[], input: Record<string, unknown>): { fill: Record<string, string>; note: string } {
  const fill: Record<string, string> = {};
  const parts: string[] = [];
  for (const i of inputs) {
    if (i.ask_at !== "confirm") continue;
    const cur = blank(input[i.name]) ? (i.default ?? "") : String(input[i.name]);
    if (blank(input[i.name]) && i.default) fill[i.name] = i.default;
    if (!cur) continue;
    const ask = i.ask || `${i.label || i.name}?`;
    parts.push(`«${i.label || i.name}: ${cur}» (hỏi gộp: «${ask}»${i.options?.length ? `, lựa chọn: ${i.options.join(" / ")}` : ""})`);
  }
  const note = parts.length
    ? `Tin xác nhận tổng phải nêu ${parts.join(" · ")} trong CÙNG một câu chốt. Người dùng chỉ "ok" ⇒ xác nhận như cũ; người dùng đổi lựa chọn ⇒ gọi lại bản xem trước với giá trị mới (bỏ confirm_token cũ), không hỏi thêm gì khác.`
    : "";
  return { fill, note };
}

/** `contact_known` của bản xem trước (đã che) ⇒ giá trị "đã có" theo crm_field. Không bao giờ chứa số đầy đủ. */
export type BizCityContactKnown = { name?: string; phone_masked?: string; address_masked?: string; has_email?: boolean; has_birthday?: boolean };

export function bizcityHaveFromContactKnown(inputs: readonly AutomationScenarioInput[], known: BizCityContactKnown | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!known) return out;
  for (const i of inputs) {
    const v =
      i.crm_field === "name" ? (known.name ?? "") :
      i.crm_field === "phone" ? (known.phone_masked ?? "") :
      i.crm_field === "address" ? (known.address_masked ?? "") :
      i.crm_field === "email" ? (known.has_email ? "(đã có trong CRM)" : "") :
      i.crm_field === "birthday" ? (known.has_birthday ? "(đã có trong CRM)" : "") : "";
    if (v.trim()) out[i.name] = v.trim();
  }
  return out;
}

/** `contact_known` trong dữ liệu trả về của run_scenario (preview) ⇒ hình chuẩn, hoặc null */
export function bizcityContactKnownOf(data: Record<string, unknown> | null | undefined): BizCityContactKnown | null {
  // [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-C5 — site (S95-A3) trả ở `data.preview.contact_known`; chấp nhận cả mức trên cùng
  const o = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
  const k = o(o(data?.preview)?.contact_known) ?? o(data?.contact_known);
  if (!k) return null;
  const s = (v: unknown) => (typeof v === "string" ? v.slice(0, 120) : "");
  return { name: s(k.name), phone_masked: maskPhone(k.phone_masked) || "", address_masked: s(k.address_masked), has_email: k.has_email === true, has_birthday: k.has_birthday === true };
}

export const askMarker = (slug: string): string => `[hỏi-nguyên-liệu:${slug}]`;
export const readbackMarker = (slug: string): string => `[đọc-lại-nguyên-liệu:${slug}]`;

type Msg = { role: string; content: string };
const OK_RE = /(^|[^\p{L}])(ok|oke|okie|okay|đúng|đúng rồi|được|đồng ý|ừ|ừm|vâng|dạ đúng|chuẩn|chính xác|yes)($|[^\p{L}])/iu;

/** Số vòng đã hỏi kịch bản `slug` = số tin bot (trong lịch sử truyền vào) mang ghi chú ẩn của slug đó */
export function bizcityAskRoundsFromHistory(history: readonly Msg[], slug: string): number {
  const m = askMarker(slug);
  return history.filter((h) => h.role === "assistant" && h.content.includes(m)).length;
}

/** Consent của `slug` đã "ok": trong 6 tin gần nhất có ghi chú đọc lại của bot và SAU nó một tin người dùng đồng ý */
export function bizcityConsentConfirmedFromHistory(history: readonly Msg[], slug: string, lookback = CONSENT_LOOKBACK_MESSAGES): boolean {
  const recent = history.slice(-lookback);
  const at = recent.map((h) => h.role === "assistant" && h.content.includes(readbackMarker(slug))).lastIndexOf(true);
  if (at < 0) return false;
  return recent.slice(at + 1).some((h) => h.role === "user" && OK_RE.test(h.content.trim().toLowerCase()));
}

/** Giá trị đọc lại dạng che (SĐT ⇒ …123; chữ khác ⇒ 12 ký tự đầu + …) */
export function bizcityMaskForReadback(input: AutomationScenarioInput, v: unknown): string {
  const s = typeof v === "string" ? v.trim() : v == null ? "" : String(v);
  if (!s) return "";
  if (input.crm_field === "phone" || s.replace(/\D/g, "").length >= 8) return maskPhone(s) || "…";
  if (s.startsWith("…") || s.startsWith("(")) return s;
  return [...s].length > 12 ? `${[...s].slice(0, 12).join("")}…` : s;
}

/** Câu trả model khi cổng chặn (chưa gọi site): MỘT câu hỏi gộp / đọc lại che / bỏ cuộc */
export function bizcityAskGateText(item: Pick<AutomationScenarioItem, "name" | "inputs">, plan: BizCityAskPlan, have: Record<string, unknown>): string {
  const label = (n: string) => {
    const i = item.inputs.find((x) => x.name === n);
    return i?.label || n;
  };
  if (plan.giveUp) {
    return `scenario_ask_gave_up: đã hỏi đủ số vòng cho «${item.name}» mà vẫn thiếu: ${plan.missing.map(label).join(", ")}. Nói rõ với người dùng còn thiếu những gì và đề nghị nhân viên hỗ trợ tiếp; KHÔNG hỏi lại lần nữa, không gọi lại kịch bản này trong lượt.`;
  }
  const lines: string[] = [];
  if (plan.ask.length > 0) {
    const qs = plan.ask.map((n) => {
      const i = item.inputs.find((x) => x.name === n);
      return i?.ask || `${label(n)}?`;
    });
    lines.push(`scenario_materials_missing: «${item.name}» còn thiếu — CHƯA gửi website. Hỏi người dùng đúng MỘT câu gộp các ý sau (theo thứ tự, ý đầu quan trọng nhất), tự nhiên, không đánh số bước: ${qs.map((q) => `«${q}»`).join(" · ")}.`);
  }
  if (plan.readback.length > 0) {
    const rb = plan.readback.map((n) => {
      const i = item.inputs.find((x) => x.name === n)!;
      return `${label(n)}: ${bizcityMaskForReadback(i, have[n])}`;
    });
    lines.push(`${plan.ask.length > 0 ? "Trong cùng câu đó" : `scenario_consent_readback: «${item.name}» — CHƯA gửi website.`} đọc lại dạng che cho người dùng xác nhận: ${rb.join(" · ")} — chờ họ trả lời "ok" rồi mới gọi lại kịch bản (không đọc số đầy đủ).`);
  }
  return lines.join("\n");
}
