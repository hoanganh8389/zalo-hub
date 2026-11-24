/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 02:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C1/C2/C4/C6/C8 — đọc sổ cái token cho dashboard cell
//
// Mọi tổng cộng TỪ `token_ledger` (gồm reversal / adjust), không tính lại từ agent_turns. ₫ dùng tỷ giá chụp theo từng hàng
// (`usd_vnd_rate_c`), không nhân tỷ giá mới. Số tiền trả về là số (USD) - selfcheck B6/C4 so công thức trên chính các số này.
// Không bao giờ trả UID / SĐT / WP user id: người = vai + 8 ký tự đầu của user_hash; khách = contact_ref (băm).
import { getDb, type SqlParam } from "../../db/index.js";
import { clientRefs, PLATFORM_GROUP_LABEL, platformGroup, type ClientRef, type PlatformGroup } from "../../server/client-ref.js";
import { canonicalOf, type LedgerDbRow } from "./ledger-math.js";
import { LEDGER_COLUMNS } from "./ledger-store.js";
import { loadPolicies, resolvePolicyFrom } from "./token-policy.js";

export type LedgerRange = "24h" | "7d" | "30d";
export const LEDGER_RANGES: readonly LedgerRange[] = ["24h", "7d", "30d"];

export function rangeOf(raw: string | undefined, now: Date = new Date()): { range: LedgerRange; from: string; to: string } {
  const range: LedgerRange = (LEDGER_RANGES as readonly string[]).includes(raw ?? "") ? (raw as LedgerRange) : "7d";
  const ms = range === "24h" ? 86_400_000 : range === "7d" ? 7 * 86_400_000 : 30 * 86_400_000;
  return { range, from: new Date(now.getTime() - ms).toISOString(), to: now.toISOString() };
}

/** Sổ cái gọi platform Zalo là `zalo_personal` (fixture); cây UI (R-CLIENT-TREE) gọi nhóm `zalo` */
export function ledgerPlatformGroup(platform: string): PlatformGroup {
  if (platform === "zalo_personal") return "zalo";
  if (platform === "web") return "web";
  return platformGroup(platform);
}

const e8 = (v: unknown): number => Number(v ?? 0) / 1e8;
const round8 = (n: number): number => Math.round(n * 1e8) / 1e8;

type SumRow = {
  n_rows: number;
  s_real: number | null;
  billed: number | null;
  cost: number | null;
  rev: number | null;
  cost_vnd_e10: number | null;
  rev_vnd_e10: number | null;
  turns: number;
  threads: number;
  llm: number | null;
  tool_builtin: number | null;
  tool_mcp: number | null;
};

const SUM_SELECT = `COUNT(*) AS n_rows, SUM(real_tokens) AS s_real, SUM(billed_tokens) AS billed,
  SUM(COALESCE(cost_e8, 0)) AS cost, SUM(COALESCE(revenue_e8, 0)) AS rev,
  SUM(COALESCE(cost_e8, 0) * COALESCE(usd_vnd_rate_c, 0)) AS cost_vnd_e10, SUM(COALESCE(revenue_e8, 0) * COALESCE(usd_vnd_rate_c, 0)) AS rev_vnd_e10,
  COUNT(DISTINCT CASE WHEN entry_kind = 'llm' THEN turn_id END) AS turns, COUNT(DISTINCT thread_id) AS threads,
  SUM(CASE WHEN entry_kind = 'llm' THEN 1 ELSE 0 END) AS llm,
  SUM(CASE WHEN entry_kind = 'tool' AND tool_kind = 'builtin' THEN 1 ELSE 0 END) AS tool_builtin,
  SUM(CASE WHEN entry_kind = 'tool' AND tool_kind = 'mcp' THEN 1 ELSE 0 END) AS tool_mcp`;

export type LedgerTotals = {
  rows: number;
  real_tokens: number;
  billed_tokens: number;
  cost_usd: number;
  revenue_usd: number;
  gross_profit_usd: number;
  /** % lãi gộp trên doanh thu; null khi doanh thu 0 */
  gross_margin_pct: number | null;
  cost_vnd: number;
  revenue_vnd: number;
  turns: number;
  sessions: number;
  llm_calls: number;
  tool_calls: { builtin: number; mcp: number };
};

function totalsOf(r: SumRow | undefined): LedgerTotals {
  const cost = round8(e8(r?.cost));
  const rev = round8(e8(r?.rev));
  return {
    rows: Number(r?.n_rows ?? 0),
    real_tokens: Number(r?.s_real ?? 0),
    billed_tokens: Number(r?.billed ?? 0),
    cost_usd: cost,
    revenue_usd: rev,
    gross_profit_usd: round8(rev - cost),
    gross_margin_pct: rev > 0 ? Math.round(((rev - cost) / rev) * 10000) / 100 : null,
    cost_vnd: Math.round(Number(r?.cost_vnd_e10 ?? 0) / 1e10),
    revenue_vnd: Math.round(Number(r?.rev_vnd_e10 ?? 0) / 1e10),
    turns: Number(r?.turns ?? 0),
    sessions: Number(r?.threads ?? 0),
    llm_calls: Number(r?.llm ?? 0),
    tool_calls: { builtin: Number(r?.tool_builtin ?? 0), mcp: Number(r?.tool_mcp ?? 0) },
  };
}

/** C4 thẻ tổng (mọi tenant) trong khoảng */
export async function ledgerSummary(from: string, to: string, tenantId?: number): Promise<LedgerTotals> {
  const params: SqlParam[] = [from, to];
  if (tenantId !== undefined) params.push(tenantId);
  const r = await getDb().get<SumRow>(`SELECT ${SUM_SELECT} FROM token_ledger WHERE occurred_at >= ? AND occurred_at < ?${tenantId !== undefined ? " AND tenant_id = ?" : ""}`, params);
  return totalsOf(r);
}

/** C4 bảng theo client (cả tenant 0 - Σ client = tổng, selfcheck C4) */
export async function ledgerByClient(from: string, to: string): Promise<(LedgerTotals & { tenant_id: number; client: ClientRef })[]> {
  const rows = await getDb().all<SumRow & { tenant_id: number }>(`SELECT tenant_id, ${SUM_SELECT} FROM token_ledger WHERE occurred_at >= ? AND occurred_at < ? GROUP BY tenant_id`, [from, to]);
  const refs = await clientRefs(rows.map((r) => Number(r.tenant_id)));
  return rows
    .map((r) => ({ tenant_id: Number(r.tenant_id), client: refs.get(Number(r.tenant_id))!, ...totalsOf(r) }))
    .sort((a, b) => b.real_tokens - a.real_tokens);
}

/** Tổng theo tenant cho thẻ Theo client / Sessions (C2) - một câu, nhiều tenant */
export async function ledgerTotalsByTenant(from: string, tenantIds?: readonly number[]): Promise<Map<number, LedgerTotals>> {
  const out = new Map<number, LedgerTotals>();
  if (tenantIds && tenantIds.length === 0) return out;
  const ids = tenantIds ? ` AND tenant_id IN (${tenantIds.map(() => "?").join(",")})` : "";
  const rows = await getDb().all<SumRow & { tenant_id: number }>(`SELECT tenant_id, ${SUM_SELECT} FROM token_ledger WHERE occurred_at >= ?${ids} GROUP BY tenant_id`, [from, ...(tenantIds ?? [])]);
  for (const r of rows) out.set(Number(r.tenant_id), totalsOf(r));
  return out;
}

export type LedgerRowView = {
  seq: number;
  account_seq: number;
  occurred_at: string;
  entry_kind: string;
  account_id: string;
  platform: string;
  platform_group: PlatformGroup;
  platform_label: string;
  channel_ref: string;
  thread_id: string | null;
  turn_id: string | null;
  step_no: number;
  actor_role: string;
  /** 8 ký tự đầu - đủ để lọc một người, vô dụng để dò ngược */
  actor: string | null;
  contact_ref: string | null;
  surface: string;
  provider: string;
  model: string;
  tool: string | null;
  tool_kind: string | null;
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
  /** [2026-10-25 09:49 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-C5 — tệp mà hàng phục vụ (TL-… / file:…), null = không gắn tệp */
  subject_ref: string | null;
};

export function rowView(r: LedgerDbRow): LedgerRowView {
  const c = canonicalOf(r);
  const rate = r.usd_vnd_rate_c === null || r.usd_vnd_rate_c === undefined ? null : Number(r.usd_vnd_rate_c) / 100;
  const cost = c.cost_usd === null ? null : Number(c.cost_usd);
  const rev = c.revenue_usd === null ? null : Number(c.revenue_usd);
  const group = ledgerPlatformGroup(c.platform);
  return {
    seq: c.seq,
    account_seq: c.account_seq,
    occurred_at: c.occurred_at,
    entry_kind: c.entry_kind,
    account_id: c.account_id,
    platform: c.platform,
    platform_group: group,
    platform_label: PLATFORM_GROUP_LABEL[group],
    channel_ref: c.channel_ref,
    thread_id: c.thread_id,
    turn_id: c.turn_id,
    step_no: c.step_no,
    actor_role: c.actor_role,
    actor: c.actor_user_hash ? c.actor_user_hash.slice(0, 8) : null,
    contact_ref: c.contact_ref,
    surface: c.surface,
    provider: c.provider,
    model: c.model,
    tool: c.tool,
    tool_kind: c.tool_kind,
    units: Number(c.units),
    is_error: c.is_error === 1,
    prompt_tokens: c.prompt_tokens,
    completion_tokens: c.completion_tokens,
    real_tokens: c.real_tokens,
    billed_tokens: c.billed_tokens,
    cost_usd: cost,
    cost_source: c.cost_source,
    revenue_usd: rev,
    markup_pct: Number(c.markup_pct),
    policy_id: c.policy_id,
    cost_vnd: cost !== null && rate !== null ? Math.round(cost * rate) : null,
    revenue_vnd: rev !== null && rate !== null ? Math.round(rev * rate) : null,
    row_hash: r.row_hash,
    subject_ref: r.subject_ref ?? null, // [2026-10-25 09:49 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-C5
  };
}

// [2026-10-25 09:49 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-C5 — + subjectRef: hàng sổ của MỘT tệp (người gọi đã kiểm bằng USAGE_SUBJECT_RE)
export type RowFilter = { tenantId: number; fromSeq?: number; limit?: number; accountId?: string; actorRole?: string; actor?: string; threadId?: string; kind?: string; subjectRef?: string; order?: "asc" | "desc" };

/** C4 hàng sổ của một client, lọc theo cây Client › Nền tảng › Số › Người › Phiên (filter đi trong URL của trang) */
export async function ledgerRows(f: RowFilter): Promise<{ rows: LedgerRowView[]; next_seq: number | null }> {
  const where = ["tenant_id = ?"];
  const params: SqlParam[] = [f.tenantId];
  if (f.fromSeq !== undefined) {
    where.push(f.order === "asc" ? "seq >= ?" : "seq <= ?");
    params.push(f.fromSeq);
  }
  if (f.accountId) {
    where.push("account_id = ?");
    params.push(f.accountId);
  }
  if (f.actorRole) {
    where.push("actor_role = ?");
    params.push(f.actorRole);
  }
  if (f.actor && /^[a-f0-9]{4,64}$/i.test(f.actor)) {
    where.push("actor_user_hash LIKE ?");
    params.push(`${f.actor.toLowerCase()}%`);
  }
  if (f.threadId) {
    where.push("thread_id = ?");
    params.push(f.threadId);
  }
  if (f.kind) {
    where.push("entry_kind = ?");
    params.push(f.kind);
  }
  if (f.subjectRef) {
    where.push("subject_ref = ?"); // [2026-10-25 09:49 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-C5 — index idx_tl_subject (tenant_id, subject_ref)
    params.push(f.subjectRef);
  }
  const limit = Math.max(1, Math.min(500, Math.trunc(f.limit ?? 50)));
  const dir = f.order === "asc" ? "ASC" : "DESC";
  const rows = await getDb().all<LedgerDbRow>(`SELECT ${LEDGER_COLUMNS} FROM token_ledger WHERE ${where.join(" AND ")} ORDER BY seq ${dir} LIMIT ${limit + 1}`, params);
  const page = rows.slice(0, limit);
  const more = rows[limit];
  return { rows: page.map(rowView), next_seq: more ? Number(more.seq) : null };
}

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

/** C6 trạng thái chốt của MỘT ngày (hoặc các ngày trong khoảng) + tenant chưa chốt */
export async function ledgerCloses(fromDay: string, toDay: string = fromDay): Promise<{ rows: CloseView[]; missing: { tenant_id: number; client: ClientRef }[] }> {
  const db = getDb();
  const rows = await db.all<{ tenant_id: number; day: string; first_seq: number; last_seq: number; rows_count: number; tool_calls: number; sum_real_tokens: number; sum_billed_tokens: number; sum_cost_e8: number; sum_revenue_e8: number; last_hash: string; closed_at: string; hub_ack_at: string | null; hub_status: string | null; purged_at: string | null }>(
    "SELECT * FROM token_ledger_closes WHERE day >= ? AND day <= ? ORDER BY day DESC, tenant_id ASC",
    [fromDay, toDay],
  );
  const heads = await db.all<{ t: number }>("SELECT tenant_id AS t FROM token_ledger_heads");
  const closedOnLast = new Set(rows.filter((r) => r.day === toDay).map((r) => Number(r.tenant_id)));
  const missingIds = heads.map((h) => Number(h.t)).filter((t) => !closedOnLast.has(t));
  const refs = await clientRefs([...rows.map((r) => Number(r.tenant_id)), ...missingIds]);
  return {
    rows: rows.map((r) => ({
      tenant_id: Number(r.tenant_id),
      client: refs.get(Number(r.tenant_id))!,
      day: r.day,
      first_seq: Number(r.first_seq),
      last_seq: Number(r.last_seq),
      rows: Number(r.rows_count),
      tool_calls: Number(r.tool_calls),
      sum_real_tokens: Number(r.sum_real_tokens),
      sum_billed_tokens: Number(r.sum_billed_tokens),
      sum_cost_usd: e8(r.sum_cost_e8),
      sum_revenue_usd: e8(r.sum_revenue_e8),
      last_hash: r.last_hash,
      closed_at: r.closed_at,
      hub_ack_at: r.hub_ack_at,
      hub_status: r.hub_status,
      purged_at: r.purged_at,
    })),
    missing: missingIds.map((t) => ({ tenant_id: t, client: refs.get(t)! })),
  };
}

/** Khoảng seq của một ngày (chốt rồi ⇒ theo dòng chốt; chưa chốt ⇒ theo occurred_at) - cho verify?day= */
export async function seqRangeOfDays(tenantId: number, fromDay: string, toDay: string, dayStart: (d: string) => string, nextDay: (d: string) => string): Promise<{ from: number | null; to: number | null }> {
  const db = getDb();
  const c = await db.get<{ lo: number | null; hi: number | null; n: number }>("SELECT MIN(first_seq) AS lo, MAX(last_seq) AS hi, COUNT(*) AS n FROM token_ledger_closes WHERE tenant_id = ? AND day >= ? AND day <= ?", [tenantId, fromDay, toDay]);
  if (c && Number(c.n) > 0 && c.lo !== null && c.hi !== null && Number(c.hi) >= Number(c.lo)) return { from: Number(c.lo), to: Number(c.hi) };
  const r = await db.get<{ lo: number | null; hi: number | null }>("SELECT MIN(seq) AS lo, MAX(seq) AS hi FROM token_ledger WHERE tenant_id = ? AND occurred_at >= ? AND occurred_at < ?", [tenantId, dayStart(fromDay), dayStart(nextDay(toDay))]);
  return { from: r?.lo === null || r?.lo === undefined ? null : Number(r.lo), to: r?.hi === null || r?.hi === undefined ? null : Number(r.hi) };
}

export type PanoramaAccount = LedgerTotals & {
  account_id: string;
  label: string;
  platform_group: PlatformGroup;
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

/** Trễ gửi site quá chừng này ⇒ ô cam (64 §6) */
export const CLIENT_LATE_MS = 60 * 60_000;

/** C8 Toàn cảnh domain › account (mockup ⑨): MỘT câu GROUP BY tenant, account trên sổ + đầu sổ account + mốc đang áp */
export async function ledgerPanorama(from: string, to: string, now: Date = new Date()): Promise<PanoramaDomain[]> {
  const db = getDb();
  const grouped = await db.all<SumRow & { tenant_id: number; account_id: string; platform: string }>(
    `SELECT tenant_id, account_id, MIN(platform) AS platform, ${SUM_SELECT} FROM token_ledger WHERE occurred_at >= ? AND occurred_at < ? GROUP BY tenant_id, account_id`,
    [from, to],
  );
  const heads = await db.all<{ tenant_id: number; account_id: string; last_account_seq: number; client_acked_seq: number; client_state: string }>(
    "SELECT tenant_id, account_id, last_account_seq, client_acked_seq, client_state FROM token_ledger_account_heads",
  );
  const headOf = new Map(heads.map((h) => [`${h.tenant_id}|${h.account_id}`, h]));
  const accRows = await db.all<{ id: string; label: string }>("SELECT id, label FROM accounts");
  const labelOf = new Map(accRows.map((a) => [a.id, a.label]));
  const closesBad = await db.all<{ tenant_id: number }>("SELECT DISTINCT tenant_id FROM token_ledger_closes WHERE hub_status IN ('gap', 'mismatch')");
  const badTenants = new Set(closesBad.map((r) => Number(r.tenant_id)));
  const policies = await loadPolicies();
  const tenantIds = [...new Set(grouped.map((g) => Number(g.tenant_id)))];
  const refs = await clientRefs(tenantIds);
  const domains = new Map<number, { rows: (SumRow & { account_id: string; platform: string })[] }>();
  for (const g of grouped) {
    const d = domains.get(Number(g.tenant_id)) ?? { rows: [] };
    d.rows.push(g);
    domains.set(Number(g.tenant_id), d);
  }
  const out: PanoramaDomain[] = [];
  for (const [tenantId, d] of domains) {
    const accounts: PanoramaAccount[] = [];
    for (const g of d.rows) {
      const h = headOf.get(`${tenantId}|${g.account_id}`);
      const last = Number(h?.last_account_seq ?? 0);
      const acked = Number(h?.client_acked_seq ?? 0);
      let oldest: string | null = null;
      if (tenantId > 0 && last > acked) {
        oldest = (await db.get<{ at: string }>("SELECT occurred_at AS at FROM token_ledger WHERE tenant_id = ? AND account_id = ? AND account_seq = ?", [tenantId, g.account_id, acked + 1]))?.at ?? null;
      }
      const late = oldest !== null && now.getTime() - Date.parse(oldest) > CLIENT_LATE_MS;
      const t = totalsOf(g);
      const group = ledgerPlatformGroup(g.platform);
      const flags: string[] = [];
      if (t.cost_usd > 0 && t.revenue_usd <= t.cost_usd) flags.push("zero_margin");
      if (late) flags.push("client_late");
      accounts.push({
        account_id: g.account_id,
        label: labelOf.get(g.account_id) ?? (group === "web" ? "Web" : "Số Zalo"),
        platform_group: group,
        platform_label: PLATFORM_GROUP_LABEL[group],
        ...t,
        client_ledger: { last_account_seq: last, acked_seq: acked, behind: tenantId > 0 ? Math.max(0, last - acked) : 0, state: tenantId > 0 ? (h?.client_state ?? "pending") : "local", oldest_unacked_at: oldest, late },
        flags,
      });
    }
    accounts.sort((a, b) => b.real_tokens - a.real_tokens);
    const sum = totalsOf(undefined);
    for (const a of accounts) {
      sum.rows += a.rows;
      sum.real_tokens += a.real_tokens;
      sum.billed_tokens += a.billed_tokens;
      sum.cost_usd = round8(sum.cost_usd + a.cost_usd);
      sum.revenue_usd = round8(sum.revenue_usd + a.revenue_usd);
      sum.cost_vnd += a.cost_vnd;
      sum.revenue_vnd += a.revenue_vnd;
      sum.turns += a.turns;
      sum.sessions += a.sessions;
      sum.llm_calls += a.llm_calls;
      sum.tool_calls.builtin += a.tool_calls.builtin;
      sum.tool_calls.mcp += a.tool_calls.mcp;
    }
    sum.gross_profit_usd = round8(sum.revenue_usd - sum.cost_usd);
    sum.gross_margin_pct = sum.revenue_usd > 0 ? Math.round((sum.gross_profit_usd / sum.revenue_usd) * 10000) / 100 : null;
    const p = resolvePolicyFrom(policies, tenantId, now.toISOString());
    const flags: string[] = [];
    if (sum.cost_usd > 0 && sum.revenue_usd <= sum.cost_usd) flags.push("zero_margin");
    if (accounts.some((a) => a.client_ledger.late)) flags.push("client_late");
    if (badTenants.has(tenantId)) flags.push("hub_mismatch");
    out.push({
      tenant_id: tenantId,
      client: refs.get(tenantId)!,
      ...sum,
      policy: { source: p.source, markup_pct: p.markupBp / 100, policy_id: p.policyId, since: (p.via ?? p.policy)?.effectiveFrom ?? null, follow_global: Boolean(p.via) },
      accounts,
      flags,
    });
  }
  return out.sort((a, b) => b.real_tokens - a.real_tokens);
}
