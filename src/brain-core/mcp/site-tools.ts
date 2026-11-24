// @mcp bizcity-mcp-standard@1 cell-client
import { getTuningForAccount } from "../../config/runtime-tuning-settings.js";
import { isSettingsCacheLoaded } from "../../config/settings-cache.js";
import { logMcpCall, maskArgs, sampleOf, summarizeMcpResult } from "./mcp-call-log.js"; // [2026-10-12 12:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P26
import { brainLogger } from "../log.js";
import { BIZCITY_CHANNEL_RE, hubMcpConfigured, postHubMcp, type HubMcpDeps, type HubMcpResult } from "./hub-mcp-client.js";
import { bizcityValidGuestHash } from "./guest-hash.js";
import { bizcityNoteClientSync } from "../packs/client-sync-log.js";
import { bizcityLoadLastGoodTools, bizcitySaveLastGoodTools, resetSiteToolsDiskForTest } from "./site-tools-disk.js";

const log = brainLogger("mcp-site-tools");

/**
 * PHASE-0.88 L1-1 - the site's tool catalog as seen by ONE owner/staff principal (fixture
 * `mcp/bridge.tools_list.owner.json`): `tools/list` through the Hub pipe, cached 60 s per (key, account, principal),
 * dropped when the Hub announces a change for that number (`/wp/guru/invalidate`, `/wp/packs/invalidate`). A failed
 * listing is remembered for a short time so a dead site does not add a wait to every owner turn; the canonical tools
 * then answer from the packs (degraded) and no dynamic tool is offered.
 *
 * `callSiteTool` = `tools/call` with the R-TAA-5 v1.3 ceilings: 5 s for a read tool (annotations.readOnlyHint), 8 s for
 * a write tool. Stateless; the confirm token of a write lives only in the conversation (Q88-1), never here.
 */

export const SITE_TOOLS_TTL_MS = 60_000;
/** A failed tools/list is retried after this long (not on every turn) */
export const SITE_TOOLS_FAIL_TTL_MS = 15_000;
/** Ceiling of the listing itself - it runs before the model, so it is kept below the 5 s read ceiling */
// [2026-10-09 08:25 PM Johnny Chu - Chu Hoàng Anh] 3 s → 5 s: tools/list của tranghana.vn thường mất ~2 s (54 KB); lúc site chậm 3 s bị 504 site_timeout và
// lượt đăng web 20:04 không có công cụ kịch bản (bot nói "chưa có công cụ đăng lên website").
export const SITE_TOOLS_LIST_TIMEOUT_MS = 5_000;
export const READ_TIMEOUT_MS = 5_000;
/**
 * Site tools the cell calls itself (system sync) and NEVER offers to the model nor lists as "Agent dùng được":
 * `booking.sync_job` = mirror of the cell's own schedule_task jobs into the site calendar (D-SCH-CELL-1, 2026-10-03).
 */
// PHASE-0.91 M-8a: knowledge.stats feeds the 5/95 allocation estimate (brain-core/memory/allocation.ts)
// [2026-10-05 04:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-1.6 — automation.run = the raw workflow runner the site keeps for system use; the model only ever sees
// automation.run_scenario / automation.list_scenarios (mode `automation`), never this one (D91-27, contract automation-scenario@1 §4)
// [2026-10-07 10:05 Johnny Chu - Chu Hoàng Anh] TWINBRAIN-SPLIT-CORE-ADDON Q-4 — analysis.request = the site door of deep-analysis-job@1; the model
// only ever sees the native request_deep_analysis tool, which calls it (agent/tools/owner-tools/request-deep-analysis-tool.ts)
// [2026-10-08 01:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-MEM-H1 — memory.save / memory.recall / memory.forget: ghi nhớ lâu dài về MỘT người ở client (Q-MEM-1); model vẫn dùng save_memory builtin
// [2026-10-09 04:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G8b — registry.proposal.submit: cell gửi bản nháp đề xuất (R-BCB-10, chủ duyệt ở site); model không bao giờ thấy
// [2026-10-16 10:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B5 — cf7.form.create + wp.landing.draft = hai cửa của site cho tool dựng sẵn create_landing_page; model không bao giờ thấy
// [2026-10-17 04:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-L7 — wp.page.update_live / wp.page.restore (R2, xem trước → xác nhận): model không bao giờ thấy; cửa duy nhất là tool dựng sẵn update_live_page / restore_landing_page (hai bước)
// [2026-10-24 06:13 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-V3/E2 — + journal.meta.set · journal.evidence.record · vault.materialize: the cell writes them after its own work; the model never sees them (vault.get / vault.revision stay readable)
export const CELL_SYSTEM_MCP_TOOLS: ReadonlySet<string> = new Set(["booking.sync_job", "knowledge.stats", "automation.run", "analysis.request", "memory.save", "memory.recall", "memory.forget", "registry.proposal.submit", "cf7.form.create", "wp.landing.draft", "wp.page.publish", "wp.page.update_live", "wp.page.restore", "wp.theme.update", "cf7.form.set_recipient", "wp.user.create", "wp.user.set_role", "wp.media.upload", "wp.menu.update", "document.file.link", "document.text.read", "document.learn.set", "journal.record", "journal.mirror", "journal.void", "group.list", "group.messages", "group.settings.set", "group.files", "group.files.save", "group.briefs", "group.brief.record", "group.product.record", "group.track", "group.presence.record", "journal.meta.set", "journal.evidence.record", "vault.materialize", "broadcast.pack"]); // [2026-10-28 06:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B4: gói thông báo nhóm lúc lịch tới giờ (doc 21 §3), model không thấy // [2026-10-19 09:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W1: chỉ tool cell group_secretary gọi (bậc quyền theo requester_uid) // [2026-10-18 12:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A1-4/A1-6: read_document / learn_document gọi thẳng (model không thấy tên site); // [2026-10-17 08:13 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K1b: the cash book journal-first door, the model never sees it; // [2026-10-17 06:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-L5: link ký chỉ cho send_document, model không bao giờ thấy // [2026-11-16 09:04 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 V4: group.presence.record — cell báo chủ có trong nhóm (owner-presence.ts)
export const WRITE_TIMEOUT_MS = 8_000;

export type SiteToolMeta = {
  mode: string;
  scopes: string[];
  confirm: "never" | "always";
  llmAlias: string;
  fallbackPack: string | null;
  /** set on the old name of a renamed tool (L1-4) - the cell never offers those */
  deprecatedAliasOf: string | null;
  /** R-MCP-OAUTH-ID 0b.5 role group of the tool (additive `_meta.bizcity.group`); absent on older sites/fixtures */
  group?: "knowledge" | "action";
  /** PHASE-0.90 S90-T2 (additive `_meta.bizcity.{tier,platform,scope,roles}`): absent ⇒ visible as before - see `visibleSiteTools` */
  tier?: "cell" | "channel";
  platform?: string[];
  scope?: "thread" | "channel" | "tenant";
  roles?: string[];
  /** [2026-10-11 05:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B24 — plugin sở hữu tool (additive `_meta.bizcity.owner`, doc 70 §0); vắng ⇒ không biết */
  owner?: string;
  /** [2026-10-12 12:13 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B3 — `_meta.bizcity.need` (bizcity-mcp-library@1.1, S100-L1): trọng số trường cộng 100, ≤ 12; sai ⇒ vắng */
  need?: Record<string, number>;
};

/** [2026-10-12 12:13 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B3 — `need` của descriptor: ≤ 12 trường số ≥ 0 tên [a-z0-9_], tổng 100; sai bất kỳ ⇒ undefined */
export function parseSiteToolNeed(v: unknown): Record<string, number> | undefined {
  const o = obj(v);
  if (!o) return undefined;
  const out: Record<string, number> = {};
  let sum = 0;
  for (const [k, x] of Object.entries(o)) {
    if (!/^[a-z0-9_]{1,40}$/i.test(k) || typeof x !== "number" || !Number.isFinite(x) || x < 0) return undefined;
    out[k] = x;
    sum += x;
  }
  const n = Object.keys(out).length;
  return n > 0 && n <= 12 && Math.abs(sum - 100) <= 1e-6 ? out : undefined;
}

export type SiteToolDescriptor = {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
  destructive: boolean;
  bizcity: SiteToolMeta;
};

// [2026-10-06 09:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-2 — `guestHash`: user_hash của khách, chỉ có trên scope guru:public (header x-bizcity-guest-hash)
export type SiteToolScope = { keyId: number; accountId: string; principalHash: string; turnId: string; guestHash?: string; /** [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-1 */ channel?: string; /** [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-3b */ customer?: string };

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}
const str = (v: unknown): string => (typeof v === "string" ? v : "");
/** a string or an array of strings → non-empty string[]; anything else ⇒ undefined (key treated as absent) */
function strList(v: unknown): string[] | undefined {
  const a = typeof v === "string" ? [v] : Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  return a.length ? a : undefined;
}

/** One descriptor of `tools/list` → what the cell needs; null when it lacks the 0.88 `_meta.bizcity` block (not offered) */
export function parseSiteToolDescriptor(raw: unknown): SiteToolDescriptor | null {
  const t = obj(raw);
  if (!t) return null;
  const name = str(t.name);
  const b = obj(obj(t._meta)?.bizcity);
  if (!name || !b || !str(b.mode)) return null;
  const ann = obj(t.annotations) ?? {};
  const schema = obj(t.inputSchema) ?? { type: "object", properties: {} };
  return {
    name,
    title: str(t.title) || name,
    description: str(t.description) || str(t.title) || name,
    inputSchema: schema,
    readOnly: ann.readOnlyHint === true,
    destructive: ann.destructiveHint === true,
    bizcity: {
      mode: str(b.mode),
      scopes: Array.isArray(b.scopes) ? b.scopes.filter((s): s is string => typeof s === "string") : [],
      confirm: b.confirm === "always" ? "always" : "never",
      llmAlias: str(b.llm_alias),
      fallbackPack: str(b.fallback_pack) || null,
      deprecatedAliasOf: str(b.deprecated_alias_of) || null,
      ...(b.group === "knowledge" || b.group === "action" ? { group: b.group } : {}),
      ...(typeof b.owner === "string" && /^[a-z0-9_.-]{1,64}$/i.test(b.owner) ? { owner: b.owner } : {}),
      ...(parseSiteToolNeed(b.need) ? { need: parseSiteToolNeed(b.need)! } : {}), // [2026-10-12 12:13 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B3
      ...(b.tier === "cell" || b.tier === "channel" ? { tier: b.tier } : {}),
      ...(strList(b.platform) ? { platform: strList(b.platform)! } : {}),
      ...(b.scope === "thread" || b.scope === "channel" || b.scope === "tenant" ? { scope: b.scope } : {}),
      ...(strList(b.roles) ? { roles: strList(b.roles)! } : {}),
    },
  };
}

export function parseToolsList(result: Record<string, unknown>): SiteToolDescriptor[] {
  const tools = Array.isArray(result.tools) ? result.tools : [];
  const out: SiteToolDescriptor[] = [];
  for (const raw of tools) {
    const d = parseSiteToolDescriptor(raw);
    if (d && !out.some((x) => x.name === d.name)) out.push(d);
  }
  return out;
}

/**
 * [2026-10-24 12:32 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B1 — the site's "brain door" flag on the tools/list RESULT (doc 20 §6):
 * `result._meta.bizcity.brain = { journal: "ready"|"missing", reason?, since?, as_of? }`. The site puts it on the result, not on a tool; an older site has none
 * (⇒ null, and door.ts infers the door from the names as the 2026-10-23 hotfix did). Additive: nothing else in the listing changes.
 */
export type SiteBrainMeta = { journal: "ready" | "missing"; reason?: string; since?: string; as_of?: string };
export function parseSiteBrainMeta(result: Record<string, unknown>): SiteBrainMeta | null {
  const b = obj(obj(obj(result._meta)?.bizcity)?.brain);
  if (!b || (b.journal !== "ready" && b.journal !== "missing")) return null;
  return {
    journal: b.journal,
    ...(typeof b.reason === "string" && /^[a-z0-9_]{1,40}$/.test(b.reason) ? { reason: b.reason } : {}),
    ...(typeof b.since === "string" && b.since.length <= 20 ? { since: b.since } : {}),
    ...(typeof b.as_of === "string" && b.as_of.length <= 40 ? { as_of: b.as_of } : {}),
  };
}

type CacheEntry = { at: number; ttl: number; tools: SiteToolDescriptor[]; ok: boolean; code?: string; hint?: string; /** [2026-10-24 12:32 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B1 — door flag of this listing (null = site did not say) */ brain?: SiteBrainMeta | null };
const cache = new Map<string, CacheEntry>();
/** Last SUCCESSFUL listing per principal - kept past expiry/invalidation to ride out a slow site (see listSiteTools) */
const lastGood = new Map<string, SiteToolDescriptor[]>();
const keyOf = (keyId: number, accountId: string, principalHash: string) => `${keyId}|${accountId}|${principalHash}`;

/** Drop cached listings of one number (or every number of the key when `accountId` is absent). Returns how many. */
export function invalidateSiteTools(keyId: number, accountId?: string): number {
  const prefix = accountId === undefined ? `${keyId}|` : `${keyId}|${accountId}|`;
  let n = 0;
  for (const k of [...cache.keys()]) {
    if (k.startsWith(prefix)) {
      cache.delete(k);
      n++;
    }
  }
  return n;
}

/**
 * L3-3 (capability manifest): the LAST listing of one principal as the cache holds it - expired or not, never a site
 * call. null ⇒ never listed (or dropped by an invalidation); a failed last listing ⇒ { ok:false, tools: [] }.
 */
export function peekSiteTools(keyId: number, accountId: string, principalHash: string): { ok: boolean; at: number; tools: SiteToolDescriptor[] } | null {
  const e = cache.get(keyOf(keyId, accountId, principalHash));
  return e ? { ok: e.ok, at: e.at, tools: e.tools } : null;
}

// [2026-10-24 12:32 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B1 — the newest door flag the site sent for this number (any principal, any channel); null = never listed or the site never said
export function peekSiteBrainMeta(keyId: number, accountId: string): { brain: SiteBrainMeta; at: number } | null {
  const prefix = `${keyId}|${accountId}|`;
  let best: { brain: SiteBrainMeta; at: number } | null = null;
  for (const [k, e] of cache) {
    if (!k.startsWith(prefix) || !e.ok || !e.brain) continue;
    if (!best || e.at > best.at) best = { brain: e.brain, at: e.at };
  }
  return best;
}

/** L3-3: how the site of one number answered tools/list lately (any principal); null ⇒ never listed */
export function siteListState(keyId: number, accountId: string): { reachable: boolean; lastListAt: number; lastErrorCode: string | null; tools: number | null } | null {
  const prefix = `${keyId}|${accountId}|`;
  let latest: CacheEntry | null = null;
  let latestOk: CacheEntry | null = null;
  let latestFail: CacheEntry | null = null;
  for (const [k, e] of cache) {
    if (!k.startsWith(prefix)) continue;
    if (!latest || e.at > latest.at) latest = e;
    if (e.ok && (!latestOk || e.at > latestOk.at)) latestOk = e;
    if (!e.ok && (!latestFail || e.at > latestFail.at)) latestFail = e;
  }
  if (!latest) return null;
  return { reachable: latest.ok, lastListAt: latest.at, lastErrorCode: latest.ok ? null : (latestFail?.code ?? "unknown"), tools: latestOk ? latestOk.tools.length : null };
}

/** Giả lập cell khởi động lại: mất bộ nhớ, GIỮ bản trên đĩa */
export function forgetSiteToolsMemoryForTest(): void {
  cache.clear();
  lastGood.clear();
}

export function resetSiteToolsCacheForTest(): void {
  cache.clear();
  lastGood.clear();
  resetSiteToolsDiskForTest();
}

let rpcId = 0;
const nextId = () => (rpcId = (rpcId + 1) % 1_000_000_000) || 1;

/** `code`/`hint` only on a failed listing (Hub/site refusal code, R-ERROR-UX hint) - lets the turn tell a policy refusal from an unreachable site */
export type ListSiteToolsResult = { ok: boolean; tools: SiteToolDescriptor[]; cached: boolean; code?: string; hint?: string };

export async function listSiteTools(scope: SiteToolScope, deps: HubMcpDeps = {}, now = Date.now()): Promise<ListSiteToolsResult> {
  // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-1 — one listing per chat page: two pages of a tenant can have different Gurus, hence different tools
  const k = keyOf(scope.keyId, scope.accountId, scope.principalHash) + (scope.channel ? `|${scope.channel}` : "");
  const hit = cache.get(k);
  if (hit && now - hit.at < hit.ttl) return { ok: hit.ok, tools: hit.tools, cached: true, ...(hit.ok ? {} : { code: hit.code, hint: hit.hint }) };
  // [2026-10-06 09:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-2 — danh sách dùng chung cho mọi khách của số (cache 60 s) ⇒ không mang hash của một khách
  const { guestHash: _noGuest, customer: _noCustomer, ...listScope } = scope; // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-3b: the list is shared by every customer of a page
  const r = await postHubMcp(
    { jsonrpc: "2.0", id: nextId(), method: "tools/list", params: {} },
    { ...listScope, timeoutMs: SITE_TOOLS_LIST_TIMEOUT_MS },
    deps,
  );
  if (!r.ok) {
    // [2026-10-09 08:25 PM Johnny Chu - Chu Hoàng Anh] chậm/đứt mạng (không phải site TỪ CHỐI): giữ danh sách tốt gần nhất thay vì trả rỗng - site chậm một lần
    // không được làm mất công cụ kịch bản của cả lượt. Site từ chối theo chính sách (kind site/hub) vẫn trả rỗng như cũ.
    // bộ nhớ trống (cell vừa khởi động lại) ⇒ bản đã lưu trong volume dữ liệu (site-tools-disk.ts)
    const stale = r.kind === "timeout" || r.kind === "network" ? (lastGood.get(k) ?? bizcityLoadLastGoodTools<SiteToolDescriptor>(k, now)) : undefined;
    if (stale && stale.length > 0) {
      cache.set(k, { at: now, ttl: SITE_TOOLS_FAIL_TTL_MS, tools: stale, ok: true });
      bizcityNoteClientSync(scope.keyId, scope.accountId, { kind: "tools_list", ok: false, detail: { code: r.code, stale: true } });
      log.info({ keyId: scope.keyId, kind: r.kind, code: r.code, tools: stale.length }, "tools/list của website chậm - dùng danh sách tốt gần nhất");
      return { ok: true, tools: stale, cached: true };
    }
    cache.set(k, { at: now, ttl: SITE_TOOLS_FAIL_TTL_MS, tools: [], ok: false, code: r.code, hint: r.hint });
    bizcityNoteClientSync(scope.keyId, scope.accountId, { kind: "tools_list", ok: false, detail: { code: r.code } }); // PHASE-0.94 S94-B4
    log.info({ keyId: scope.keyId, kind: r.kind, code: r.code }, "Không lấy được danh sách tool MCP của website - lượt này dùng gói");
    return { ok: false, tools: [], cached: false, code: r.code, hint: r.hint };
  }
  const tools = parseToolsList(r.result);
  // [2026-10-24 12:32 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B1 — keep the door flag beside the tools of this listing
  cache.set(k, { at: now, ttl: SITE_TOOLS_TTL_MS, tools, ok: true, brain: parseSiteBrainMeta(r.result) });
  if (tools.length > 0) {
    lastGood.set(k, tools);
    bizcitySaveLastGoodTools(k, tools, now);
  }
  bizcityNoteClientSync(scope.keyId, scope.accountId, { kind: "tools_list", ok: true, detail: { tools: tools.length } }); // PHASE-0.94 S94-B4
  return { ok: true, tools, cached: false };
}

export type CallSiteToolOptions = { timeoutMs?: number; readOnly?: boolean; seq?: number };

// [2026-10-05 05:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-2.7 — D91-28: mã kịch bản toàn cục ở cell là `<key_id>:<slug>`
// (1000 client × 100 kịch bản: "fb_post" một mình là vô nghĩa). Lời gọi MCP chỉ mang `scenario = <slug>` - tenant đã nằm trong khoá gọi.
// [2026-10-05 05:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-NAMING — hàm/class mới của phase dùng prefix BizCity (hàm bizcityXxx, class BizCityXxx) theo rule đặt tên của BizCity
export const AUTOMATION_RUN_SCENARIO_TOOL = "automation.run_scenario";
const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,79}$/;

/** `scenario_ref` của một kịch bản trên cell (D91-28) */
export function bizcityScenarioRef(keyId: number, slug: string): string {
  return `${keyId}:${slug}`;
}

/** `"7:fb_post"` ⇒ {keyId:7, slug:"fb_post"}; slug trần ⇒ keyId null; sai dạng ⇒ null */
export function bizcityParseScenarioRef(value: string): { keyId: number | null; slug: string } | null {
  const v = value.trim().toLowerCase();
  const m = /^([1-9]\d{0,17}):(.+)$/.exec(v);
  const slug = m ? m[2] : v;
  if (!SLUG_RE.test(slug)) return null;
  return { keyId: m ? Number(m[1]) : null, slug };
}

export type ScenarioArgsCheck = { ok: true; args: Record<string, unknown> } | { ok: false; code: "scenario_wrong_tenant" | "invalid_param"; message: string; hint: string };

/**
 * [2026-10-05 05:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-2.7 — THUẦN: chuẩn hoá tham số `automation.run_scenario` trước
 * khi gửi site. `scenario` (hoặc `scenario_ref`) mang key_id khác lượt ⇒ `scenario_wrong_tenant`, KHÔNG gọi site; cùng key ⇒ chỉ
 * gửi slug (site tra theo slug trong chính nó); `scenario_ref` không bao giờ rời cell.
 */
export function bizcityCheckScenarioArgs(keyId: number, args: Record<string, unknown>): ScenarioArgsCheck {
  const raw = typeof args.scenario_ref === "string" && args.scenario_ref ? args.scenario_ref : typeof args.scenario === "string" ? args.scenario : "";
  const ref = bizcityParseScenarioRef(raw);
  if (!ref) return { ok: false, code: "invalid_param", message: "Thiếu hoặc sai mã kịch bản", hint: "Gọi automation_list_scenarios để lấy đúng slug rồi gọi lại; không đoán slug." };
  if (ref.keyId !== null && ref.keyId !== keyId) {
    return { ok: false, code: "scenario_wrong_tenant", message: "Kịch bản này thuộc client khác", hint: "Chỉ chạy kịch bản trong danh sách automation_list_scenarios của chính lượt này." };
  }
  const { scenario_ref: _drop, ...rest } = args;
  return { ok: true, args: { ...rest, scenario: ref.slug } };
}

// [2026-10-05 05:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-1.9 — nhận diện R1: `automation.list_scenarios` gọi MỘT lần mỗi lượt.
// Kết quả OK giữ trong lượt, khoá (keyId, accountId, principalHash, turnId); KHÔNG giữ qua lượt (R1 luôn mới - chủ vừa bật kịch bản là thấy).
export const PER_TURN_MEMO_TOOLS: ReadonlySet<string> = new Set(["automation.list_scenarios"]);
const TURN_MEMO_TTL_MS = 10 * 60_000;
const turnMemo = new Map<string, { at: number; r: HubMcpResult }>();

function bizcityTurnMemoKey(scope: SiteToolScope, name: string): string {
  return `${scope.keyId}|${scope.accountId}|${scope.principalHash}|${scope.turnId}|${name}`;
}

/** Chỉ dùng cho test */
export function bizcityResetTurnMemoForTest(): void {
  turnMemo.clear();
}

async function bizcityMemoPerTurn(scope: SiteToolScope, name: string, call: () => Promise<HubMcpResult>, now = Date.now()): Promise<HubMcpResult> {
  const k = bizcityTurnMemoKey(scope, name);
  const hit = turnMemo.get(k);
  if (hit && now - hit.at < TURN_MEMO_TTL_MS) return hit.r;
  const r = await call();
  if (r.ok) {
    for (const [mk, v] of turnMemo) if (now - v.at >= TURN_MEMO_TTL_MS) turnMemo.delete(mk);
    turnMemo.set(k, { at: now, r });
  }
  return r;
}

/** `tools/call` with the read/write ceiling; `idempotency_key = turn_id:tool:n` rides in params._meta (L1-1) */
export function callSiteTool(scope: SiteToolScope, name: string, args: Record<string, unknown>, o: CallSiteToolOptions = {}, deps: HubMcpDeps = {}): Promise<HubMcpResult> {
  const timeoutMs = o.timeoutMs ?? (o.readOnly === false ? WRITE_TIMEOUT_MS : READ_TIMEOUT_MS);
  // [2026-10-05 05:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-2.7 — lệch tenant ⇒ từ chối tại cell, không một byte nào tới site
  if (name === AUTOMATION_RUN_SCENARIO_TOOL) {
    const chk = bizcityCheckScenarioArgs(scope.keyId, args);
    if (!chk.ok) {
      if (chk.code === "scenario_wrong_tenant") log.warn({ keyId: scope.keyId, tool: name }, "scenario_wrong_tenant - không gọi site");
      return Promise.resolve({ ok: false, kind: "site", status: chk.code === "scenario_wrong_tenant" ? 403 : 400, code: chk.code, message: chk.message, hint: chk.hint });
    }
    args = chk.args;
  }
  const call = () =>
    postHubMcp(
      {
        jsonrpc: "2.0",
        id: nextId(),
        method: "tools/call",
        params: { name, arguments: args, _meta: { idempotency_key: `${scope.turnId}:${name}:${o.seq ?? 1}` } },
      },
      { ...scope, timeoutMs },
      deps,
    );
  const started = Date.now();
  const p = PER_TURN_MEMO_TOOLS.has(name) ? bizcityMemoPerTurn(scope, name, call) : call();
  // [2026-10-12 12:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P26 — RAM log of the call (masked args, result summary, sample only for owner/staff
  // when the number keeps samples, Q99-8). Never blocks, never throws into the caller.
  return p.then((res) => {
    try {
      const guest = scope.principalHash === GURU_PUBLIC_PRINCIPAL || !!scope.guestHash;
      // samples only when the settings cache is already loaded (always true after boot): never open the DB from a call path
      const keep = !guest && res.ok && isSettingsCacheLoaded() && getTuningForAccount(scope.accountId, "MCP_CALL_SAMPLES");
      logMcpCall(scope.keyId, scope.accountId, {
        at: new Date().toISOString(),
        tool: name,
        turnId: scope.turnId,
        guest,
        ms: Date.now() - started,
        args: maskArgs(args),
        result: summarizeMcpResult(res.ok ? res : { ok: false, code: res.code }),
        ...(keep && res.ok ? { sample: sampleOf(res.result) } : {}),
      });
    } catch {
      /* the log must never break a call */
    }
    return res;
  });
}

const HEX64 = /^[0-9a-f]{64}$/;

/** Facts the eligibility rule needs (a TurnAxis fits) */
export type McpTurnFacts = { role: string; tenantId: number; accountId: string; userHash: string; traceId: string };

/**
 * L1-1 / Q88-5 / R-TAA-5 v1.3: MCP only for an owner/staff principal turn (never customer, so never a group - D-TAA-5),
 * never a scheduled turn, only for a tenant number with a well-formed principal, and only when the cell can reach the Hub.
 */
export function mcpEligible(t: McpTurnFacts | undefined, isolated = false): t is McpTurnFacts {
  return !!t && (t.role === "owner" || t.role === "staff") && !isolated && t.tenantId > 0 && t.accountId !== "" && HEX64.test(t.userHash) && hubMcpConfigured();
}

export function siteScopeOf(t: McpTurnFacts): SiteToolScope {
  return { keyId: t.tenantId, accountId: t.accountId, principalHash: t.userHash, turnId: t.traceId };
}

/**
 * PHASE-0.91 R-AGENT-PRINCIPALS R-AP-6 (Q91-24, doc 92 G-C) - principal header of a turn that reads the Guru's PUBLIC
 * notebooks: the site resolves the Guru answering this number itself (binding → answering character) and only allows
 * the read-only knowledge tools the Guru opened to customers (`scope.customer_tools`). No user, no business data.
 */
export const GURU_PUBLIC_PRINCIPAL = "guru:public";

/**
 * [2026-10-06 09:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-1 — the two automation tools a Guru may open to customers (site `GUEST_AUTOMATION_TOOLS`, R-APA-8):
 * the ONLY non-read-only tools a customer turn may ever reach (see `customerSiteToolAllowed`).
 */
export const CUSTOMER_AUTOMATION_TOOLS: ReadonlySet<string> = new Set(["automation.list_scenarios", "automation.run_scenario"]);

/** The tools a Guru may open to customers (mirror of the site's CUSTOMER_TOOLS_ALLOWED): read-only knowledge ∪ CUSTOMER_AUTOMATION_TOOLS */
// [2026-10-09 03:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-B7 — + commerce.search_products (chỉ đọc, D95-2/D95-18); thứ tự = fixture consult/guru.profile.consult.json `allowed`
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.98 Q98-M2 — + site.content.search (nội dung đã đăng, ảnh — mở cho khách)
export const CUSTOMER_TOOLS_ALLOWED: ReadonlySet<string> = new Set(["knowledge.search", "knowledge.get_passage", "knowledge.list_notebooks", "commerce.search_products", "site.content.search", ...CUSTOMER_AUTOMATION_TOOLS]);

/** `customer_tools` of a Guru profile → the allowed names only, stable order, no duplicates */
export function customerToolsOf(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const asked = new Set(v.filter((x): x is string => typeof x === "string"));
  return [...CUSTOMER_TOOLS_ALLOWED].filter((n) => asked.has(n));
}

// [2026-10-06 09:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-2 — `guestHash` (TurnAxis của lượt khách 1-1) đi theo scope guru:public
export type GuruPublicFacts = { tenantId: number; accountId: string; traceId: string; customerTools?: readonly string[]; guestHash?: string; channelRef?: string; /** [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-3b */ customerUid?: string; /** a TurnAxis carries it under this name */ channelCustomerUid?: string };

/**
 * The Guru-public scope of a turn, or null. Any role may read the Guru's public notebooks this way (an owner's own
 * principal only reaches the notebooks they own, never the Guru's), but only for the tools the Guru opened, never in a
 * scheduled (isolated) turn, and only when the cell can reach the Hub. `tool` absent ⇒ any opened tool is enough.
 */
export function guruPublicScopeOf(t: GuruPublicFacts | undefined, isolated = false, tool?: string): SiteToolScope | null {
  if (!t || isolated || t.tenantId <= 0 || t.accountId === "" || !hubMcpConfigured()) return null;
  const opened = (t.customerTools ?? []).filter((n) => CUSTOMER_TOOLS_ALLOWED.has(n));
  if (opened.length === 0 || (tool !== undefined && !opened.includes(tool))) return null;
  const guest = bizcityValidGuestHash(t.guestHash);
  return { keyId: t.tenantId, accountId: t.accountId, principalHash: GURU_PUBLIC_PRINCIPAL, turnId: t.traceId, ...(guest ? { guestHash: guest } : {}), ...(t.channelRef && BIZCITY_CHANNEL_RE.test(t.channelRef) ? { channel: t.channelRef } : {}), ...(t.channelRef && BIZCITY_CHANNEL_RE.test(t.channelRef) && (t.customerUid ?? t.channelCustomerUid) && /^[0-9]{5,30}$/.test(t.customerUid ?? t.channelCustomerUid ?? "") ? { customer: (t.customerUid ?? t.channelCustomerUid) as string } : {}) };
}

/** G-C1: a customer turn that may list/call the Guru's public knowledge tools */
export function customerKnowledgeEligible(t: (McpTurnFacts & { customerTools?: readonly string[]; guestHash?: string; channelRef?: string; customerUid?: string; channelCustomerUid?: string }) | undefined, isolated = false): boolean {
  return !!t && t.role === "customer" && guruPublicScopeOf(t, isolated) !== null;
}

/** Scope of a site tool call for this turn: the person's own principal (owner/staff) or the Guru's public one (customer) */
export function turnSiteScopeOf(t: (McpTurnFacts & { customerTools?: readonly string[]; guestHash?: string; channelRef?: string; customerUid?: string; channelCustomerUid?: string }) | undefined, isolated = false, tool?: string): SiteToolScope | null {
  if (!t) return null;
  const agent: boolean = mcpEligible(t, isolated);
  if (agent) return siteScopeOf(t);
  return t.role === "customer" ? guruPublicScopeOf(t, isolated, tool) : null;
}
