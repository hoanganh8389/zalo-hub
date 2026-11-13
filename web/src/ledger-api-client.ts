/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 03:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C4..C8 — client của `/api/ledger/*` (khớp tay với src/server/routes/ledger-routes.ts
// và src/brain-core/ledger/ledger-read.ts). Tiền là USD dạng số; ₫ = tỷ giá cell chụp theo từng hàng (không nhân lại).
import { request } from "./dashboard-api-client";
import type { ClientRef, PlatformGroupKey } from "./tree-api-client";

export type LedgerRange = "24h" | "7d" | "30d";

export type LedgerTotals = {
  rows: number;
  real_tokens: number;
  billed_tokens: number;
  cost_usd: number;
  revenue_usd: number;
  gross_profit_usd: number;
  gross_margin_pct: number | null;
  cost_vnd: number;
  revenue_vnd: number;
  turns: number;
  sessions: number;
  llm_calls: number;
  tool_calls: { builtin: number; mcp: number };
};

// [2026-10-13 08:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B35 (G6): số hàng llm có token mà giá vốn = 0 (chưa được bù) - luôn có trong thẻ tổng
export type LedgerSummary = LedgerTotals & { range: LedgerRange; from: string; to: string; missing_price?: { rows: number; real_tokens: number } };
export type MissingPriceResponse = { range: LedgerRange; from: string; to: string; rows: number; real_tokens: number; by_model: { model: string; rows: number; real_tokens: number }[]; list: LedgerRow[] };
export type LedgerClientRow = LedgerTotals & { tenant_id: number; client: ClientRef };

export type LedgerRow = {
  seq: number;
  account_seq: number;
  occurred_at: string;
  entry_kind: "llm" | "tool" | "adjust" | "reversal";
  account_id: string;
  platform: string;
  platform_group: PlatformGroupKey;
  platform_label: string;
  channel_ref: string;
  thread_id: string | null;
  turn_id: string | null;
  step_no: number;
  actor_role: "owner" | "staff" | "customer" | "system";
  actor: string | null;
  contact_ref: string | null;
  surface: string;
  provider: string;
  model: string;
  tool: string | null;
  tool_kind: "builtin" | "mcp" | null;
  units: number;
  is_error: boolean;
  prompt_tokens: number;
  completion_tokens: number;
  real_tokens: number;
  billed_tokens: number;
  cost_usd: number | null;
  cost_source: string;
  revenue_usd: number | null;
  markup_pct: number;
  policy_id: number | null;
  cost_vnd: number | null;
  revenue_vnd: number | null;
  row_hash: string;
};

export type TokenPolicyView = {
  id: number;
  scope: "global" | "tenant";
  tenant_id: number | null;
  tenant_label: string;
  follow_global: boolean;
  markup_pct: number;
  usd_vnd_rate: number | null;
  effective_from: string;
  created_at: string;
  created_by: string;
  note: string;
};

export type EffectivePolicy = { source: "tenant" | "global" | "none"; policy_id: number | null; markup_pct: number; usd_vnd_rate: number | null; since: string | null; follow_global: boolean };

export type PoliciesResponse = {
  policies: TokenPolicyView[];
  global: EffectivePolicy;
  tenants: { tenant_id: number; client?: ClientRef; effective: EffectivePolicy }[];
};

// [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.108 S108-B2 — giá sàn gói số Zalo (plan-floor@1)
export type PlanFloorConfigView = { version: number; fee_per_number_month: number; vnd_per_mtok_billed: number; unlimited_reference_mtok: number; effective_from: string; updated_at: string };
export type PlanFloorResponse = {
  config: PlanFloorConfigView | null;
  suggestion: { vnd_per_mtok_billed: number | null; ref_usd_per_mtok: number; usd_vnd_rate: number | null };
  defaults: { unlimited_reference_mtok: number };
  push: { at: string; result: string } | null;
};

export type PanoramaAccount = LedgerTotals & {
  account_id: string;
  label: string;
  platform_group: PlatformGroupKey;
  platform_label: string;
  client_ledger: { last_account_seq: number; acked_seq: number; behind: number; state: string; oldest_unacked_at: string | null; late: boolean };
  flags: string[];
};

export type PanoramaDomain = LedgerTotals & {
  tenant_id: number;
  client: ClientRef;
  policy: { source: "tenant" | "global" | "none"; markup_pct: number; policy_id: number | null; since: string | null; follow_global: boolean };
  accounts: PanoramaAccount[];
  flags: string[];
};

export type CloseView = {
  tenant_id: number;
  client: ClientRef;
  day: string;
  first_seq: number;
  last_seq: number;
  rows: number;
  tool_calls: number;
  sum_real_tokens: number;
  sum_billed_tokens: number;
  sum_cost_usd: number;
  sum_revenue_usd: number;
  last_hash: string;
  closed_at: string;
  hub_ack_at: string | null;
  hub_status: string | null;
  purged_at: string | null;
};

// [2026-10-13 07:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B33 — khớp tay với src/brain-core/ledger/provider-reconcile.ts (ReconcileView)
export type ProviderReconcileStatus = "ok" | "under" | "over" | "no_data" | "shared"; // [2026-10-13 09:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B58 — `shared` = khoá dùng chung
export type ProviderReconcileWindow = {
  id: number;
  window_start: string;
  window_end: string;
  provider_delta_usd: number | null;
  ledger_cost_usd: number;
  diff_usd: number | null;
  coverage_pct: number | null;
  unrecorded_estimate_usd: number;
  status: ProviderReconcileStatus;
  note: string;
};
export type ProviderReconcileView = {
  available: boolean;
  reason: string | null;
  enabled: boolean;
  interval_min: number;
  coverage_target_pct: number;
  management_key_set: boolean;
  shared_key: boolean; // [2026-10-13 09:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B58
  last_snapshot: { taken_at: string; key_label: string; ok: boolean; error: string | null; usage_total_usd: number | null; usage_daily_usd: number | null; byok_usage_total_usd: number | null } | null;
  rolling_24h: Omit<ProviderReconcileWindow, "id" | "window_start" | "window_end"> & { windows: number; no_data_windows: number };
  windows: ProviderReconcileWindow[];
};

export type VerifyResult = { ok: boolean; tenant_id: number; from_seq: number | null; to_seq: number | null; checked: number; first_bad_seq: number | null; reason: string | null; anchor: string; from_day?: string; to_day?: string };

// [2026-10-25 10:22 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-C5 — subject_ref: hàng sổ của MỘT tệp (TL-… / file:…), mở từ menu "📄 Đọc tài liệu"; server lọc khi ledger-routes nhận tham số này (S140-B23)
export type RowQuery = { tenant: number; account?: string; actor_role?: string; actor?: string; thread?: string; kind?: string; subject_ref?: string; from_seq?: number; limit?: number };

const qs = (o: Record<string, string | number | undefined>) =>
  Object.entries(o)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join("&");

export const ledgerApi = {
  summary: (range: LedgerRange) => request<LedgerSummary>(`/api/ledger/summary?range=${range}`),
  missingPrice: (range: LedgerRange) => request<MissingPriceResponse>(`/api/ledger/missing-price?range=${range}`), // [2026-10-13 08:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B35
  byClient: (range: LedgerRange) => request<{ rows: LedgerClientRow[] }>(`/api/ledger/by-client?range=${range}`),
  rows: (q: RowQuery) => request<{ tenant_id: number; client?: ClientRef; rows: LedgerRow[]; next_seq: number | null }>(`/api/ledger/rows?${qs(q)}`),
  panorama: (range: LedgerRange) => request<{ domains: PanoramaDomain[] }>(`/api/ledger/panorama?range=${range}`),
  policies: () => request<PoliciesResponse>("/api/ledger/policies"),
  createPolicy: (body: { scope: "global" | "tenant"; tenant_id?: number; markup_pct?: number; usd_vnd_rate?: number; note?: string; follow_global?: boolean }) =>
    request<{ ok: true; policy: TokenPolicyView }>("/api/ledger/policies", { method: "POST", body: JSON.stringify(body) }),
  planFloor: () => request<PlanFloorResponse>("/api/ledger/plan-floor"),
  setPlanFloor: (body: { fee_per_number_month: number; vnd_per_mtok_billed: number; unlimited_reference_mtok?: number; effective_from?: string }) =>
    request<{ ok: true; config: PlanFloorConfigView; push: string }>("/api/ledger/plan-floor", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  verify: (tenant: number, fromDay: string, toDay: string) => request<VerifyResult>(`/api/ledger/verify?${qs({ tenant, from_day: fromDay, to_day: toDay })}`),
  providerReconcile: (days = 7) => request<ProviderReconcileView>(`/api/ledger/provider-reconcile?days=${days}`), // [2026-10-13 07:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B33
  providerReconcileShared: (shared_key: boolean) => request<{ ok: boolean; view: ProviderReconcileView }>("/api/ledger/provider-reconcile/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ shared_key }) }), // [2026-10-13 09:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B58
  providerReconcileRun: () => request<{ run: { ran: boolean; reason?: string }; view: ProviderReconcileView }>("/api/ledger/provider-reconcile/run", { method: "POST" }),
  closes: (fromDay: string, toDay: string) =>
    request<{ rows: CloseView[]; missing: { tenant_id: number; client?: ClientRef }[]; held_past_retention: number }>(`/api/ledger/closes?${qs({ from_day: fromDay, to_day: toDay })}`),
};

/** $ với số lẻ vừa đủ cho số nhỏ (giá vốn một lượt thường < 1 cent) */
export function fmtUsd(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  const a = Math.abs(n);
  const dp = a === 0 ? 2 : a < 0.01 ? 6 : a < 1 ? 4 : 2;
  return `${n < 0 ? "−" : ""}$${a.toLocaleString("vi-VN", { minimumFractionDigits: dp > 2 ? 2 : dp, maximumFractionDigits: dp })}`;
}

export const fmtVnd = (n: number | null | undefined): string => (n === null || n === undefined ? "—" : `${Math.round(n).toLocaleString("vi-VN")} ₫`);

/** Nhãn số giống SĐT ⇒ che giữa (0909•••118) - dashboard cell không bao giờ in đủ số */
export function maskLabel(label: string): string {
  return label.replace(/(\+?\d{3,4})\d{3,5}(\d{3})/g, "$1•••$2");
}

export const ACTOR_LABEL: Record<string, string> = { owner: "Chủ số", staff: "Nhân sự", customer: "Khách", system: "Hệ thống" };
