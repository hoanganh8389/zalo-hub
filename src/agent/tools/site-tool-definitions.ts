// @mcp bizcity-mcp-standard@1 cell-client
import { jsonSchema, tool } from "ai";
import { bizcityCollectSiteMedia } from "./site-media.js"; // PHASE-0.98 S98-M1
import {
  AUTOMATION_RUN_SCENARIO_TOOL,
  bizcityParseScenarioRef,
  callSiteTool,
  CELL_SYSTEM_MCP_TOOLS,
  CUSTOMER_AUTOMATION_TOOLS,
  customerKnowledgeEligible,
  guruPublicScopeOf,
  listSiteTools,
  mcpEligible,
  siteScopeOf,
  turnSiteScopeOf,
  type SiteToolDescriptor,
} from "../../brain-core/mcp/site-tools.js";
import { brainLogger } from "../../brain-core/log.js";
import { JOURNAL_TOOL } from "../../brain-api/types.js"; // [2026-10-27 10:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B4
import { visibleSiteTools } from "./site-tool-visibility.js";
import { composioEnabled } from "../../composio/composio-client.js"; // [2026-10-17 11:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L6
import { recordMcpCall, type TurnAxis } from "../turn-axis.js";
import type { AutomationScenarioItem } from "../../brain-core/packs/pack-items.js";
import { isAgentRole } from "../turn-role.js";
import { interpretMcpResult, isMcpPolicyCode, mcpErrorReason, mcpResultText, pendingWriteText } from "./mcp-result.js";
import { lateWriteEligible, scheduleLateWrite } from "./mcp-late-write.js";
import { bizcityConfirmArgs, clearPending, pendingKey, pendingOf, rememberPending } from "./pending-confirmation.js";
import { bizcityApplyDraft, bizcityScenarioMaterialGap, bizcityScenarioMaterialText, bizcityScenarioPrompt } from "./scenario-materials.js";
import { CANONICAL_MCP_TOOLS } from "./owner-tools/mcp-first.js";
import { ownerModeAllowedForTenant } from "./tenant-tool-policy.js";
import type { ToolAxisScope } from "../turn-axis.js";
import type { ToolContext, ToolDefinition } from "./tool-catalog-types.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { bizcitySetSiteSearchChecker } from "./site-search-gate.js"; // [2026-10-11 11:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G3 fix
import { BIZCITY_GUEST_SCENARIO_CAP_TEXT, bizcityReserveGuestScenarioRun } from "./guest-scenario-cap.js";
// [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — lượt job_due: lọc tool hẹn việc + một lần automation.run_scenario đúng publish_scenario, không hỏi lại
import { bizcityJobDueSiteToolAllowed, bizcityRunJobDueScenario } from "./job-due-tool-policy.js";
// [2026-10-09 03:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-A5/G2 — khối contact ở mức trên cùng + kết quả tư vấn ⇒ khối đã chọn
import { bizcityWithSiteCallContact } from "./site-call-contact.js";
import { bizcityConsultToolText } from "../consult/consult-turn.js";
import { bizcityRememberContactKnown, bizcityScenarioAskGate } from "./scenario-ask-turn.js";
import { bizcityScenarioNeedsReadBack } from "./scenario-match.js";
import { getRecentMessages } from "../../conversation/history-store.js";
import { bizcityCapDeniedText } from "./cap-denied.js";
import { addWebSource, webMissReason, webSourceOf } from "../../link-learn/web-cite.js"; // [2026-11-22 08:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-L4
import { captureGraphEvidence } from "../notebook-graph.js"; // [2026-10-27 11:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.143 — the model's own notebook_graph_ask feeds the gate too
import { checkSiteArgs, siteArgsProblemText } from "./site-args-check.js"; // [2026-10-21 01:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 ACI (doc 96 P-6)

const log = brainLogger("mcp-site-tools");

/**
 * PHASE-0.88 L1-1 (Q88-5, Q88-6) - the site's MCP tools as cell `ToolDefinition`s, built per turn from `axis.siteTools`
 * (the principal's own `tools/list`). Owner/staff turns carry the principal's tools; a customer turn (PHASE-0.91 G-C,
 * R-AP-6) carries only the read-only knowledge tools the Guru opened to customers, listed with principal `guru:public`.
 * Each definition still goes through every gate of `listAvailableTools` (agent/account switches, tenant plan
 * capability) plus its own: role owner|staff, `_meta.bizcity.mode` ∈ the principal's modes (`*business` = any business
 * mode) and not excluded by the plan (`owner_agent.<mode>`), never in scheduled turns.
 *
 * Not offered: the canonical tools of Q88-5 (the cell keys `biz_*` / `notebook_search` call them MCP-first), an old
 * name kept for one version (`deprecated_alias_of`), and any key that collides with a cell-native tool.
 */

/**
 * `*business` of `_meta.bizcity.mode` (staff.notify) = any mode of the principal that is NOT a personal / channel / analysis mode.
 * [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.97 S97-B2 — the business list is no longer copied here: a new business mode a plugin
 * registers on the site (agent-mode-access filter) works at once. The site stays the single source (BizCity_MCP_Delegation).
 */
export const NON_BUSINESS_MODES: ReadonlySet<string> = new Set(["notebook", "astro_self", "deep_analysis", "channel", "content", "site_admin"]); // [2026-10-16 10:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B5: + content; [2026-10-17 07:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 W4: + site_admin
export const isBusinessMode = (mode: string): boolean => mode !== "" && mode !== "*business" && !NON_BUSINESS_MODES.has(mode);

const KEY_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const CANONICAL_NAMES = new Set<string>(Object.values(CANONICAL_MCP_TOOLS));
const CANONICAL_KEYS = new Set<string>(Object.keys(CANONICAL_MCP_TOOLS));

/** LLM key of a site tool (D-MCP-1): `_meta.bizcity.llm_alias`, else the dotted name with `_` */
export function siteToolKey(d: SiteToolDescriptor): string {
  return d.bizcity.llmAlias || d.name.replace(/\./g, "_");
}

/**
 * PHASE-0.91 G-C3 (R-AP-6): a site tool on a customer turn - read-only AND opened by the Guru (`customer_tools`) AND the
 * site lets customers see it (`roles` contains customer, scope thread - `visibleSiteTools`). Two keys, two owners.
 * [2026-10-06 09:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-1 — the ONE exception to read-only: `automation.list_scenarios` / `automation.run_scenario`
 * (CUSTOMER_AUTOMATION_TOOLS), still only when the Guru opened it. Any other write tool stays forbidden on a customer turn.
 */
/**
 * [2026-10-08 12:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-B6 — THUẦN: kịch bản của lời gọi (slug, có thể dạng `<key>:<slug>`) có trong gói của lượt
 * với `status: not_configured` ⇒ {name, why}; không có gói / không thấy slug / usable ⇒ null (site gác lần cuối như cũ).
 */
export function bizcityNotConfiguredScenario(items: readonly AutomationScenarioItem[] | undefined, args: Record<string, unknown>): { name: string; why: string } | null {
  if (!items?.length) return null;
  const raw = typeof args.scenario_ref === "string" && args.scenario_ref ? args.scenario_ref : typeof args.scenario === "string" ? args.scenario : "";
  const ref = bizcityParseScenarioRef(raw);
  if (!ref) return null;
  const it = items.find((x) => x.slug === ref.slug);
  if (!it || it.status !== "not_configured") return null;
  const why = it.missing?.[0]?.label ?? "chủ chưa cấu hình xong.";
  return { name: it.name, why: why.endsWith(".") ? why : `${why}.` };
}

export function customerSiteToolAllowed(d: SiteToolDescriptor, axis: ToolAxisScope | undefined): boolean {
  if (!axis || axis.role !== "customer") return false;
  if (!CUSTOMER_AUTOMATION_TOOLS.has(d.name) && (!d.readOnly || d.bizcity.group === "action")) return false;
  if (!d.bizcity.roles?.includes("customer")) return false;
  return (axis.customerTools ?? []).includes(d.name);
}

export function siteModeAllowed(mode: string, axis: ToolAxisScope | undefined, tenantId: number): boolean {
  if (!axis || !isAgentRole(axis.role)) return false;
  const modes = axis.modes as readonly string[];
  if (mode === "*business") return modes.some((m) => isBusinessMode(m) && ownerModeAllowedForTenant(m, tenantId));
  return modes.includes(mode) && ownerModeAllowedForTenant(mode, tenantId);
}

/**
 * [2026-10-11 11:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G3 fix — lượt này có commerce.search_products không: CÙNG cổng với
 * `turnAvailable` của tool site (vai khách ⇒ Guru mở cho khách; chủ/NV ⇒ mode của tool). Đăng ký vào site-search-gate (module không import).
 */
export function bizcitySiteSearchOfferedFor(axis: ToolAxisScope | undefined, tenantId: number): boolean {
  const d = (axis?.siteTools ?? []).find((x) => x.name === "commerce.search_products");
  if (!d || !axis) return false;
  return axis.role === "customer" ? customerSiteToolAllowed(d, axis) : siteModeAllowed(d.bizcity.mode, axis, tenantId);
}
bizcitySetSiteSearchChecker((t) => bizcitySiteSearchOfferedFor(t.axis as ToolAxisScope | undefined, t.tenantId));

/**
 * Provider-safe copy of a site inputSchema (see tool-schema-provider-compat.test.ts): object root with `properties`,
 * no `$schema`, array `items` always an object; a confirm=always tool always accepts `confirm_token`.
 */
export function siteInputSchema(d: SiteToolDescriptor): Record<string, unknown> {
  const clean = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(clean);
    if (!v || typeof v !== "object") return v;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (k === "$schema" || k === "$id") continue;
      out[k] = k === "items" && Array.isArray(x) ? clean(x[0] ?? {}) : clean(x);
    }
    return out;
  };
  const root = clean(d.inputSchema) as Record<string, unknown>;
  const props = root.properties && typeof root.properties === "object" && !Array.isArray(root.properties) ? { ...(root.properties as Record<string, unknown>) } : {};
  if (d.bizcity.confirm === "always" && !props.confirm_token) {
    props.confirm_token = { type: "string", description: "Mã xác nhận từ bản xem trước - chỉ gửi khi người dùng đã đồng ý" };
  }
  // [2026-10-09 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-A5 — `contact` (định danh người của lượt) do CELL dựng (site-call-contact.ts),
  // không bao giờ là tham số cho model: site khai nó trong schema của run_scenario nên phải gỡ ở đây, kể cả khỏi `required`
  delete props.contact;
  delete props.job; // [2026-10-10 12:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-W13 — `job` (liên kết lượt theo lịch) cũng do cell dựng
  const required = Array.isArray(root.required) ? (root.required as unknown[]).filter((k) => k !== "contact" && k !== "job") : root.required;
  return { ...root, ...(required !== undefined ? { required } : {}), type: "object", properties: props };
}

// [2026-10-27 09:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B4 — per-tool description cap (C-7): journal.find carries the paging / folder / split / mime hints past 900 chars
export const SITE_DESCRIPTION_CAP_DEFAULT = 900;
// [2026-10-27 10:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 integration — key from brain-api's JOURNAL_TOOL (S131-B2 no-bypass: no `journal.<tool>` literal outside src/brain-api/)
export const SITE_DESCRIPTION_CAP: Readonly<Record<string, number>> = { [JOURNAL_TOOL.find]: 1400 };
export const siteDescriptionCap = (name: string): number => SITE_DESCRIPTION_CAP[name] ?? SITE_DESCRIPTION_CAP_DEFAULT;

export function descriptionOf(d: SiteToolDescriptor): string {
  const base = d.description.slice(0, siteDescriptionCap(d.name));
  return d.bizcity.confirm === "always"
    ? `${base} (Công cụ ghi cần xác nhận: lần gọi đầu chỉ trả bản xem trước + confirm_token; chỉ gọi lại kèm confirm_token sau khi người dùng đồng ý.)`
    : base;
}

/** Turn one site descriptor into a ToolDefinition (null when the cell must not offer it) */
/**
 * [2026-10-17 11:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L6 (R-ONE-AXIS: ONE door per capability). "Gửi thư Gmail" existed twice: the site MCP tool `gmail.send` (the old "Kết nối → Google" own-app login + a
 * permission to switch on) and Composio's `gmail.send` through `connected_apps_draft` (the login the person made in Công cụ). On a site where Composio is on
 * the model picked the old one and answered "tài khoản Google/Gmail chưa được kết nối … bật quyền Gửi email" to an owner whose Gmail WAS connected (first real
 * test, 2026-10-17). Where Composio is on, the old tool is not offered to the model at all.
 */
export const COMPOSIO_SUPERSEDED_SITE_TOOLS: ReadonlySet<string> = new Set(["gmail.send"]);
export function siteToolSuperseded(name: string, composioOn: boolean = composioEnabled()): boolean {
  return composioOn && COMPOSIO_SUPERSEDED_SITE_TOOLS.has(name);
}

export function siteToolDefinition(d: SiteToolDescriptor, nativeKeys: ReadonlySet<string>): ToolDefinition | null {
  const key = siteToolKey(d);
  if (siteToolSuperseded(d.name)) return null;
  if (!KEY_RE.test(key) || CANONICAL_NAMES.has(d.name) || CANONICAL_KEYS.has(key) || CELL_SYSTEM_MCP_TOOLS.has(d.name) || d.bizcity.deprecatedAliasOf || nativeKeys.has(key)) return null;
  const mode = d.bizcity.mode;
  return {
    key,
    label: d.title,
    description: d.description.slice(0, 200),
    group: d.readOnly ? "read" : "action",
    runsInScheduledTurn: false,
    // [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — lượt job_due thêm cổng bizcityJobDueSiteToolAllowed
    turnAvailable: (t) =>
      (t.axis?.role === "customer" ? customerSiteToolAllowed(d, t.axis) : siteModeAllowed(mode, t.axis, t.tenantId)) &&
      (!t.axis?.jobDue || bizcityJobDueSiteToolAllowed(d.name, d.readOnly, t.axis.jobDue)),
    build: (ctx: ToolContext) =>
      tool({
        description: descriptionOf(d),
        inputSchema: jsonSchema<Record<string, unknown>>(siteInputSchema(d) as Parameters<typeof jsonSchema>[0]),
        execute: async (input: Record<string, unknown>) => {
          const axis = ctx.axis;
          // Belt and braces: the schema never has this tool on a scheduled turn, nor a non-opened one on a customer turn
          const customer = axis?.role === "customer";
          const scope = customer ? (customerSiteToolAllowed(d, axis) ? turnSiteScopeOf(axis, ctx.isolated, d.name) : null) : turnSiteScopeOf(axis, ctx.isolated);
          if (!scope || !axis) return ketQuaLoi("not_owner_turn: chỉ chủ/nhân sự (nhắn riêng cho số này) mới dùng được công cụ của website.");
          const t0 = Date.now();
          const seq = ((axis as TurnAxis).mcpCalls?.length ?? 0) + 1;
          let args = input ?? {};
          let previewNote = ""; // [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-C5 — dòng đọc lại consent gộp vào bản xem trước
          // [2026-10-08 11:20 PM Johnny Chu - Chu Hoàng Anh] lần xác nhận (token trùng việc đang chờ của tool này) ⇒ gửi NGUYÊN VĂN tham số
          // của bản xem trước, không dùng bản model chép lại (bị cắt ⇒ site từ chối "tham số không khớp bản xem trước")
          if (!customer && ctx.account && ctx.message) {
            const same = bizcityConfirmArgs(pendingOf(pendingKey(ctx.account.id, ctx.message.threadId)), key, args);
            if (same) args = same;
          }
          // [2026-10-21 01:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 ACI (doc 96 P-6) — check against the site's own schema before the call leaves the cell:
          // safe repairs ("45" ⇒ 45, trim), anything else ⇒ one readable sentence per parameter, no round trip
          const chk = checkSiteArgs(siteInputSchema(d), args);
          if (chk.problems.length) return ketQuaLoi(siteArgsProblemText(key, chk.problems));
          args = chk.args;
          // [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — lượt job_due: cổng lặp lại lúc gọi (schema đã lọc) + run_scenario khoá slug, một lần, tự xác nhận trong lượt
          const jobDue = (axis as TurnAxis).jobDue;
          if (jobDue && !customer) {
            if (!bizcityJobDueSiteToolAllowed(d.name, d.readOnly, jobDue)) return ketQuaLoi("job_due_tool_denied: việc theo lịch không được dùng công cụ này (không hẹn việc mới).");
            if (d.name === AUTOMATION_RUN_SCENARIO_TOOL) {
              const out = await bizcityRunJobDueScenario(jobDue, scope, args, seq, { call: (s, n, a, q) => callSiteTool(s, n, a, { readOnly: false, seq: q }) });
              if (!out.ok) return out.err;
              recordMcpCall(axis as TurnAxis, { tool: d.name, ms: Date.now() - t0, ok: interpretMcpResult(out.r).kind === "ok", degraded: false });
              return mcpResultText(key, d.title, false, out.r);
            }
          }
          // [2026-10-08 12:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-B6 — kịch bản site đã báo `not_configured` (gói 1.3) ⇒ từ chối tại cell, không gọi site (D94-10)
          if (d.name === AUTOMATION_RUN_SCENARIO_TOOL) {
            // R-AF-12: bài dài model viết thành chữ thường ngay trước lời gọi ⇒ điền vào input khi nó ghi "@draft" (hoặc input quá ngắn)
            args = bizcityApplyDraft((axis as TurnAxis).automationItems, args, (axis as TurnAxis).draftText);
            const blocked = bizcityNotConfiguredScenario((axis as TurnAxis).automationItems, args);
            if (blocked) return ketQuaLoi(`scenario_not_configured: kịch bản «${blocked.name}» chưa dùng được — ${blocked.why} Nói thật với người nhắn (chủ sửa ở Automation › Năng lực trợ lý); không gọi lại.`);
            // [2026-10-08 12:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-PKG — site không hỏi lại: thiếu / sai dạng nguyên liệu ⇒ chưa gọi site, dặn model tự làm hoặc hỏi người dùng
            // [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-C5 — kịch bản khai 1.5.0: tra CRM (xem trước sớm) · một câu hỏi gộp ≤ max ý · đọc lại consent · quá vòng ⇒ bỏ cuộc
            const items = (axis as TurnAxis).automationItems;
            const itemOf = items?.find((x) => x.slug === bizcityParseScenarioRef(String(args.scenario_ref || args.scenario || ""))?.slug);
            const ag = await bizcityScenarioAskGate(
              items,
              args,
              { accountId: ctx.account?.id ?? "", threadId: ctx.message?.threadId ?? "", needsReadBack: !!itemOf && bizcityScenarioNeedsReadBack(itemOf.effects) },
              {
                history: () => (ctx.account && ctx.message ? getRecentMessages(ctx.account.id, ctx.message.threadId) : Promise.resolve([])),
                preview: (a) => callSiteTool(scope, d.name, bizcityWithSiteCallContact(d.name, bizcityScenarioPrompt(a, ctx.message?.text, undefined), ctx), { readOnly: false, seq: seq + 50 }),
                note: ctx.ghiNhanDaGui,
              },
            );
            if (ag.applies && ag.block) return ketQuaLoi(ag.block);
            if (ag.applies && ag.appendToPreview) previewNote = ag.appendToPreview;
            // [2026-10-09 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-Q4 (Q95-5) — mặc định của input hỏi-lúc-xác-nhận vào bản xem trước VÀ lời xác nhận
            // (cùng giá trị ⇒ confirm_token khớp); trước cổng cũ để nó không coi là thiếu.
            if (ag.applies && ag.fillDefaults) {
              const cur = args.input && typeof args.input === "object" && !Array.isArray(args.input) ? (args.input as Record<string, unknown>) : {};
              args = { ...args, input: { ...cur, ...ag.fillDefaults } }; // fillDefaults chỉ chứa input đang trống
            }
            const crmKnown: string[] = ag.applies ? (ag.crmKnown ?? []) : [];
            const gapItems = crmKnown.length > 0 && items ? items.map((x) => (x === itemOf ? { ...x, inputs: x.inputs.filter((i) => !crmKnown.includes(i.name)) } : x)) : items;
            const gap = bizcityScenarioMaterialGap(gapItems, args);
            if (gap) {
              // [2026-10-09 06:50 PM Johnny Chu - Chu Hoàng Anh] R-AF-13 — cổng nguyên liệu phải để lại dấu vết: ca 16:13 không có lời gọi nào tới website nên
              // log Hub trống và không ai biết cell đã chặn và model đã bỏ cuộc. Ghi vào log cell + trace lượt (không chứa nội dung bài).
              log.info({ scenario: gap.name, gaps: gap.lines.length, argBytes: JSON.stringify(args).length }, "Cổng nguyên liệu chặn lời gọi kịch bản - chưa gửi website");
              recordMcpCall(axis as TurnAxis, { tool: `${d.name} (cổng nguyên liệu: chưa gửi)`, ms: Date.now() - t0, ok: false, degraded: false });
              return ketQuaLoi(bizcityScenarioMaterialText(gap));
            }
            // prompt = câu gốc của người dùng; lần xác nhận dùng đúng prompt của bản xem trước (site băm prompt vào confirm_token)
            const pend = ctx.account && ctx.message ? pendingOf(pendingKey(ctx.account.id, ctx.message.threadId)) : null;
            const previewPrompt = pend && pend.toolKey === key && pend.token === args.confirm_token && typeof pend.args.prompt === "string" ? pend.args.prompt : undefined;
            args = bizcityScenarioPrompt(args, ctx.message?.text, previewPrompt);
          }
          // [2026-10-06 09:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-4 — lượt khách chạy kịch bản: giành suất trần của SỐ trước; hết suất ⇒ không gọi site.
          // Site không nhận thành công ⇒ hoàn suất (chỉ đếm lần gọi site thành công).
          // [2026-10-09 03:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-A5/F10 — automation.run_scenario / order.create / commerce.search_products: `contact` của người nhắn ở MỨC TRÊN CÙNG
          // (Zalo 1-1 từ account.id + senderId; nhóm/web ⇒ không có). Không bao giờ từ axis.contact (dạng băm).
          args = bizcityWithSiteCallContact(d.name, args, ctx);
          const guestRun = customer && d.name === AUTOMATION_RUN_SCENARIO_TOOL ? await bizcityReserveGuestScenarioRun(scope.accountId) : null;
          if (guestRun && !guestRun.ok) return ketQuaLoi(BIZCITY_GUEST_SCENARIO_CAP_TEXT);
          const r = await callSiteTool(scope, d.name, args, { readOnly: d.readOnly, seq });
          if (guestRun?.ok && interpretMcpResult(r).kind !== "ok") await guestRun.release().catch(() => {});
          recordMcpCall(axis as TurnAxis, { tool: d.name, ms: Date.now() - t0, ok: interpretMcpResult(r).kind === "ok", degraded: false });
          // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.98 S98-M1 — ảnh https của kết quả ⇒ danh sách cho phép của lượt (send_site_media)
          { const o = interpretMcpResult(r); if (o.kind === "ok") bizcityCollectSiteMedia(axis as TurnAxis, o.data); if (o.kind === "ok") captureGraphEvidence(axis as TurnAxis, d.name, o.data);
            // [2026-11-22 08:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-L4 — a web page of the Kho READ in this turn ⇒ its source line is appended by code at the end
            if (o.kind === "ok") { const ax = axis as TurnAxis; const ws = webSourceOf(d.name, o.data); addWebSource((ax.webSources ??= []), ws);
              // [2026-11-22 09:19 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-L4 — a /link/ note read without a source ⇒ say why (key names only), so the next fix is not a guess
              const miss = ws ? null : webMissReason(o.data); if (miss) log.warn({ tool: d.name, ...miss }, "Đọc trang web của Kho nhưng không lấy được nguồn để trích"); } }
          // write.idempotency: a timed-out write on a Zalo owner/staff 1-1 turn is retried in the background (same key)
          // and its result is delivered later into this thread; elsewhere (web, cap reached) the plain failure text stays
          if (!customer && !r.ok && r.kind === "timeout" && !d.readOnly && lateWriteEligible({ port: ctx.port, axis: axis as TurnAxis, isGroup: ctx.message?.isGroup !== false, isolated: ctx.isolated, simulate: ctx.simulate })) {
            const job = { scope, name: d.name, title: d.title, args, seq, accountId: ctx.account.id, threadId: ctx.message.threadId };
            if (scheduleLateWrite(job)) return pendingWriteText(key);
          }
          // [2026-10-06 04:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-2.6 — nhớ việc đang chờ "đồng ý" sang lượt sau (bản xem trước kết thúc lượt,
          // lượt kế model không còn thấy confirm_token ⇒ nó xem trước lại và bot hỏi lần hai). Chỉ chủ/nhân sự, chỉ tool ghi.
          if (!customer && !d.readOnly && ctx.account && ctx.message) {
            const pkey = pendingKey(ctx.account.id, ctx.message.threadId);
            const oc = interpretMcpResult(r);
            const sent = typeof args.confirm_token === "string" && args.confirm_token !== "";
            if (oc.kind === "ok" && oc.data.status === "needs_confirmation") {
              rememberPending(pkey, { toolKey: key, args, token: String(oc.data.confirm_token ?? ""), expiresAt: typeof oc.data.expires_at === "string" ? oc.data.expires_at : undefined });
            } else if (sent && (oc.kind === "ok" || (oc.kind === "tool_error" && oc.code === "MCP_CONFIRM_INVALID"))) {
              clearPending(pkey); // token đã dùng / hết hạn: không đưa lại
            }
          }
          // [2026-10-09 03:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G2 — tool tìm trả consult-result@1 ⇒ model đọc KHỐI ĐÃ CHỌN (lọc chống chỉ định, ngưỡng Guru, ≤ 3), không phải JSON thô
          const consultText = bizcityConsultToolText(axis as TurnAxis, d.name, args, r);
          if (consultText) return consultText;
          // [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-C5 — nhớ contact_known (đã che) của bản xem trước; consent gộp vào bản xem trước
          if (d.name === AUTOMATION_RUN_SCENARIO_TOOL && ctx.account && ctx.message) bizcityRememberContactKnown(ctx.account.id, ctx.message.threadId, r);
          // [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-A5 — lỗi định danh của site (MCP_QUERY_INVALID + data.reason, doc 25 §6)
          const reason = interpretMcpResult(r).kind === "tool_error" ? mcpErrorReason(r) : "";
          // [2026-10-11 01:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.97 S97-B10 (R-NB-10) — thiếu quyền WP: không gọi lại, nói câu site soạn; trace ghi mã (không nội dung)
          {
            const oe = interpretMcpResult(r);
            if (oe.kind === "tool_error") {
              const capText = bizcityCapDeniedText({ code: oe.code, reason, message: oe.message, hint: oe.hint, customer });
              if (capText) {
                log.info({ tool: d.name, code: oe.code, reason }, "Site từ chối vì user đang làm việc thiếu quyền WP");
                return ketQuaLoi(capText);
              }
            }
          }
          if (reason === "scenario_contact_missing") return ketQuaLoi("scenario_contact_missing: lỗi hệ thống khi gửi định danh người nhắn - KHÔNG nói mã lỗi với người dùng; xin lỗi ngắn, nói tạm chưa làm được và đề nghị nhân viên hỗ trợ; không gọi lại.");
          if (reason === "scenario_contact_unresolved") return ketQuaLoi("scenario_contact_unresolved: website chưa nhận diện được người nhắn - nói \"mình nhờ nhân viên hỗ trợ anh/chị nhé\"; không gọi lại, không nói mã lỗi.");
          // [2026-10-09 05:15 PM Johnny Chu - Chu Hoàng Anh] R-AF-12 — thiếu / sai nguyên liệu là việc CỦA CELL: sửa và gọi lại ngay trong lượt, không bỏ cuộc
          // (ca 15:38: site báo "mới có 42 từ, cần ≥ 900" ⇒ cell báo người dùng "chưa đăng được" thay vì viết đủ bài).
          if (reason === "scenario_input_invalid" || reason === "scenario_input_missing") {
            const o = interpretMcpResult(r);
            const said = o.kind === "tool_error" ? o.message : "";
            return ketQuaLoi(`${reason}: ${said} Đây là nguyên liệu BẠN chuẩn bị: sửa đúng phần đó (viết đủ, tạo lại, lấy từ câu người dùng) rồi gọi lại ${key} NGAY trong lượt này, kèm prompt + input đầy đủ. Không báo người dùng là chưa làm được, không hỏi lại họ trừ khi nguồn của nguyên liệu là hỏi người dùng.`);
          }
          const out = mcpResultText(key, d.title, d.readOnly, r);
          if (previewNote && typeof out === "string" && interpretMcpResult(r).kind === "ok") return `${out}\n${previewNote}`;
          return out;
        },
      }),
  };
}

export function siteToolDefinitions(tools: readonly SiteToolDescriptor[] | undefined, nativeKeys: ReadonlySet<string>): ToolDefinition[] {
  const out: ToolDefinition[] = [];
  for (const d of tools ?? []) {
    const def = siteToolDefinition(d, nativeKeys);
    if (def && !out.some((x) => x.key === def.key)) out.push(def);
  }
  return out;
}

/**
 * Start of an owner/staff turn (agent-loop): list the principal's site tools once (cached 60 s) and keep them on the
 * axis for the schema, the persona and the canonical tools. Customer / scheduled / non-tenant turns: no request at all.
 * Never throws - a listing the site could not answer leaves the turn on the pack path (`failed`); a listing the site
 * answered decides which canonical cell keys exist (`ok`, see `canonicalHidden`); a policy refusal of the principal
 * (`denied`, R-MCP-OAUTH-ID §0b.5) gives no pack fallback either.
 */
export async function attachSiteTools(axis: TurnAxis | undefined, isolated = false): Promise<void> {
  if (customerKnowledgeEligible(axis, isolated)) return attachCustomerSiteTools(axis as TurnAxis, isolated);
  // [2026-10-15 10:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B25: a customer turn of a chat channel that lists NO site tool used to leave no trace — the shop's products (commerce.search_products) simply never reached the model
  if (axis && axis.role === "customer" && axis.surface === "channel") {
    log.info(
      { tenantId: axis.tenantId, accountId: axis.accountId, isolated, customerTools: axis.customerTools ?? [], why: isolated ? "isolated" : axis.tenantId <= 0 ? "no_tenant" : (axis.customerTools ?? []).length === 0 ? "no_customer_tools" : "hub_not_configured_or_no_account" },
      "Lượt khách của kênh: KHÔNG liệt kê công cụ site (không có tìm sản phẩm / đặt hàng của website)",
    );
  }
  if (!mcpEligible(axis, isolated)) return;
  const ax = axis as TurnAxis;
  try {
    const r = await listSiteTools(siteScopeOf(axis));
    // S90-T2: the descriptor's own tier/platform/scope/roles keys decide what this turn may see (absent keys ⇒ visible, as before)
    ax.siteTools = visibleSiteTools(r.tools, { role: ax.role, platform: ax.contact?.platform });
    ax.siteToolsListing = r.ok
      ? { state: "ok" }
      : isMcpPolicyCode(r.code)
        ? { state: "denied", code: r.code, ...(r.hint ? { hint: r.hint } : {}) }
        : { state: "failed", ...(r.code ? { code: r.code } : {}) };
  } catch (err) {
    ax.siteToolsListing = { state: "failed" };
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Lấy tool MCP của website lỗi - lượt này dùng gói");
  }
}

/**
 * PHASE-0.91 G-C (R-AP-6): a customer turn whose Guru opened knowledge tools lists them ONCE with principal `guru:public`
 * (the listing is the same for every customer of the number, so the 60 s cache is shared). Only read-only tools the Guru
 * opened and the site shows to customers stay. Never throws; a failed listing leaves the turn on the Guru notebook copy.
 */
async function attachCustomerSiteTools(ax: TurnAxis, isolated: boolean): Promise<void> {
  const scope = guruPublicScopeOf(ax, isolated);
  if (!scope) return;
  try {
    const r = await listSiteTools(scope);
    ax.siteTools = visibleSiteTools(r.tools, { role: "customer", platform: ax.contact?.platform }).filter((d) => customerSiteToolAllowed(d, ax));
    // [2026-10-15 10:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B25: what the site answered to tools/list for THIS customer turn, and which tools the customer may actually use
    log.info(
      { tenantId: ax.tenantId, ok: r.ok, code: r.code ?? "", listed: r.tools.length, offered: ax.siteTools.map((d) => d.name), hasSearch: ax.siteTools.some((d) => d.name === "commerce.search_products"), channel: ax.channelRef ?? "" },
      "Lượt khách của kênh: công cụ site cho khách",
    );
    ax.siteToolsListing = r.ok
      ? { state: "ok" }
      : isMcpPolicyCode(r.code)
        ? { state: "denied", code: r.code, ...(r.hint ? { hint: r.hint } : {}) }
        : { state: "failed", ...(r.code ? { code: r.code } : {}) };
  } catch (err) {
    ax.siteToolsListing = { state: "failed" };
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Lấy tool tri thức công khai của Guru lỗi - lượt khách dùng bản sao");
  }
}

/** Some action (write) site tool is in this turn's tool set - gates the L1-10 persona rule */
export function hasActionSiteTool(defs: readonly ToolDefinition[], siteTools: readonly SiteToolDescriptor[] | undefined): boolean {
  if (!siteTools?.length) return false;
  const actionKeys = new Set(siteTools.filter((d) => !d.readOnly).map(siteToolKey));
  return defs.some((d) => actionKeys.has(d.key) && d.group === "action");
}
