import { createLogger } from "../../shared/logger.js"; // [2026-10-17 09:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120: log lý do tool gửi thay vắng
import type { Tool } from "ai";
import type { AccountConfig } from "../../config/account-store.js";
import type { AgentProfile } from "../../config/agent-store.js";
import { TOOL_DEFINITIONS, TOOL_KEYS, type ToolContext, type ToolDefinition } from "./tool-catalog.js";
import { siteToolDefinitions } from "./site-tool-definitions.js";
import { mcpSiteAllowedForTenant, ownerModeAllowedForTenant, toolDecisionForTenant } from "./tenant-tool-policy.js";
import { guardQuotaAtCall } from "./quota-call-guard.js";
import { isOwnerSender } from "../owner-sender.js";
import { hasGroupSecretaryAccess } from "../group-secretary/group-access.js"; // [2026-10-19 09:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W1 — cổng group_tier
import type { ToolAxisScope } from "../turn-axis.js";
import { isAgentRole } from "../turn-role.js";
import { routeDeniedTools } from "../turn-router.js";
// [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — lượt job_due: không tool hẹn việc (job không đẻ job)
import { bizcityJobDueNativeAllowed } from "./job-due-tool-policy.js";
import { logLandingAvailability } from "./owner-tools/landing-diagnosis.js"; // [2026-10-18 Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B2: vì sao lượt chủ có / không có tool dựng trang
import { bizcityGateTool } from "../policy/understanding-gate.js"; // [2026-10-12 12:13 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B3

/**
 * Logic lọc + dựng tool cho 1 lượt agent. Hình dạng dữ liệu (type + catalog
 * `TOOL_DEFINITIONS`) nằm ở `tool-catalog.ts` - tách ra để file này không vượt
 * ngưỡng 200 dòng. Re-export lại để mọi nơi import từ "tool-registry.js" (hoặc
 * gián tiếp qua "index.js") như cũ, không phải sửa call site nào khác.
 */
export { TOOL_DEFINITIONS, TOOL_KEYS, type ToolContext, type ToolDefinition, type ToolGroup } from "./tool-catalog.js";

/**
 * Hai lớp cùng quyết định một tool có được cấp hay không.
 *
 * - `agent` khai NĂNG LỰC: agent này biết làm những việc gì.
 * - `account` áp CHÍNH SÁCH: nick Zalo này được phép làm gì.
 *
 * Cả hai đều lưu danh sách TẮT, và kết quả là phần KHÔNG bên nào tắt. Không bên
 * nào bật ngược lại được bên kia - nhờ vậy thêm một agent mới không bao giờ nới
 * rộng được quyền của một nick, kể cả khi agent đó được tạo cẩu thả.
 */
export type ToolScope = {
  // apify* để `available(scope)` của scrape_social_data quyết theo cấu hình
  // RIÊNG của agent - tool chỉ vào schema khi agent này có token + ít nhất 1 actor
  // PHASE-0.85 §Z1: khớp `ProviderScope["agent"]` (registry.ts) - `available()`
  // của tool media/Apify đi qua registry, cần đủ field kể cả field không tự
  // gate (vd `ttsFormat`) vì registry gộp chung 1 Pick cho cả 5 resolver.
  agent: Pick<
    AgentProfile,
    | "disabledTools"
    | "apifyToken"
    | "apifyActorFacebook"
    | "apifyActorTiktok"
    | "apifyActorYoutube"
    | "apifyActorShopee"
    | "ttsProvider"
    | "ttsBaseUrl"
    | "ttsModel"
    | "ttsVoice"
    | "ttsFormat"
    | "ttsApiKey"
    | "ttsVbeeAppId"
    | "musicProvider"
    | "musicModel"
    | "musicVoice"
    | "musicFormat"
    | "musicApiKey"
    | "videoModel"
    | "videoApiKey"
    | "sttBaseUrl"
    | "sttModel"
    | "sttApiKey"
    | "sttEnabled"
  >;
  account: Pick<AccountConfig, "disabledTools"> & Partial<Pick<AccountConfig, "tenantId">>;
};

/**
 * Bộ tool đưa vào lượt agent, đã bỏ tool agent tắt, tool account tắt trên
 * dashboard, và (với lượt theo lịch) tool có `runsInScheduledTurn: false`.
 * Tool bị tắt không xuất hiện trong schema -> model không biết nó tồn tại,
 * không tốn token mô tả, không thể bị prompt injection dụ gọi.
 */
export function buildAgentTools(ctx: ToolContext): Record<string, Tool> {
  const tools: Record<string, Tool> = {};
  const mergedOk = new Set<string>(); // [2026-11-13 08:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 7
  for (const def of listAvailableTools(
    { agent: ctx.agent, account: ctx.account },
    { isolated: ctx.isolated, axis: ctx.axis, noZalo: ctx.port.zalo === null, guruNotebooks: (ctx.guruNotebookIds?.length ?? 0) > 0, catalog: ctx.catalogPack === true, sender: turnSenderOf(ctx.account, ctx.message), ...(ctx.toolDrops ? { drops: ctx.toolDrops } : {}), mergedOk, askedText: ctx.message?.text ?? "" },
  )) {
    // S89-Q3: a tool the Hub flipped to quota_reached mid-turn refuses with the reset time (tenant numbers only)
    // S139-HB16: + per-customer-per-day (`per_thread_day`) for a CUSTOMER principal (owner / staff never limited)
    const built = guardQuotaAtCall(def.key, def.label, (CORE_NEW_HOSTS.has(def.key) ? def.build({ ...ctx, coreMergedOk: mergedOk }) : def.build(ctx)), ctx.account.tenantId ?? 0, ctx.agent, callPrincipalOf(ctx));
    // [2026-10-24 12:48 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B8 — a "journal" tool writes (book_record…) ⇒ simulated like an action tool
    const runnable = ctx.simulate && (def.group !== "read" || SIMULATED_READS.has(def.key))
      ? simulateTool(def.key, built, ctx.simulate)
      : built;
    // [2026-10-12 12:13 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B3 — cổng độ hiểu ngoài cùng: tool có `need` (policy Guru / _meta.bizcity.need) chấm trước khi chạy
    tools[def.key] = bizcityGateTool(def.key, runnable, ctx);
  }
  return tools;
}

/** S139-HB16: role from the turn axis; owner UID or owner/staff role ⇒ not a customer; otherwise customer */
export function callPrincipalOf(ctx: Pick<ToolContext, "axis" | "account" | "message">): { accountId: string; threadId: string; customer: boolean } | undefined {
  const threadId = ctx.message?.threadId;
  if (!threadId) return undefined;
  // the owner UID is never a "customer" even in a group (where the turn role falls back to customer, D-TAA-5)
  const customer = !isOwnerSender(ctx.account.ownerUserId, ctx.message.senderId) && (ctx.axis?.role ? ctx.axis.role === "customer" : true);
  return { accountId: ctx.account.id, threadId, customer };
}

/** Tool nhóm "read" nhưng gọi thẳng API Zalo - trong lượt thử cũng giả lập (không có phiên Zalo thật). */
const SIMULATED_READS = new Set(["get_group_info", "list_pending_group_members"]);

/** OB-7: giữ nguyên mô tả + schema (model thấy y như lượt thật), chỉ thay phần thực thi. */
function simulateTool(key: string, tool: Tool, sim: NonNullable<ToolContext["simulate"]>): Tool {
  return {
    ...tool,
    execute: async (input: unknown) => {
      sim.record(key, input);
      return `[chạy thử] ${key}: đã giả lập thành công, không thực thi thật.`;
    },
  } as Tool;
}

/**
 * Tool agent THỰC SỰ nhận được trong lượt này. Dùng chung bộ lọc với
 * `buildAgentTools` (chính nó gọi hàm này) vì system prompt cũng cần danh sách
 * để trả lời câu "bạn làm được gì" - hai nơi tự lọc riêng là sớm muộn cũng
 * lệch, và lệch nghĩa là bot hứa một tool mà model không hề nhận được.
 *
 * Nhận nguyên cụm `scope` thay vì hai tham số rời: thêm lớp lọc mới sau này chỉ
 * phải sửa type, không phải sờ lại từng call site. Và để cụm là BẮT BUỘC (không
 * optional) nên quên truyền `agent` là lỗi biên dịch, không phải lỗi âm thầm
 * cấp thừa tool.
 *
 * `context.isolated` mặc định false: CẢ `buildAgentTools` LẪN `buildSystemPrompt`
 * (persona-prompt.ts) đều truyền `isolated` THẬT xuống đây - lượt theo lịch
 * (isolated:true) phải thấy ĐÚNG danh sách tool đã lọc ở CẢ 2 nơi, không chỉ
 * ở schema gửi model. Lệch nhau nghĩa là persona hứa 1 tool mà model không hề
 * nhận được (đúng lỗi persona-prompt.test.ts đang canh bằng bất biến riêng).
 */
/** Người gửi của lượt, theo đúng điều kiện của owner-action-gate / cross-thread-gate */
/** PHASE-0.124: `groupAccess` = chủ, hoặc người được giao của nhóm này (trong nhóm) / của ít nhất một nhóm (chat riêng) — cổng `group_tier` */
export type TurnSender = { isOwner: boolean; isGroup: boolean; groupAccess?: boolean };

export function turnSenderOf(
  account: { ownerUserId?: string; id?: string; ownerAgent?: AccountConfig["ownerAgent"] },
  message: { senderId?: string; isGroup?: boolean; threadId?: string } | undefined,
): TurnSender | undefined {
  if (!message) return undefined;
  const isOwner = isOwnerSender(account.ownerUserId, message.senderId);
  const groupAccess = isOwner || hasGroupSecretaryAccess({ id: account.id ?? "", ownerUserId: account.ownerUserId ?? "", ownerAgent: account.ownerAgent ?? null }, message);
  return { isOwner, isGroup: message.isGroup === true, groupAccess };
}

import { capKeys, flowOfTurn, roleDomains, scopeVerdict, toolScopeOn } from "./tool-scope.js";
import { editImageText, isCreateImageRequest } from "../image-flow.js"; // [2026-11-17 08:39 PM Johnny Chu - Chu Hoàng Anh] asked tool survives the cap
import { CORE_MERGED, CORE_NEW_HOSTS, coreToolsetOn } from "./core-toolset.js";
import { contextOfTurn, ctxEntry } from "./tool-context.js"; // [2026-11-13 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-14 B2 // [2026-11-13 12:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 (D001-3)
import { siteToolDomain } from "./tool-scope-site.js"; // [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B10 // [2026-10-26 11:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B8

const log = createLogger("tool-registry");

const NATIVE_KEYS: ReadonlySet<string> = new Set(TOOL_KEYS);

export function listAvailableTools(
  scope: ToolScope,
  context: { isolated?: boolean; axis?: ToolAxisScope; noZalo?: boolean; guruNotebooks?: boolean; catalog?: boolean; sender?: TurnSender; /** PHASE-0.127 S127-B3: collects why each tool was left out */ drops?: ToolDrop[]; /** PHASE-001 S001-9: filled with the merged old tools that still pass every gate */ mergedOk?: Set<string>; /** [2026-11-17 08:39 PM Johnny Chu - Chu Hoàng Anh] the turn's text: the tool it asks for survives the cap */ askedText?: string } = {},
): ToolDefinition[] {
  // Gộp hai danh sách TẮT thành một tập: tool nằm trong tập là bị loại, bất kể
  // bên nào tắt nó. Đây chính là phép giao của hai tập BẬT, viết theo chiều
  // danh sách tắt cho khớp cách lưu ở DB.
  // [2026-10-12 12:09 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B6 (D100-18) — + `policy.guru_tools_off` (tắt ở cấp Guru). Ba lớp đều là danh sách TẮT nên
  // "tắt ở số thắng Guru" giữ nguyên: số luôn tắt thêm được, không lớp nào bật lại được tool lớp khác đã tắt.
  // (Guru-level disabled tools ALSO already arrive as the bundle's `tools_disabled` ⇒ agent.disabledTools; this adds the profile copy.)
  const disabled = new Set([...scope.agent.disabledTools, ...scope.account.disabledTools, ...(context.axis?.policy?.guruToolsOff ?? [])]);
  // PHASE-0.88 L1-1: tool MCP của website cho đúng người của lượt (chỉ lượt chủ/nhân sự mới có `siteTools`) - đi qua
  // CÙNG mọi cổng bên dưới; key trùng tool gốc của cell thì bỏ (site-tool-definitions.ts)
  const defs = context.axis?.siteTools?.length ? [...TOOL_DEFINITIONS, ...siteToolDefinitions(context.axis.siteTools, NATIVE_KEYS)] : TOOL_DEFINITIONS;
  // PHASE-0.89 S89-B1: a vertical recipe lists the ONLY tools of its turn (site MCP tools included - they are not in the list)
  const only = context.axis?.vertical?.allow;
  // PHASE-0.89 S89-R3: a confident pure-chat route drops the heavy tool groups (never adds a tool)
  const routeDenied = new Set(routeDeniedTools(context.axis?.route));
  // [2026-10-26 11:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B8 (D141-2/5) — cổng `scope`: luồng của lượt (adapter/trục quyết) × bề mặt × vai Guru ⇒ lĩnh vực. Không axis (trang Tools, test cũ) ⇒ không áp.
  const scopeFlow = context.axis && toolScopeOn() ? flowOfTurn({ role: context.axis.role, surface: context.axis.surface, isGroup: context.sender?.isGroup === true, jobDue: !!context.axis.jobDue, quest: !!context.axis.quest }) : null;
  // [2026-11-13 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-14 B2 — ngữ cảnh lượt (Zalo chủ · Zalo khách · Zalo nhóm · kênh khác khách) cho mục tắt có tiền tố; tính cả khi TOOL_SCOPE=off
  const turnCtx = context.axis ? contextOfTurn({ surface: context.axis.surface, flow: flowOfTurn({ role: context.axis.role, surface: context.axis.surface, isGroup: context.sender?.isGroup === true, jobDue: !!context.axis.jobDue, quest: !!context.axis.quest }) }) : null;
  const scopeDomains = scopeFlow === "owner_chat" ? roleDomains(context.axis?.guruDomains ?? context.axis?.policy?.guruDomains, null) : null;
  // [2026-11-13 08:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 7 — tool gộp tên mới chỉ có khi ≥ 1 tool cũ của nó qua ĐỦ cổng (quyền chỉ bớt); tính một lần mỗi lượt
  const coreOn = coreToolsetOn() && !context.axis?.quest;
  let mergedOk: Set<string> = new Set();
  const whyDropped = (def: ToolDefinition, skipCore = false): ToolDropGate | null => {
    if (disabled.has(def.key)) return "deny";
    if (turnCtx && disabled.has(ctxEntry(turnCtx, def.key))) return "deny_ctx"; // [2026-11-13 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-14 B2 — tắt riêng ở ngữ cảnh này (trang Tools theo phạm vi)
    if (CORE_NEW_HOSTS.has(def.key) && (!coreOn || ![...CORE_MERGED].some(([cu, host]) => host === def.key && mergedOk.has(cu)))) return "core";
    // [2026-11-13 12:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 (D001-3) — tool đã gộp (vd search_* ⇒ web_search(source)) vắng khỏi schema + persona; bước việc nền giữ lát tool riêng
    if (!skipCore && coreOn && CORE_MERGED.has(def.key)) return "core";
    if (scopeFlow && NATIVE_KEYS.has(def.key) && scopeVerdict(def.key, { flow: scopeFlow, surface: context.axis?.surface, allowedDomains: scopeDomains })) return "scope";
    // [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B10 — site MCP tool of a KNOWN domain outside the Guru role of an owner turn (unknown domain ⇒ kept, as before)
    if (scopeFlow === "owner_chat" && scopeDomains && !NATIVE_KEYS.has(def.key)) {
      const d = siteToolDomain(def.key);
      if (d && !scopeDomains.has(d)) return "scope";
    }
    if (only && !only.includes(def.key)) return "allow_vertical";
    if (routeDenied.has(def.key)) return "route";
    // [2026-10-12 10:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B5 — Cell Chat: tool chỉ có nghĩa trong Zalo thật (đọc thread chéo, poll, quản trị nhóm, thu hồi) vắng khỏi schema VÀ persona (cùng bộ lọc)
    // [2026-10-18 08:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-MX / Q117-MX-1 — the person's own switches (Connector matrix)
    if (context.axis?.personToolsOff?.includes(def.key)) return "person_off";
    if (context.axis?.toolsOff?.includes(def.key)) return "person_off";
    // [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — lượt job_due: tool gốc hẹn việc/nhắc vắng (tool website tự quyết ở site-tool-definitions.ts theo tên chuẩn)
    if (context.axis?.jobDue && NATIVE_KEYS.has(def.key) && !bizcityJobDueNativeAllowed(def.key)) return "job_due";
    // [2026-10-20 12:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1 — lượt bước của việc nền: CHỈ tool của bước (agent = nhóm tool + model + trần, không registry riêng)
    if (context.axis?.quest && !context.axis.quest.allow.includes(def.key)) return "quest_allow";
    // PHASE-0.87 BC-7: lượt không có phiên Zalo (web) ⇒ không có tool tác động lên nền tảng Zalo
    if (context.noZalo && def.platform === "zalo") return "no_zalo";
    // PHASE-0.87: tool chỉ-chủ vắng khỏi schema khi người gửi không phải UID chủ (hoặc owner_dm mà đang ở nhóm).
    // Không có `sender` (trang Tools, test cũ) ⇒ giữ như trước.
    // [2026-10-19 09:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W1 — group_tier: chủ ở mọi nơi, người được giao (bậc 2) của nhóm; khách không thấy tool
    if (def.ownerGate === "group_tier" && context.sender) {
      if (!context.sender.groupAccess) return "owner_gate";
    } else if (def.ownerGate && context.sender) {
      if (!context.sender.isOwner) return "owner_gate";
      if (def.ownerGate === "owner_dm" && context.sender.isGroup) return "owner_gate";
    }
    // PHASE-0.87 BC-16: cổng theo ngữ cảnh lượt (vd notebook_search: mine khi có mode notebook, shop khi Guru có notebook tại cell)
    if (def.turnAvailable && !def.turnAvailable({ axis: context.axis, guruNotebooks: context.guruNotebooks === true, tenantId: scope.account.tenantId ?? 0, catalog: context.catalog === true })) return "turn";
    // PHASE-0.87: tool của khối Owner Agent chỉ có trong lượt CHỦ và đúng mode site cấp (cell không tính quyền)
    if (def.mode) {
      const ax = context.axis;
      if (!ax || !isAgentRole(ax.role) || !ax.modes.includes(def.mode)) return "mode";
      // W2-8: nhân sự chỉ có tool theo mode của chính họ; tool chỉ-chủ (ownerOnly) không bao giờ vào lượt staff
      if (def.ownerOnly && ax.role !== "owner") return "mode";
      if (def.axisAvailable && !def.axisAvailable(ax)) return "mode";
      // BC-4: gói của tenant loại mode này (snapshot `owner_agent.<mode>.allowed:false`) ⇒ tool vắng
      if (!ownerModeAllowedForTenant(def.mode, scope.account.tenantId ?? 0)) return "mode";
    }
    // Lớp thứ BA cho account của tenant (PHASE-0.85 §Z2, thay lớp cứng của 0.80):
    // cổng capability theo gói (snapshot C85-1) + nhà cung cấp nền tảng đã cấu
    // hình chưa (registry Z1) - xem tenant-tool-policy.ts
    if (!toolDecisionForTenant(def.key, scope.account.tenantId ?? 0, scope.agent).ok) return "plan";
    // PHASE-0.89 S89-C2: the site-MCP tool group is one capability `mcp_site` (a tool that is not a cell-native key is a site tool)
    if (!NATIVE_KEYS.has(def.key) && !mcpSiteAllowedForTenant(scope.account.tenantId ?? 0)) return "mcp_site";
    if (context.isolated && def.runsInScheduledTurn === false) return "isolated";
    // Kiểm mỗi lượt: cấu hình từ dashboard ăn ngay không cần restart. Truyền
    // `scope` để tool có cấu hình RIÊNG theo agent (vd Apify) tự quyết được -
    // tool global (sidecar, vẽ ảnh) bỏ qua tham số này.
    return !def.available || def.available(scope) ? null : "available";
  };
  // [2026-10-18 Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B2: một dòng mỗi lượt chủ/nhân sự (chống lặp 60 giây) — ca "bot hứa dựng trang rồi im" không để lại dấu vết nào
  logLandingAvailability(log, { axis: context.axis, disabled: disabled.has("create_landing_page"), tenantModeAllowed: ownerModeAllowedForTenant("content", scope.account.tenantId ?? 0) }, scope.account.tenantId ?? 0);
  if (coreOn) mergedOk = new Set(defs.filter((d) => CORE_MERGED.has(d.key) && whyDropped(d, true) === null).map((d) => d.key));
  if (context.mergedOk) for (const k of mergedOk) context.mergedOk.add(k);
  const passed = defs.filter((def) => {
    const why = whyDropped(def);
    // [2026-10-17 09:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — tool bị gạt khỏi schema thì trước đây KHÔNG để lại dấu vết: model không có tool nên tự kể đã tìm/đã gửi (ca 21:00–21:36).
    // Một dòng cho tool dò `find_recipient` nói thẳng vì sao nó vắng; xoá khi gửi thay đã chạy ổn định.
    if (why && def.key === "find_recipient") log.info({ tool: def.key, why, tenantId: scope.account.tenantId, isOwner: context.sender?.isOwner, isGroup: context.sender?.isGroup }, "Tool gửi thay vắng khỏi schema");
    if (why && context.drops && context.drops.length < 400) context.drops.push({ key: def.key, gate: why, native: NATIVE_KEYS.has(def.key) });
    return why === null;
  });
  // [2026-10-26 11:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B8 (D141-6) — trần tool của luồng care / group (owner_chat do vòng A/B/C của toolset giữ ≤ 16): giữ tool ưu tiên, tool site MCP, rồi phần còn lại
  if (scopeFlow && (scopeFlow === "care" || scopeFlow === "group")) {
    // [2026-11-17 08:39 PM Johnny Chu - Chu Hoàng Anh] the tool the message asks for survives the cap (case: "tạo ảnh …" in a group lost create_image to 16 other tools)
    const askedText = context.askedText ?? "";
    const asked = new Set<string>(isCreateImageRequest(askedText) || editImageText(askedText) !== null ? ["create_image"] : []);
    const { keep, dropped } = capKeys(passed.map((d) => d.key), scopeFlow, (k) => NATIVE_KEYS.has(k), asked);
    if (dropped.length) {
      const gone = new Set(dropped);
      if (context.drops) for (const k of dropped) if (context.drops.length < 400) context.drops.push({ key: k, gate: "cap", native: NATIVE_KEYS.has(k) });
      return passed.filter((d) => !gone.has(d.key) && keep.includes(d.key));
    }
  }
  return passed;
}

// [2026-10-21 09:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B3 (G127-12) — vì sao một tool vắng khỏi lượt: MỘT mã cổng cho mỗi lần loại (13 cổng của listAvailableTools).
// Người gọi muốn biết thì đưa mảng `drops`; `summarizeToolDrops` gộp theo cổng cho `agent_turns.meta.tool_drops` (không liệt kê tool MCP ẩn của site).
export const TOOL_DROP_GATES = ["deny", "allow_vertical", "route", "person_off", "job_due", "quest_allow", "no_zalo", "owner_gate", "turn", "mode", "plan", "mcp_site", "isolated", "available", "scope", "cap", "core", "deny_ctx"] as const; // [2026-11-13 12:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 (D001-3) — "core": gộp vào tool lõi (CORE_TOOLSET=on)
export type ToolDropGate = (typeof TOOL_DROP_GATES)[number];
export type ToolDrop = { key: string; gate: ToolDropGate; native: boolean };

/** drops ⇒ one row per gate: how many tools it removed + up to 5 NATIVE tool names (site tools are counted, never named) */
export function summarizeToolDrops(drops: readonly ToolDrop[]): { gate: ToolDropGate; n: number; keys: string[] }[] {
  const by = new Map<ToolDropGate, { n: number; keys: string[] }>();
  for (const d of drops) {
    const b = by.get(d.gate) ?? { n: 0, keys: [] };
    b.n += 1;
    if (d.native && b.keys.length < 5 && !b.keys.includes(d.key)) b.keys.push(d.key);
    by.set(d.gate, b);
  }
  return TOOL_DROP_GATES.filter((g) => by.has(g)).map((g) => ({ gate: g, ...by.get(g)! }));
}
