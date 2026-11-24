/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G7 — `/api/consult/*` cho trang Tư vấn (doc 25 §2.2, lane CU §1, mockup ①):
// summary (4 chỉ số doc 70 §0) · gaps (3 mục khoảng trống, S95-G6) · proposals (đề xuất đã gửi, S95-G8b). Chỉ đọc `consult_traces` /
// `consult_proposals` của cell - KHÔNG BAO GIỜ trả person_ref, UID, tên, SĐT, account_id (số Zalo trông như SĐT).
import { Hono, type Context } from "hono";
import { listAccounts, type AccountConfig } from "../../config/account-store.js";
import { getDb } from "../../db/index.js";
import { bizcityConsultThresholdOf } from "./client-mcp-routes.js";
import { bizcityConsultGapsOf, bizcityConsultKpiOf, bizcityConsultWindow, CONSULT_GAP_DAYS } from "../../conversation/consult-gaps.js";
import { bizcityCatalogGroups, bizcityGroupLabel } from "../../conversation/consult-groups.js";
import { bizcityListConsultProposals } from "../../conversation/consult-proposals.js";

const DAY_MS = 24 * 60 * 60_000;
export const CONSULT_TARGETS = { questions_before_first_suggestion: 2, chosen_rate: 0.5, no_match_rate: 0.05 } as const;

/** `filtered` = người xem chọn một số (lọc vết theo số đó); không ⇒ cả tenant, số đầu chỉ để đọc ngưỡng Guru */
type Scope = { tenantId: number; account: AccountConfig | null; days: number; filtered: boolean };

/** tenantId hợp lệ + (tuỳ chọn) số thuộc tenant + cửa sổ ngày 1..30 (mặc định 7) */
async function scopeOf(c: Context): Promise<Scope | Response> {
  const tenantId = Number(c.req.query("tenantId"));
  if (!Number.isInteger(tenantId) || tenantId <= 0) return c.json({ error: "tenantId phải là số nguyên dương" }, 400);
  const accounts = (await listAccounts()).filter((a) => a.tenantId === tenantId);
  const known = await getDb().get<{ n: number }>("SELECT 1 AS n FROM tenants WHERE key_id = ?", [tenantId]);
  if (!known && accounts.length === 0) return c.json({ error: "Không có client này trên cell" }, 404);
  const wanted = (c.req.query("accountId") ?? c.req.query("account_id") ?? "").trim();
  const account = wanted ? (accounts.find((a) => a.id === wanted) ?? null) : null;
  if (wanted && !account) return c.json({ error: "Số này không thuộc client" }, 404);
  const d = Number(c.req.query("days") ?? CONSULT_GAP_DAYS);
  const days = Number.isInteger(d) && d >= 1 && d <= 30 ? d : CONSULT_GAP_DAYS;
  return { tenantId, account: account ?? accounts[0] ?? null, days, filtered: !!account };
}

export const consultRoutes = new Hono()
  // ô chỉ số (mockup ①): câu hỏi trước gợi ý đầu · được chọn · không khớp · đề xuất tuần này
  .get("/summary", async (c) => {
    const s = await scopeOf(c);
    if (s instanceof Response) return s;
    const accountFilter = s.filtered ? s.account?.id : undefined;
    const rows = await bizcityConsultWindow(s.tenantId, s.days, accountFilter);
    const kpi = bizcityConsultKpiOf(rows);
    const week = await bizcityListConsultProposals(s.tenantId, new Date(Date.now() - 7 * DAY_MS).toISOString(), 500);
    // ngưỡng hiện hành = profile Guru đang cache của số (chỉnh ở Bot Studio của site); chưa có ⇒ 60
    const th = await bizcityConsultThresholdOf(s.tenantId, s.account);
    return c.json({
      tenant_id: s.tenantId,
      days: s.days,
      questions_before_first_suggestion: kpi.questions_before_first_suggestion,
      chosen_rate: kpi.chosen_rate,
      no_match_rate: kpi.no_match_rate,
      proposals_week: week.length,
      sessions: kpi.sessions,
      suggested_sessions: kpi.suggested_sessions,
      proposals_by_status: { pending: week.filter((p) => p.status === "pending").length, blocked: week.filter((p) => p.status === "blocked").length },
      targets: CONSULT_TARGETS,
      threshold: { min_score: th.min_score, source: th.source },
    });
  })

  // ba bảng khoảng trống (S95-G6): nhóm (tên) · khoá nhu cầu (tên khoá) · số lần
  .get("/gaps", async (c) => {
    const s = await scopeOf(c);
    if (s instanceof Response) return s;
    const accountFilter = s.filtered ? s.account?.id : undefined;
    const gaps = bizcityConsultGapsOf(await bizcityConsultWindow(s.tenantId, s.days, accountFilter));
    const groups = await bizcityCatalogGroups(s.tenantId, s.account?.id);
    const label = (ref: string) => bizcityGroupLabel(groups, ref);
    return c.json({
      tenant_id: s.tenantId,
      days: s.days,
      no_match: gaps.no_match.map((g) => ({ group: label(g.group_ref), group_ref: g.group_ref, need_keys: g.need_keys, count: g.count })),
      missing_ask: gaps.missing_ask.map((g) => ({ group: label(g.group_ref), group_ref: g.group_ref, ask: g.ask, count: g.count })),
      declined: gaps.declined.map((d) => ({ ref: d.ref, suggested: d.suggested, chosen: d.chosen, declined_rate: d.declined_rate })),
    });
  })

  // đề xuất cell đã gửi chủ (S95-G8b) - trạng thái site trả lúc gửi
  .get("/proposals", async (c) => {
    const s = await scopeOf(c);
    if (s instanceof Response) return s;
    const rows = await bizcityListConsultProposals(s.tenantId, new Date(Date.now() - 30 * DAY_MS).toISOString());
    return c.json({
      tenant_id: s.tenantId,
      proposals: rows.map((p) => ({ kind: p.kind, target_ref: p.target_ref, target_label: p.target_label || p.target_ref, status: p.status, evidence_count: Number(p.evidence_count ?? 0), sent_at: p.sent_at })),
    });
  });
