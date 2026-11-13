/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// @axis twin-agent-axis@1 seam SEAM-5
// [2026-10-08 11:33 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C1…C7 — `/api/client-mcp`: mỗi client (domain + khoá) đã đưa gì cho cell - tools MCP
// của website, gói dữ liệu, kịch bản Automation - đồng bộ chưa, lỗi gì (doc 50 §1b/§3, mockup khung A/B). Chỉ xem + tải lại; sửa ở site.
// Nguồn: bảng projection_packs + mcp-health + cache site-tools + client-sync-log + scenario_match_log. Xem thì KHÔNG gọi site.
import { Hono, type Context } from "hono";
import { z } from "zod";
// [2026-10-12 01:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P26/P27
import { CALL_LOG_PER_ACCOUNT, recentMcpCalls } from "../../brain-core/mcp/mcp-call-log.js";
import { getTuningForAccount } from "../../config/runtime-tuning-settings.js";
import { DEEP_JOB_OVERDUE_S, deepJobView, listDeepJobs, summarizeDeepJobs } from "../../agent/deep-job-store.js";
import { bizcityCallView, bizcityTurnChains, type StepRow, type TurnRow } from "./client-mcp-trace.js";
import { getAccount, listAccounts, type AccountConfig } from "../../config/account-store.js";
import { getDb } from "../../db/index.js";
import { getAgent } from "../../config/agent-store.js";
import { bizcityGuruConsultOf, guruRefOf, peekGuruProfile } from "../../wp-surface/guru-context-client.js";
import { bizcityBrainPolicyOf } from "../../agent/policy/brain-policy.js"; // [2026-10-12 12:09 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B2
import { getSnapshot } from "../../brain-core/entitlement/store.js";
import { hubMcpConfigured } from "../../brain-core/mcp/hub-mcp-client.js";
import { mcpHealthBlock, mcpHealthOf } from "../../brain-core/mcp/mcp-health.js";
import {
  callSiteTool,
  CELL_SYSTEM_MCP_TOOLS,
  CUSTOMER_TOOLS_ALLOWED,
  GURU_PUBLIC_PRINCIPAL,
  invalidateSiteTools,
  listSiteTools,
  peekSiteTools,
  SITE_TOOLS_TTL_MS,
  siteListState,
  type SiteToolScope,
} from "../../brain-core/mcp/site-tools.js";
import { bizcityClientSyncLast, bizcityClientSyncLog, bizcityClientSyncPending, type BizcityClientSyncKind } from "../../brain-core/packs/client-sync-log.js";
import type { AutomationScenarioItem } from "../../brain-core/packs/pack-items.js";
import { DEFAULT_PACK_MAX_BYTES, syncAccountPacks } from "../../brain-core/packs/sync.js";
import { isBaseAudiencePackKind, isPackKind, isPersonalPackKind, listPacks, OWNER_PACK_KINDS, PACK_KIND_MODE, SITE_PACK_HASH, tenantPackBytes } from "../../brain-core/packs/store.js";
import { bizcityListScenarioMatches } from "../../brain-core/trace/scenario-match-log.js";
import { bizcityDryRunAllowed, bizcityScenarioDryRun } from "../../wp-surface/routes/scenario-dry-run.js";
import { clientRefs, platformGroup, platformOfAccount, type ClientRef } from "../client-ref.js";
import { anCuaAccount, AN_NOI_DUNG } from "../tenant-redact.js";
import {
  bizcityAttentionOf,
  bizcityCountMcpCalls,
  bizcityMergeClientLog,
  bizcityPackStatusOf,
  bizcityRedactPackItem,
  bizcityToolRows,
  CLIENT_MCP_LOG_KINDS,
  type BizcityAttention,
  type BizcityClientLogKind,
  type BizcityClientMcpPrincipal,
  bizcityResultItemsCount,
} from "../client-mcp-view.js";

const DAY_MS = 86_400_000;
/** [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-CU1 — trần gói catalog_map (doc 25 §1.6) */
export const CATALOG_MAP_MAX_BYTES = 32 * 1024;

/** [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-CU1/G7 — consult của profile Guru đang cache cho số (không gọi Hub) */
export async function bizcityConsultThresholdOf(tenantId: number, acc: AccountConfig | null): Promise<{ enabled: boolean; min_score: number; source: "guru" | "default" }> {
  const agent = acc ? await getAgent(acc.agentId).catch(() => null) : null;
  const ref = agent ? guruRefOf(agent) : null;
  const prof = ref && acc ? peekGuruProfile(tenantId, acc.id, ref) : null;
  // [2026-10-12 12:09 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B2 — policy.match.threshold (khi có) thay consult.min_score: cùng một nguồn với lượt thật
  const policy = prof ? bizcityBrainPolicyOf(prof.policy) : null;
  const c = bizcityGuruConsultOf(prof?.consult, policy);
  return { enabled: c.enabled, min_score: c.minScore, source: prof?.consult || policy?.matchThreshold != null ? "guru" : "default" };
}
const FIVE_MIN_MS = 5 * 60_000;
const SAMPLE_ITEMS = 20;

type NumberRow = { account_id: string; platform: "zalo" | "wp"; group: string; label: string };

function numberOf(a: Pick<AccountConfig, "id" | "label">): NumberRow {
  const platform = platformOfAccount(a.id);
  return { account_id: a.id, platform, group: platformGroup(platform), label: a.label || (platform === "wp" ? "Web của site" : "Số Zalo") };
}

function parseItems<T>(raw: string | null | undefined): T[] {
  try {
    const v = JSON.parse(raw ?? "[]") as unknown;
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}

const iso = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString() : null);

/** tools/list thất bại của một số trong 5 phút qua (từ nhật ký đồng bộ - mcp-health chỉ đếm toàn cell) */
function toolsListFailures5m(tenantId: number, accountId: string, now = Date.now()): number {
  const cut = new Date(now - FIVE_MIN_MS).toISOString();
  return bizcityClientSyncLog(tenantId, accountId, { kind: "tools_list", limit: 200 }).filter((e) => !e.ok && e.at >= cut).length;
}

/** Gói automation của một số (bản đã giữ, một dòng SITE_PACK_HASH) */
async function automationPackOf(tenantId: number, accountId: string): Promise<{ version: string; as_of: string; fetched_at: string; stale: boolean; items: AutomationScenarioItem[] } | null> {
  const row = await getDb().get<{ version: string; as_of: string; synced_at: string; stale: number; items: string }>(
    "SELECT version, as_of, synced_at, stale, items FROM projection_packs WHERE tenant_id = ? AND account_id = ? AND kind = 'automation' AND user_hash = ?",
    [tenantId, accountId, SITE_PACK_HASH],
  );
  return row ? { version: String(row.version ?? ""), as_of: String(row.as_of ?? ""), fetched_at: String(row.synced_at ?? ""), stale: Number(row.stale) === 1, items: parseItems<AutomationScenarioItem>(row.items) } : null;
}

/** Principal hash dùng để đọc cache / gọi tools/list cho một vai xem (không bao giờ trả ra ngoài) */
function principalHashOf(acc: Pick<AccountConfig, "ownerAgent">, principal: BizcityClientMcpPrincipal): string | null {
  if (principal === "guest") return GURU_PUBLIC_PRINCIPAL;
  const oa = acc.ownerAgent;
  if (!oa?.enabled) return null;
  if (principal === "owner") return oa.principal?.userHash ?? null;
  return (oa.staff ?? []).find((s) => s.modes.length > 0)?.userHash ?? null;
}

/** Tenant hợp lệ + số thuộc tenant (mặc định: số đầu tiên). null ⇒ route trả 404 */
async function resolveClient(c: Context, needAccount = true): Promise<{ tenantId: number; client: ClientRef; accounts: AccountConfig[]; account: AccountConfig | null } | Response> {
  const tenantId = Number(c.req.param("tenantId"));
  if (!Number.isInteger(tenantId) || tenantId <= 0) return c.json({ error: "tenantId phải là số nguyên dương" }, 400);
  const accounts = (await listAccounts()).filter((a) => a.tenantId === tenantId);
  const known = await getDb().get<{ n: number }>("SELECT 1 AS n FROM tenants WHERE key_id = ?", [tenantId]);
  if (!known && accounts.length === 0) return c.json({ error: "Không có client này trên cell" }, 404);
  const client = (await clientRefs([tenantId])).get(tenantId)!;
  const wanted = (c.req.query("account_id") ?? "").trim();
  const account = wanted ? (accounts.find((a) => a.id === wanted) ?? null) : (accounts[0] ?? null);
  if (wanted && !account) return c.json({ error: "Số này không thuộc client" }, 404);
  if (needAccount && !account) return c.json({ error: "Client chưa có số nào trên cell" }, 404);
  return { tenantId, client, accounts, account };
}

async function bodyAccount(c: Context, tenantId: number): Promise<AccountConfig | Response> {
  const body = (await c.req.json().catch(() => null)) as { account_id?: unknown } | null;
  const id = typeof body?.account_id === "string" || typeof body?.account_id === "number" ? String(body.account_id) : "";
  if (!id) return c.json({ error: "Thiếu account_id" }, 400);
  const acc = await getAccount(id);
  if (!acc || acc.tenantId !== tenantId) return c.json({ error: "Số này không thuộc client" }, 404);
  return acc;
}

/**
 * S94-C6 - [2026-10-08 01:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94 — CÙNG một hàm với `POST /wp/scenario/dry-run` (không chép luật hai nơi).
 */
export const bizcityClientMcpDryRun = bizcityScenarioDryRun;

const dryRunSchema = z.object({
  account_id: z.union([z.string().min(1).max(64), z.number().int().min(1).transform(String)]),
  text: z.string().min(1).max(500),
  role: z.enum(["owner", "staff", "guest", "customer"]).default("owner"),
});

const callTestSchema = z.object({
  account_id: z.union([z.string().min(1).max(64), z.number().int().min(1).transform(String)]),
  name: z.string().min(1).max(120),
  args: z.record(z.string(), z.unknown()).default({}),
  principal: z.enum(["owner", "staff", "guest"]).default("owner"),
});

export const clientMcpRoutes = new Hono()

  // [2026-10-08 11:33 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C1 — khung A: ô tổng ×5 + một dòng mỗi client
  .get("/", async (c) => {
    const db = getDb();
    const tenants = await db.all<{ key_id: number; status: string }>("SELECT key_id, status FROM tenants");
    const accounts = (await listAccounts()).filter((a) => a.tenantId > 0);
    const ids = new Set<number>();
    for (const t of tenants) if (t.status !== "deleted" && Number(t.key_id) > 0) ids.add(Number(t.key_id));
    for (const a of accounts) ids.add(a.tenantId);
    const refs = await clientRefs(ids);
    const packRows = await db.all<{ tenant_id: number; account_id: string; kind: string; bytes: number }>("SELECT tenant_id, account_id, kind, bytes FROM projection_packs");
    const autoRows = await db.all<{ tenant_id: number; account_id: string; items: string }>("SELECT tenant_id, account_id, items FROM projection_packs WHERE kind = 'automation' AND user_hash = ?", [SITE_PACK_HASH]);
    const health = mcpHealthBlock();

    const clients = [];
    const totals = { clients: 0, numbers: 0, mcp_5m: health.calls_5m, failures_5m: health.failures_5m, timeouts_5m: health.timeouts_5m, packs: 0, pack_bytes: 0, pack_cap: 0, scenarios: 0, not_configured: 0, attention: 0 };
    for (const tenantId of [...ids].sort((a, b) => a - b)) {
      const mine = accounts.filter((a) => a.tenantId === tenantId);
      const packs = packRows.filter((p) => Number(p.tenant_id) === tenantId);
      const snap = await getSnapshot(tenantId).catch(() => null);
      const cap = snap?.knowledge_max_bytes ?? DEFAULT_PACK_MAX_BYTES;
      let toolsMax: number | null = null;
      let lastListAt = 0;
      let lastError: string | null = null;
      let reachable: boolean | null = null;
      let failures = 0;
      let scenarios = 0;
      let notConfigured = 0;
      let pending = false;
      let lastSync = "";
      const attention = new Set<BizcityAttention>();
      let packOk: boolean | null = null;
      let capped = false;
      for (const a of mine) {
        const st = siteListState(tenantId, a.id);
        if (st) {
          if (st.tools !== null) toolsMax = Math.max(toolsMax ?? 0, st.tools);
          if (st.lastListAt > lastListAt) {
            lastListAt = st.lastListAt;
            reachable = st.reachable;
            lastError = st.lastErrorCode;
          }
        }
        failures += Math.max(toolsListFailures5m(tenantId, a.id), mcpHealthOf(tenantId, a.id).failures_5m); // [2026-10-08 07:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-11 — mọi hop MCP của số, không chỉ tools/list
        const items = parseItems<AutomationScenarioItem>(autoRows.find((r) => Number(r.tenant_id) === tenantId && r.account_id === a.id)?.items);
        const nc = items.filter((i) => i.status === "not_configured").length;
        scenarios += items.length;
        notConfigured += nc;
        const p = bizcityClientSyncPending(tenantId, a.id);
        pending ||= p;
        const last = bizcityClientSyncLast(tenantId, a.id);
        for (const e of Object.values(last)) if (e && e.at > lastSync) lastSync = e.at;
        if (last.pack_sync) {
          packOk = (packOk ?? true) && last.pack_sync.ok;
          capped ||= (last.pack_sync.detail as { capped?: boolean }).capped === true;
        }
        for (const x of bizcityAttentionOf({ pending: p, mcpReachable: st ? st.reachable : null, lastPackSync: last.pack_sync, notConfigured: nc })) attention.add(x);
      }
      const bytes = packs.reduce((s, p) => s + Number(p.bytes ?? 0), 0);
      clients.push({
        tenant_id: tenantId,
        client: { domain: refs.get(tenantId)?.domain ?? "", key: refs.get(tenantId)?.key ?? `k-${tenantId}`, key_id: tenantId, plan: snap?.plan || snap?.tier || "" },
        numbers: mine.map(numberOf),
        mcp: { ok: reachable, tools: toolsMax, last_list_at: iso(lastListAt), last_error_code: lastError, failures_5m: failures },
        packs: { ok: packOk, total: packs.length, bytes, cap, capped },
        scenarios: { count: scenarios, not_configured: notConfigured, compare: pending ? "site_newer" : autoRows.some((r) => Number(r.tenant_id) === tenantId) ? "match" : "none" },
        last_sync_at: lastSync || null,
        attention: [...attention],
      });
      totals.clients++;
      totals.numbers += mine.length;
      totals.packs += packs.length;
      totals.pack_bytes += bytes;
      totals.pack_cap += cap;
      totals.scenarios += scenarios;
      totals.not_configured += notConfigured;
      if (attention.size > 0) totals.attention++;
    }
    return c.json({ totals, mcp: health, clients });
  })

  // [2026-10-08 11:33 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C2 — khung B: đầu trang + ô tổng của một số
  .get("/:tenantId", async (c) => {
    const r = await resolveClient(c);
    if (r instanceof Response) return r;
    const { tenantId, client, accounts, account } = r;
    const acc = account!;
    const health = mcpHealthBlock();
    const ownerHash = principalHashOf(acc, "owner");
    const peek = ownerHash ? peekSiteTools(tenantId, acc.id, ownerHash) : null;
    const st = siteListState(tenantId, acc.id);
    const packs = await listPacks(tenantId, acc.id);
    const snap = await getSnapshot(tenantId).catch(() => null);
    const auto = await automationPackOf(tenantId, acc.id);
    const since = new Date(Date.now() - DAY_MS).toISOString();
    const matches = (await bizcityListScenarioMatches(tenantId, acc.id, 100)).filter((m) => m.at >= since);
    const ownTools = peek?.tools.filter((t) => !t.bizcity.deprecatedAliasOf) ?? [];
    const last = bizcityClientSyncLast(tenantId, acc.id);
    return c.json({
      tenant_id: tenantId,
      client: { domain: client.domain, key: client.key, key_id: tenantId, plan: snap?.plan || snap?.tier || "" },
      numbers: accounts.map(numberOf),
      account: numberOf(acc),
      owner: { has_principal: !!ownerHash, staff: (acc.ownerAgent?.staff ?? []).filter((s) => s.modes.length > 0).length },
      totals: {
        mcp: { calls_5m: health.calls_5m, failures_5m: health.failures_5m, timeouts_5m: health.timeouts_5m, list_failures_5m: toolsListFailures5m(tenantId, acc.id), number: mcpHealthOf(tenantId, acc.id) }, // [2026-10-08 07:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-11 — number = chỉ số này
        tools: {
          owner: peek ? ownTools.length : null,
          system: ownTools.filter((t) => CELL_SYSTEM_MCP_TOOLS.has(t.name)).length,
          guest: ownTools.filter((t) => CUSTOMER_TOOLS_ALLOWED.has(t.name)).length,
          listed_at: iso(st?.lastListAt),
          reachable: st ? st.reachable : null,
          last_error_code: st?.lastErrorCode ?? null,
        },
        packs: { count: packs.length, bytes: packs.reduce((s, p) => s + p.bytes, 0), cap: snap?.knowledge_max_bytes ?? DEFAULT_PACK_MAX_BYTES },
        scenarios: { count: auto?.items.length ?? 0, not_configured: auto?.items.filter((i) => i.status === "not_configured").length ?? 0, version: auto?.version ?? "", site_newer: bizcityClientSyncPending(tenantId, acc.id) },
        matches_24h: { total: matches.length, ran: matches.filter((m) => m.outcome === "ran").length, ignored: matches.filter((m) => m.outcome === "model_ignored").length },
      },
      // [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-CU1/G7 — ngưỡng gợi ý của Guru đang cache cho số (selfcheck đọc `consult.min_score`); chưa có profile ⇒ 60
      consult: await bizcityConsultThresholdOf(tenantId, acc),
      last: { invalidate: last.invalidate?.at ?? null, pack_sync: last.pack_sync?.at ?? null, tools_list: last.tools_list?.at ?? null },
    });
  })

  // [2026-10-08 11:33 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C2 — "Tải lại tất cả từ site": kéo gói ngay + bỏ cache tools/list của số
  .post("/:tenantId/pull", async (c) => {
    const tenantId = Number(c.req.param("tenantId"));
    if (!Number.isInteger(tenantId) || tenantId <= 0) return c.json({ error: "tenantId phải là số nguyên dương" }, 400);
    const acc = await bodyAccount(c, tenantId);
    if (acc instanceof Response) return acc;
    const tools_invalidated = invalidateSiteTools(tenantId, acc.id);
    const report = await syncAccountPacks(tenantId, acc);
    return c.json({ ok: report.code === "ok" || report.code === "not_modified", report, tools_invalidated });
  })

  // [2026-10-08 11:33 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C3 — tab Tools MCP theo principal (chủ / nhân sự / khách vãng lai)
  .get("/:tenantId/tools", async (c) => {
    const r = await resolveClient(c);
    if (r instanceof Response) return r;
    const { tenantId, account } = r;
    const acc = account!;
    const p = c.req.query("principal") ?? "owner";
    const principal: BizcityClientMcpPrincipal = p === "staff" || p === "guest" ? p : "owner";
    const hash = principalHashOf(acc, principal);
    if (!hash) return c.json({ principal, available: false, reason: principal === "staff" ? "no_staff" : "no_principal", tools: [], listed_at: null, cached: true, ok: null });
    let peek = peekSiteTools(tenantId, acc.id, hash);
    let code: string | undefined;
    const expired = !peek || Date.now() - peek.at >= SITE_TOOLS_TTL_MS;
    if ((expired || c.req.query("refresh") === "1") && hubMcpConfigured()) {
      if (c.req.query("refresh") === "1") invalidateSiteTools(tenantId, acc.id);
      const scope: SiteToolScope = { keyId: tenantId, accountId: acc.id, principalHash: hash, turnId: `dash-tools-${Date.now()}` };
      const listed = await listSiteTools(scope);
      code = listed.code;
      peek = peekSiteTools(tenantId, acc.id, hash);
    }
    const metas = await getDb().all<{ meta: string | null }>(
      "SELECT meta FROM agent_turns WHERE account_id = ? AND created_at >= ? AND meta LIKE ? ORDER BY id DESC LIMIT 2000",
      [acc.id, new Date(Date.now() - DAY_MS).toISOString(), "%mcp_calls%"],
    );
    const tools = bizcityToolRows(peek?.tools ?? [], principal, { system: CELL_SYSTEM_MCP_TOOLS, customerAllowed: CUSTOMER_TOOLS_ALLOWED, calls24h: bizcityCountMcpCalls(metas.map((m) => m.meta)) });
    return c.json({ principal, available: true, ok: peek ? peek.ok : null, ...(code ? { code } : {}), listed_at: iso(peek?.at), cached: !!peek && Date.now() - peek.at < SITE_TOOLS_TTL_MS, ttl_ms: SITE_TOOLS_TTL_MS, tools });
  })

  // [2026-10-08 11:33 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C3 — "Gọi thử" CHỈ tool đọc (readOnlyHint), không tool hệ thống; tool ghi ⇒ 400, không một byte tới site
  .post("/:tenantId/tools/call-test", async (c) => {
    const tenantId = Number(c.req.param("tenantId"));
    if (!Number.isInteger(tenantId) || tenantId <= 0) return c.json({ error: "tenantId phải là số nguyên dương" }, 400);
    const parsed = callTestSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Cần account_id, name, args" }, 400);
    const acc = await getAccount(parsed.data.account_id);
    if (!acc || acc.tenantId !== tenantId) return c.json({ error: "Số này không thuộc client" }, 404);
    const hash = principalHashOf(acc, parsed.data.principal);
    if (!hash) return c.json({ error: "Số này chưa có chủ tài khoản / nhân sự để gọi thay", code: "no_principal" }, 409);
    const tool = peekSiteTools(tenantId, acc.id, hash)?.tools.find((t) => t.name === parsed.data.name);
    if (!tool) return c.json({ error: "Tool không có trong tools/list gần nhất - bấm Gọi lại tools/list trước", code: "unknown_tool" }, 404);
    if (!tool.readOnly) return c.json({ error: "Chỉ gọi thử tool đọc. Tool ghi không gọi thử ở đây.", code: "write_tool_refused" }, 400);
    if (CELL_SYSTEM_MCP_TOOLS.has(tool.name)) return c.json({ error: "Tool hệ thống - cell tự gọi, không gọi thử", code: "system_tool_refused" }, 400);
    if (parsed.data.principal === "guest" && !CUSTOMER_TOOLS_ALLOWED.has(tool.name)) return c.json({ error: "Khách vãng lai không dùng tool này", code: "not_for_guest" }, 400);
    const started = Date.now();
    const res = await callSiteTool({ keyId: tenantId, accountId: acc.id, principalHash: hash, turnId: `dash-test-${started}` }, tool.name, parsed.data.args, { readOnly: true });
    const ms = Date.now() - started;
    const hide = anCuaAccount(acc.id);
    if (!res.ok) return c.json({ ok: false, ms, code: res.code, message: res.message, ...(res.hint ? { hint: res.hint } : {}) });
    // [2026-10-11 11:07 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-S3 — `items_count` (a number, no content) survives tenant redaction so the
    // consult-turn selfcheck can tell "site found products but the turn did not ask" from "site found nothing"
    return c.json({ ok: true, ms, bytes: Buffer.byteLength(JSON.stringify(res.result), "utf8"), items_count: bizcityResultItemsCount(res.result), result: hide ? AN_NOI_DUNG : res.result, redacted: hide });
  })

  // [2026-10-12 01:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P26 — "Lần gọi gần nhất": 20 lần gọi MCP thật của số (RAM, tham số đã che, tóm tắt, mẫu nếu số giữ mẫu)
  .get("/:tenantId/calls", async (c) => {
    const r = await resolveClient(c);
    if (r instanceof Response) return r;
    const { tenantId, account } = r;
    const acc = account!;
    const tool = c.req.query("tool") || undefined;
    const hide = anCuaAccount(acc.id);
    const items = recentMcpCalls(tenantId, acc.id, tool).map((e) => bizcityCallView(e, hide));
    return c.json({ account_id: acc.id, tool: tool ?? null, samples_enabled: getTuningForAccount(acc.id, "MCP_CALL_SAMPLES"), max: CALL_LOG_PER_ACCOUNT, items });
  })

  // [2026-10-12 01:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P26 — "Lượt gần đây": chuỗi tool → tham số → kết quả tóm tắt của 20 lượt cuối (kể cả tool nội bộ của cell)
  .get("/:tenantId/turns", async (c) => {
    const r = await resolveClient(c);
    if (r instanceof Response) return r;
    const { account } = r;
    const acc = account!;
    const limit = Math.min(50, Math.max(1, Number(c.req.query("limit")) || 20));
    const db = getDb();
    const turns = await db.all<TurnRow>(`SELECT id, thread_id, created_at, meta FROM agent_turns WHERE account_id = ? ORDER BY id DESC LIMIT ${limit}`, [acc.id]);
    const ids = turns.map((t) => Number(t.id));
    const steps = ids.length
      ? await db.all<StepRow>(`SELECT turn_id, step_number, attempt, tool_calls, tool_results FROM agent_steps WHERE turn_id IN (${ids.map(() => "?").join(",")})`, ids)
      : [];
    return c.json({ account_id: acc.id, items: bizcityTurnChains(turns, steps, anCuaAccount(acc.id)) });
  })

  // [2026-10-12 01:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P27 — thẻ "MPR deep research": việc da_… của số (chờ / xong / lỗi / huỷ / mất), quá 15 phút ⇒ có thể đã mất
  .get("/:tenantId/deep-jobs", async (c) => {
    const r = await resolveClient(c);
    if (r instanceof Response) return r;
    const { tenantId, account } = r;
    const acc = account!;
    const hide = anCuaAccount(acc.id);
    const jobs = await listDeepJobs({ tenantId, accountId: acc.id, limit: 30 });
    const items = jobs.map((j) => {
      const v = deepJobView(j);
      const { userHash: _u, ...rest } = v;
      return { ...rest, question: hide ? AN_NOI_DUNG : rest.question };
    });
    return c.json({ account_id: acc.id, summary: summarizeDeepJobs(jobs), overdue_s: DEEP_JOB_OVERDUE_S, items });
  })

  // [2026-10-08 11:33 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C4 — tab Gói dữ liệu: 9 loại, bản, tính đến, kéo lúc, mục, trạng thái, thanh dung lượng
  .get("/:tenantId/packs", async (c) => {
    const r = await resolveClient(c);
    if (r instanceof Response) return r;
    const { tenantId, account } = r;
    const acc = account!;
    const rows = await listPacks(tenantId, acc.id);
    const last = bizcityClientSyncLast(tenantId, acc.id).pack_sync;
    const ownerHash = principalHashOf(acc, "owner");
    const snap = await getSnapshot(tenantId).catch(() => null);
    const items = rows.map((p) => ({
      kind: p.kind,
      mode: PACK_KIND_MODE[p.kind],
      scope: isBaseAudiencePackKind(p.kind) ? "base" : p.userHash === SITE_PACK_HASH ? "number" : isPersonalPackKind(p.kind) && p.userHash === ownerHash ? "owner" : "person",
      version: p.version,
      as_of: p.asOf,
      fetched_at: p.syncedAt,
      items: p.itemCount,
      bytes: p.bytes,
      status: bizcityPackStatusOf(p.kind, p.stale, last),
    }));
    const have = new Set(rows.map((p) => p.kind));
    // Loại chưa có hàng nào: sau một lần kéo ok ⇒ site không có nguồn cho loại đó
    const missing = OWNER_PACK_KINDS.filter((k) => !have.has(k)).map((kind) => ({ kind, mode: PACK_KIND_MODE[kind], status: last?.ok ? "site_has_no_source" : "never_pulled" }));
    // [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-CU1 — + `packs` (cùng mảng items): selfcheck phase-095-consult đọc `packs[]`; `cap` = trần riêng của loại (catalog_map 32 KB)
    const withCap = items.map((p) => (p.kind === "catalog_map" ? { ...p, cap: CATALOG_MAP_MAX_BYTES } : p));
    return c.json({ cap_bytes: snap?.knowledge_max_bytes ?? DEFAULT_PACK_MAX_BYTES, tenant_bytes: await tenantPackBytes(tenantId), last_sync_at: last?.at ?? null, items: withCap, packs: withCap, missing });
  })

  // [2026-10-08 11:33 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C4 — "Xem": 20 mục đầu, đã che theo tenant-redact (S81-X1a)
  .get("/:tenantId/packs/:kind/sample", async (c) => {
    const r = await resolveClient(c);
    if (r instanceof Response) return r;
    const { tenantId, account } = r;
    const kind = c.req.param("kind");
    if (!isPackKind(kind)) return c.json({ error: "Loại gói không hợp lệ" }, 400);
    const row = await getDb().get<{ items: string; version: string }>(
      "SELECT items, version FROM projection_packs WHERE tenant_id = ? AND account_id = ? AND kind = ? ORDER BY user_hash LIMIT 1",
      [tenantId, account!.id, kind],
    );
    if (!row) return c.json({ error: "Cell chưa giữ gói này", code: "pack_missing" }, 404);
    const all = parseItems<unknown>(row.items);
    const hide = anCuaAccount(account!.id);
    return c.json({ kind, version: row.version, total: all.length, redacted: hide && kind !== "automation", items: all.slice(0, SAMPLE_ITEMS).map((it) => bizcityRedactPackItem(kind, it, hide)) });
  })

  // [2026-10-08 11:33 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C5 — tab Kịch bản: gói automation đang giữ + site đã báo bản mới + khớp 24h
  .get("/:tenantId/scenarios", async (c) => {
    const r = await resolveClient(c);
    if (r instanceof Response) return r;
    const { tenantId, account } = r;
    const acc = account!;
    const pack = await automationPackOf(tenantId, acc.id);
    const since = new Date(Date.now() - DAY_MS).toISOString();
    const counts = new Map<string, number>();
    for (const m of await bizcityListScenarioMatches(tenantId, acc.id, 100)) {
      if (m.at < since) continue;
      const slug = m.chosen_slug || m.top[0]?.slug || "";
      if (slug) counts.set(slug, (counts.get(slug) ?? 0) + 1);
    }
    return c.json({
      pack: pack ? { version: pack.version, as_of: pack.as_of, fetched_at: pack.fetched_at, stale: pack.stale } : null,
      site_newer: bizcityClientSyncPending(tenantId, acc.id) || !!pack?.stale,
      items: (pack?.items ?? []).map((it) => ({
        slug: it.slug,
        name: it.name,
        one_line: it.one_line,
        status: it.status ?? "usable",
        missing: it.missing ?? [],
        roles: it.roles,
        audience: it.audience,
        keywords: it.keywords,
        inputs: it.inputs,
        effects: it.effects,
        item_rev: it.item_rev ?? "",
        target: it.target ?? null,
        matches_24h: counts.get(it.slug) ?? 0,
      })),
      ...(pack ? {} : { code: "pack_missing" }),
    });
  })

  // [2026-10-08 11:33 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C6 — tab Thử câu: cùng luật + cùng hình với /wp/scenario/dry-run; không gọi model, không ghi gì
  .post("/:tenantId/dry-run", async (c) => {
    const tenantId = Number(c.req.param("tenantId"));
    if (!Number.isInteger(tenantId) || tenantId <= 0) return c.json({ error: "tenantId phải là số nguyên dương" }, 400);
    const parsed = dryRunSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Cần account_id, text (≤ 500 ký tự), role" }, 400);
    const acc = await getAccount(parsed.data.account_id);
    if (!acc || acc.tenantId !== tenantId) return c.json({ error: "Số này không thuộc client" }, 404);
    if (!bizcityDryRunAllowed(tenantId)) return c.json({ error: "Thử quá nhanh - tối đa 30 lần mỗi phút", code: "rate_limited" }, 429);
    const role = parsed.data.role === "guest" ? "customer" : parsed.data.role;
    return c.json(await bizcityClientMcpDryRun(tenantId, acc.id, parsed.data.text, role));
  })

  // [2026-10-08 11:33 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C7 — tab Nhật ký đồng bộ: gộp site báo đổi · kéo gói · tools/list · khớp kịch bản; ?format=json để tải
  .get("/:tenantId/log", async (c) => {
    const r = await resolveClient(c);
    if (r instanceof Response) return r;
    const { tenantId, account, client } = r;
    const acc = account!;
    const k = c.req.query("kind") ?? "";
    const kind = (CLIENT_MCP_LOG_KINDS as readonly string[]).includes(k) ? (k as BizcityClientLogKind) : "";
    const limit = Math.min(500, Math.max(1, Number(c.req.query("limit")) || 100));
    const sync = kind === "scenario_match" ? [] : bizcityClientSyncLog(tenantId, acc.id, { kind: kind ? (kind as BizcityClientSyncKind) : undefined, limit: 200 });
    const matches = kind && kind !== "scenario_match" ? [] : await bizcityListScenarioMatches(tenantId, acc.id, 100);
    const items = bizcityMergeClientLog(sync, matches, { hide: anCuaAccount(acc.id), kind, limit });
    const body = { tenant_id: tenantId, client: client.label, account_id: acc.id, kind: kind || "all", kinds: CLIENT_MCP_LOG_KINDS, items };
    if (c.req.query("format") === "json") {
      c.header("content-disposition", `attachment; filename="client-mcp-log-k${tenantId}-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "")}.json"`);
    }
    return c.json(body);
  });
