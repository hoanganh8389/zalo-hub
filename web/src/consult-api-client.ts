/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G7 — client của `/api/consult/*` (khớp tay với src/server/routes/consult-routes.ts).
// Không có person_ref / UID / account_id trong dữ liệu trả về; tỷ lệ là phân số 0..1.
import { request } from "./dashboard-api-client";

export type ConsultSummary = {
  tenant_id: number;
  days: number;
  questions_before_first_suggestion: number;
  chosen_rate: number;
  no_match_rate: number;
  proposals_week: number;
  sessions: number;
  suggested_sessions: number;
  proposals_by_status: { pending: number; blocked: number };
  targets: { questions_before_first_suggestion: number; chosen_rate: number; no_match_rate: number };
  threshold: { min_score: number; source: "guru" | "default" };
};

export type ConsultGaps = {
  tenant_id: number;
  days: number;
  no_match: { group: string; group_ref: string; need_keys: string[]; count: number }[];
  missing_ask: { group: string; group_ref: string; ask: string; count: number }[];
  declined: { ref: string; suggested: number; chosen: number; declined_rate: number }[];
};

export type ConsultProposal = { kind: string; target_ref: string; target_label: string; status: string; evidence_count: number; sent_at: string };

const q = (tenantId: number, accountId?: string, days?: number) =>
  `tenantId=${tenantId}${accountId ? `&accountId=${encodeURIComponent(accountId)}` : ""}${days ? `&days=${days}` : ""}`;

export const consultApi = {
  summary: (tenantId: number, accountId?: string, days?: number) => request<ConsultSummary>(`/api/consult/summary?${q(tenantId, accountId, days)}`),
  gaps: (tenantId: number, accountId?: string, days?: number) => request<ConsultGaps>(`/api/consult/gaps?${q(tenantId, accountId, days)}`),
  proposals: (tenantId: number) => request<{ tenant_id: number; proposals: ConsultProposal[] }>(`/api/consult/proposals?${q(tenantId)}`),
};
