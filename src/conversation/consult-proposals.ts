/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// @mcp bizcity-mcp-standard@1 cell-client
// [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G6/G8b — nhịp tiến hoá mỗi giờ (cùng hub-sink rollup): chốt kết cục phiên quá 24 h,
// gom khoảng trống 7 ngày, soạn nháp bằng model rẻ của cell rồi gửi site qua tool hệ thống `registry.proposal.submit` (R-BCB-10, doc 70 §4.3).
// Một lần/ngày/tenant · ≤ 5 đề xuất/tenant/ngày · chỉ mục lặp ≥ 3 · không đề xuất lại cùng đích trong 30 ngày (kể cả bị bỏ/blocked) ·
// site chưa có tool (tools/list thiếu) ⇒ im lặng bỏ qua · cờ CONSULT_PROPOSALS_ENABLED. Cell không bao giờ tự sửa site.
import { getDb } from "../db/index.js";
import { listAccounts, type AccountConfig } from "../config/account-store.js";
import { getTuningForAccount } from "../config/runtime-tuning-settings.js";
import { callSiteTool, listSiteTools, type SiteToolScope } from "../brain-core/mcp/site-tools.js";
import type { HubMcpResult } from "../brain-core/mcp/hub-mcp-client.js";
import { interpretMcpResult } from "../agent/tools/mcp-result.js";
import { createLogger } from "../shared/logger.js";
import { bizcityOwnerSiteScope } from "./memory-push.js";
import { defaultSummaryGenerator, type SummaryGenerator } from "./thread-summarizer.js";
import { bizcityFinalizeConsultTraces } from "./consult-trace-store.js";
import { bizcityConsultGaps } from "./consult-gaps.js";
import { bizcityCatalogGroups, bizcityGroupLabel } from "./consult-groups.js";
import { bizcityParseProposalDraft, bizcityProposalCandidates, bizcityProposalPrompt, type BizCityProposalCandidate } from "./consult-proposal-draft.js";

const log = createLogger("consult-proposals");

export const PROPOSAL_TOOL = "registry.proposal.submit";
export const PROPOSALS_PER_TENANT_DAY = 5;
export const PROPOSAL_TARGET_MEMORY_DAYS = 30;
const DAY_MS = 24 * 60 * 60_000;

export type ConsultProposalDeps = {
  accounts?: () => Promise<Pick<AccountConfig, "id" | "tenantId" | "ownerAgent">[]>;
  hasTool?: (scope: SiteToolScope) => Promise<boolean>;
  call?: (scope: SiteToolScope, args: Record<string, unknown>) => Promise<HubMcpResult>;
  compose?: SummaryGenerator;
  enabled?: (accountId: string) => boolean;
  product?: (tenantId: number, ref: string) => Promise<{ name: string; short: string } | null>;
  now?: Date;
};

export type ConsultProposalReport = { tenants: number; sent: number; blocked: number; skipped_no_tool: number; finalized: number };

/** tenant ⇒ ngày (UTC) đã chạy: một lần/ngày/tenant trong tiến trình (DB vẫn giữ trần 5/ngày nếu tiến trình khởi động lại) */
const ranOn = new Map<number, string>();
export function resetConsultProposalsForTest(): void {
  ranOn.clear();
}

/** Món trong gói `catalog` (mô tả ngắn công khai) để nháp product_advice không bịa */
async function catalogProduct(tenantId: number, ref: string): Promise<{ name: string; short: string } | null> {
  const id = Number(/^product:(\d+)$/.exec(ref)?.[1] ?? 0);
  if (!id) return null;
  const row = await getDb().get<{ items: string }>("SELECT items FROM projection_packs WHERE tenant_id = ? AND kind = 'catalog' ORDER BY synced_at DESC LIMIT 1", [tenantId]);
  try {
    const it = (JSON.parse(row?.items ?? "[]") as { id?: number; name?: string; short_description?: string }[]).find((x) => x.id === id);
    return it?.name ? { name: it.name, short: it.short_description ?? "" } : null;
  } catch {
    return null;
  }
}

async function recentTargets(tenantId: number, now: Date): Promise<{ today: number; seen: Set<string> }> {
  const rows = await getDb().all<{ kind: string; target_ref: string; sent_at: string }>(
    "SELECT kind, target_ref, sent_at FROM consult_proposals WHERE tenant_id = ? AND sent_at >= ?",
    [tenantId, new Date(now.getTime() - PROPOSAL_TARGET_MEMORY_DAYS * DAY_MS).toISOString()],
  );
  const dayCut = new Date(now.getTime() - DAY_MS).toISOString();
  return { today: rows.filter((r) => r.sent_at >= dayCut).length, seen: new Set(rows.map((r) => `${r.kind}|${r.target_ref}`)) };
}

async function submitOne(t: number, acc: { id: string }, scope: SiteToolScope, c: BizCityProposalCandidate, d: Required<Pick<ConsultProposalDeps, "call" | "compose" | "product">>, now: Date): Promise<"pending" | "blocked" | null> {
  const product = c.kind === "product_advice" ? await d.product(t, c.target_ref).catch(() => null) : null;
  const text = await d.compose(bizcityProposalPrompt(c, product), { accountId: acc.id, threadId: `consult-proposal:${t}` }).catch(() => "");
  const draft = bizcityParseProposalDraft(c.kind, text);
  if (!draft) return null;
  const r = await d.call(scope, { kind: c.kind, target_ref: c.target_ref, draft, evidence: { count: c.count, period: "7d" } }).catch(() => null);
  const oc = r ? interpretMcpResult(r) : null;
  if (!oc || oc.kind !== "ok") return null;
  const status = oc.data.status === "blocked" ? "blocked" : "pending";
  const siteId = oc.data.id === undefined || oc.data.id === null ? "" : String(oc.data.id).slice(0, 64);
  await getDb().run(
    "INSERT INTO consult_proposals (tenant_id, account_id, kind, target_ref, target_label, evidence_count, status, site_id, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [t, acc.id, c.kind, c.target_ref, (product?.name || c.target_label).slice(0, 120), c.count, status, siteId, now.toISOString()],
  );
  return status;
}

/** Nhịp mỗi giờ (hub-sink). Không bao giờ ném. */
export async function bizcityConsultEvolutionTick(deps: ConsultProposalDeps = {}): Promise<ConsultProposalReport> {
  const now = deps.now ?? new Date();
  const out: ConsultProposalReport = { tenants: 0, sent: 0, blocked: 0, skipped_no_tool: 0, finalized: 0 };
  out.finalized = await bizcityFinalizeConsultTraces(now).catch(() => 0);
  const enabled = deps.enabled ?? ((id: string) => getTuningForAccount(id, "CONSULT_PROPOSALS_ENABLED"));
  const d = {
    call: deps.call ?? ((s: SiteToolScope, a: Record<string, unknown>) => callSiteTool(s, PROPOSAL_TOOL, a, { readOnly: false })),
    compose: deps.compose ?? defaultSummaryGenerator,
    product: deps.product ?? catalogProduct,
  };
  const day = now.toISOString().slice(0, 10);
  const byTenant = new Map<number, Pick<AccountConfig, "id" | "tenantId" | "ownerAgent">[]>();
  for (const a of await (deps.accounts ?? listAccounts)()) if (a.tenantId > 0) byTenant.set(a.tenantId, [...(byTenant.get(a.tenantId) ?? []), a]);
  for (const [t, accs] of byTenant) {
    if (ranOn.get(t) === day) continue;
    const acc = accs.find((a) => enabled(a.id) && bizcityOwnerSiteScope(a));
    if (!acc) continue;
    ranOn.set(t, day);
    out.tenants++;
    try {
      const groups = await bizcityCatalogGroups(t);
      const cands = bizcityProposalCandidates(await bizcityConsultGaps(t, { limit: 20, now: now.getTime() }), (ref) => bizcityGroupLabel(groups, ref));
      const recent = await recentTargets(t, now);
      const todo = cands.filter((c) => !recent.seen.has(`${c.kind}|${c.target_ref}`)).slice(0, Math.max(0, PROPOSALS_PER_TENANT_DAY - recent.today));
      if (todo.length === 0) continue;
      const scope = bizcityOwnerSiteScope(acc, `consult-proposal-${t}`)!;
      const has = deps.hasTool ? await deps.hasTool(scope) : (await listSiteTools(scope)).tools.some((x) => x.name === PROPOSAL_TOOL);
      if (!has) {
        out.skipped_no_tool++;
        continue;
      }
      for (const c of todo) {
        const st = await submitOne(t, acc, scope, c, d, now).catch(() => null);
        if (st === "pending") out.sent++;
        if (st === "blocked") out.blocked++;
      }
    } catch (err) {
      log.warn({ tenantId: t, err: err instanceof Error ? err.message : String(err) }, "Nhịp đề xuất tư vấn lỗi - thử lại ngày mai");
    }
  }
  if (out.sent > 0 || out.blocked > 0) log.info(out, "Đã gửi đề xuất tư vấn cho chủ duyệt (registry.proposal.submit)");
  return out;
}

export type BizCityProposalRow = { kind: string; target_ref: string; target_label: string; status: string; evidence_count: number; sent_at: string };

/** Đề xuất đã gửi của tenant (mới trước) - trang Tư vấn */
export async function bizcityListConsultProposals(tenantId: number, sinceIso: string, limit = 50): Promise<BizCityProposalRow[]> {
  return getDb().all<BizCityProposalRow>(
    "SELECT kind, target_ref, target_label, status, evidence_count, sent_at FROM consult_proposals WHERE tenant_id = ? AND sent_at >= ? ORDER BY id DESC LIMIT ?",
    [tenantId, sinceIso, limit],
  );
}
