// @axis twin-agent-axis@1 block owner_agent
import { takeTurnCall, type MaskedArgs } from "../brain-core/mcp/mcp-call-log.js"; // [2026-10-12 12:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P26
import type { AgentMode } from "../config/owner-agent-block.js";
import type { SiteToolDescriptor } from "../brain-core/mcp/site-tools.js";
import type { AutomationScenarioItem } from "../brain-core/packs/pack-items.js";
import type { TurnBlock, TurnRole, TurnSurface } from "./turn-role.js";
import type { ActiveVertical } from "./verticals/registry.js";
import type { TurnRoute } from "./turn-router.js";
import type { BizCityConsultItem } from "./consult/consult-result.js";
import type { SkillPlan, SkillSourceGuard } from "../skills/skill-plan.js"; // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B4/B5

/**
 * PHASE-0.87 - the axis facts of ONE turn, built by the surface adapter (Zalo: `message-turn-processor.ts` from
 * `resolveTurnRole`) and handed to `runAgentTurn`, which only uses them to pick blocks: owner overlay + owner tools
 * of the allowed modes. The same object collects the evidence the adapter writes into the trace and turn-complete
 * (`packsRead`, `captured`). Never contains a raw UID; `userHash` never reaches the model or a log line.
 */
/** W6-23: tokens a deferred job (the file built after the answer) spent — added to the turn row after the flush */
export type DeferredUsage = { inputTokens: number; outputTokens: number; costUsd: number | null };

export type TurnAxis = {
  /** [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-L1/B11 — lĩnh vực công cụ của vai Guru đang phục vụ lượt (policy `guru_domains` ⇒ hồ sơ `scope.domains` ⇒ bảng vai); vắng ⇒ không cắt */
  guruDomains?: string[];
  surface: TurnSurface;
  role: TurnRole;
  modes: AgentMode[];
  blocks: TurnBlock[];
  /** principal of an owner turn ("" for customer) */
  userHash: string;
  /** S97-L1 (R-NB-5): WP caps of the principal the turn runs as, projected by the site; undefined ⇒ no cap filtering at the cell (site still refuses at run time) */
  caps?: string[];
  traceId: string;
  tenantId: number;
  accountId: string;
  capture: { files: boolean; remember: boolean };
  /** set by BC-13 when files of this batch were queued for the notebook - told to the model as one line */
  captureNote?: string;
  // [2026-10-18 Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — chủ CHỈ gửi tệp (không gõ chữ nào) và tệp đã vào hộp thư lưu: cell tự trả lời cố định, KHÔNG gọi model (model đọc lại lịch sử và làm lại các việc cũ, ca thật: gửi lại báo cáo thu chi)
  /** [2026-11-22 03:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-L2 (Q153-L1) — a link-only message of the owner / staff: the cell's own sentence (the question, or "đã nhận link"), no model call */
  linkReply?: string;
  captureAck?: { names: string[]; notebook: string; /** [2026-10-27 09:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B6 — photos of the same batch + messages the batcher cap dropped */ images?: number; overflow?: number };
  /** [2026-10-18 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3 — set while a meeting is open in this chat (what was gathered so far) - told to the model as one line */
  meetingNote?: string;
  /** [2026-10-25 01:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.136 S136-S3b — the owner / staff put this 1-1 chat in "xem như khách" view (turn-view.ts): the number's Guru answers; site reads send context_scope.view */
  view?: import("./turn-view.js").TurnView;
  /** [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] doc 82 §13 FV-4 — lịch sử phiên bản của file đang làm (v1 → vn) + luật giữ chỗ đã sửa; một khối hệ thống */
  fileHistoryNote?: string;
  /**
   * PHASE-0.89 S89-B5 (twin-agent-turn@1.4 `focus.notebook_id`): the web user asked inside ONE of their notebooks (Ask Brain).
   * Owner/staff only. `notebook_search` scope mine then reads that notebook alone (site `knowledge.search` notebook_ids,
   * which the site intersects with the person's own notebooks) and the model is told so in one line.
   */
  focusNotebookId?: number;
  /** [2026-10-27 08:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.143 S143-B1 (twin-agent-turn@1.7 focus.*): the sources the person ticked, the KG switch (false ⇒ no graph evidence), the @Guru picked */
  focusSourceIds?: number[];
  useKg?: boolean;
  targetGuruId?: number;
  /** PHASE-0.143 S143-B2: the GraphRAG evidence of the focused notebook (site brain.graph_ask) and the prompt block made from it */
  graphEvidence?: import("./notebook-graph.js").GraphEvidence;
  evidenceNote?: string;
  /** PHASE-0.89 S89-Q1: the Guru notebooks held at the cell for this turn (set by runAgentTurn) - the probe counts hits in them */
  guruNotebookIds?: number[];
  /**
   * PHASE-0.91 R-AP-6 (doc 92 G-C): the knowledge tools the Guru of this channel opened to customers (`scope.customer_tools`,
   * set by runAgentTurn). Any role reads the Guru's public notebooks through principal `guru:public` with these; empty ⇒ local copy.
   */
  customerTools?: string[];
  /**
   * [2026-10-06 09:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-2 — user_hash (64 hex, `bizcityGuestHash`) of the CUSTOMER of a Zalo 1-1 turn, set by the adapter.
   * Rides only on guru:public calls (header x-bizcity-guest-hash) so the site returns the result to THAT person; never logged.
   */
  guestHash?: string;
  /** [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-1: "<platform>:<page id>" of a chat-channel customer turn (Messenger); rides on guru:public calls so the site picks that page's Guru. Not sensitive */
  channelRef?: string;
  /** [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-3b: platform uid (psid) of the customer of a chat-channel turn; rides as x-bizcity-customer so the site matches it with the identity on the customer's orders */
  channelCustomerUid?: string;
  /** [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-3b: the payment message the runner sends after the text answer (filled by send_order_payment, from the SITE's order.pay_info) */
  outboundPayment?: import("../channel-hook/fb-graph.js").ChannelPayment;
  /** PHASE-0.89 S89-Q4: `notebook_search` calls made in this turn per scope (collector) - one each unless the person asks for more */
  notebookSearchCalls?: Partial<Record<"mine" | "shop", number>>;
  /** [2026-10-12 10:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B5: tool keys left out of THIS turn (Cell Chat: the Zalo tools that only make sense inside Zalo — cross-thread read, polls, group admin, undo) */
  toolsOff?: readonly string[];
  /** [2026-10-12 10:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B3: the turn was typed in Cell Chat (TwinChat) and mirrors the owner's Zalo 1-1 turn */
  via?: "cell_chat";
  /**
   * [2026-10-13 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.106 S106-B2/B6 — Cell Chat only. `baseSummary`: the summary of the person's MAIN thread
   * (Zalo 1-1), read-only background for a session thread of their own; `preferTool`: the quick-create button the person pressed (a soft hint, never forced).
   */
  cellChat?: { baseSummary?: string; preferTool?: string; preferLabel?: string };
  /** message the turn answers (anchors idempotency of `notebook_remember`) */
  anchorMsgId: string;
  /**
   * [2026-10-07 11:49 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-B6 — gói `automation` của lượt (đã lọc vai ở readPack) để tool policy
   * từ chối `automation_run_scenario` trên kịch bản `status: not_configured` TRƯỚC khi gọi site (D94-10). Vắng ⇒ site gác như cũ.
   */
  automationItems?: readonly AutomationScenarioItem[];
  /** R-AF-12: the longest-recent plain-text article the model wrote just before a tool call (>= 300 words); `@draft` in a scenario input is filled from it */
  draftText?: string;
  /** collectors (mutated by tools during the turn) */
  packsRead: { kind: string; version: string; as_of: string }[];
  captured: number;
  rememberCalls: number;
  /**
   * PHASE-0.88 L1-1 (@mcp bizcity-mcp-standard@1 cell-client): the site's MCP tools this principal may use, listed once
   * at the start of an owner/staff turn (`attachSiteTools`). Absent/empty ⇒ no dynamic tool, canonical tools use packs.
   * On a customer turn (PHASE-0.91 G-C) only the Guru-public knowledge tools listed with principal `guru:public`.
   */
  siteTools?: SiteToolDescriptor[];
  /**
   * R-MCP-OAUTH-ID §0b.5 / R-TAA-5 v1.4: how that listing went - `ok` (the site answered: a canonical tool missing from
   * it is NOT available to this person, no pack), `failed` (site could not answer: packs serve as fallback), `denied`
   * (the site refused the principal with a policy code: no pack either). Absent ⇒ never listed (see `siteListingOf`).
   */
  siteToolsListing?: SiteToolsListing;
  /**
   * PHASE-0.89 S89-B1 (brain-vertical@1): the recipe of the vertical brain mode this turn runs in (set by the adapter from
   * `resolveVertical`, never from the model). Narrows the tool schema, adds an instruction, limits `web_search`, closes with a disclaimer.
   */
  vertical?: ActiveVertical;
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B4/B5 — skill ghim của lượt (K1): nguồn chặn cứng/ưu tiên, thời hạn, link người dùng tự gửi; web_search/web_fetch/create_excel_file đọc
  skillPinned?: SkillSourceGuard;
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B6 — kế hoạch đầy đủ của skill ghim (request_harness giao kèm cho việc nền)
  skillPlan?: SkillPlan;
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B7 — tên skill đã duyệt của lượt (từ gói) — schedule_task kiểm `skill` trong danh sách này
  skillNames?: string[];
  /** [2026-11-23 06:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K3 — "Lời dặn của chủ" of this turn (always-skills that fit its channel + role, inside the budget); the prompt puts it above the Guru */
  standingSection?: string;
  /** PHASE-0.89 S89-R2 (turn-route@1): set ONLY in router mode `on` with a confident route; absent = behave as without a router */
  route?: TurnRoute;
  /** PHASE-0.88: one row per MCP tools/call of the turn (canonical tool name) - trace `mcp_calls`, never args/body */
  mcpCalls?: McpCallTrace[];
  /** [2026-11-22 08:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-L4 — web pages of the Kho this turn READ (vault.get); code appends their "Nguồn:" lines to the answer */
  webSources?: import("../link-learn/web-cite.js").WebSource[];
  /** PHASE-0.90 (R-CONTACT-ID): ContactOut of the turn - hashes only, set by the adapter */
  contact?: import("../brain-core/trace/turn-meta.js").ContactOutTrace;
  /**
   * PHASE-0.90 S90-W3: the person of an owner/staff turn as the site projected it (bundle `person_id`) - INTERNAL ONLY:
   * used to read the person's memory across channels; never traced, never sent in a frame (only `contact.person_ref`).
   */
  personId?: string;
  /**
   * [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — lượt nội bộ của chủ do thư `job_due` mở (doc 70 §7). Có mặt ⇒ không tool nào hẹn việc mới ("job không đẻ job");
   * `automation_run_scenario` chỉ khi có `publishScenario`, đúng slug đó, tối đa MỘT lần, không hỏi xác nhận (chủ đã uỷ quyền lúc đặt lịch).
   * `scenarioRuns` là bộ đếm (tool tăng). Vắng = mọi lượt khác, không đổi gì.
   */
  jobDue?: BizCityJobDueTurn;
  /**
   * [2026-10-20 12:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1 — lượt nội bộ của MỘT BƯỚC trong việc nền (plan@1 → job-contract@1.1.0). Có mặt ⇒ chỉ tool trong `allow` (mã ép ở tool-registry),
   * không luồng tự bắt chữ (hợp đồng, gửi thay, vẽ ảnh nhanh, phiên bản), không bộ chọn tool / lớp ý định. Vắng = mọi lượt khác.
   */
  quest?: BizCityQuestStep;
  /**
   * [2026-10-21 11:11 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.7 C2 (Q125-13) — a NORMAL chat turn while a background job is open in this chat: the job's
   * file families are locked (the file tools refuse to write a new version of them — only the job fixes its own files) and the turn knows the job exists.
   */
  questLock?: { jobId: string; goal: string; families: string[] };
  /**
   * [2026-10-24 12:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-20 (owner 12:3x: "câu trả lời như hình ảnh, rồi sau đó mới là gửi file Excel") — set (an empty array) by the Zalo
   * turn: a file a tool makes during the turn is QUEUED here and sent right AFTER the reply (flushDeferredFiles). Absent (background job steps, web / Cell Chat) ⇒ sent at once as before.
   */
  deferredFiles?: (() => Promise<void | DeferredUsage>)[];
  /**
   * [2026-10-09 03:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G4b — luật bác sĩ của Guru (profile `consult`, doc 25 §1.5): mặc định {enabled:true, minScore:60}, kẹp 40–90.
   * Vắng = lượt không có Guru (giữ luật persona cũ).
   */
  consult?: BizCityConsultTurn;
  /** [2026-10-09 03:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-F2b — phạm vi danh mục Woo của Guru (`scope.product_cat_ids`, D95-20); [] = mọi danh mục; chỉ áp cho lượt KHÁCH */
  productCatIds?: number[];
  /**
   * [2026-10-09 03:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G2/B4 — món ĐÃ CHỌN từ consult-result của lượt này (commerce.search_products điền, collector).
   * `send_product_card` chỉ nhận ref có ở đây (chống chèn link). Không bao giờ vào trace.
   */
  consultItems?: BizCityConsultItem[];
  /** [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-2: cards a chat channel (Messenger) sends AFTER the text answer; filled by `send_channel_card`, read by the channel runner */
  outboundCards?: import("../channel-hook/fb-graph.js").ChannelCard[];
  /** [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.98 S98-M1 (media-out@1) — URL ảnh https mà tool website trả về TRONG lượt này; `send_site_media` chỉ gửi URL có ở đây. Không vào trace. */
  siteMedia?: import("./tools/site-media.js").SiteMediaItem[];
  /** [2026-10-09 04:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-CU2 — `meta.consult` của lượt (collector, lần tìm cuối; send_product_card nâng lên bước 5). Không UID, không câu chữ. */
  consultTrace?: import("../brain-core/trace/turn-meta.js").ConsultMetaTrace;
  /** [2026-10-12 12:09 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B2 — brain-policy@1 của Guru (GuruTurn.policy); vắng = không cổng hỏi theo gói, không tắt cấp Guru */
  policy?: import("./policy/brain-policy.js").BrainPolicyTurn;
  /** [2026-10-12 12:09 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B3 — lần chấm độ hiểu cuối của lượt (collector ⇒ meta.consult.understanding). Không giá trị need. */
  understanding?: import("../brain-core/trace/turn-meta.js").UnderstandingTrace;
  /** [2026-10-12 12:09 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B8 — số lần journal_note của lượt (≤ 1 mỗi tệp; khoá idempotency) */
  journalNotes?: number;
  /** [2026-10-18 08:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-MX / Q117-MX-1 — tool keys the principal (owner / staff) switched off in the Connector matrix (role + person); only subtracts */
  personToolsOff?: readonly string[];
};

/** [2026-10-09 03:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G4b — tư vấn của lượt (GuruTurn.consult) */
export type BizCityConsultTurn = { enabled: boolean; minScore: number };

/** [2026-10-20 12:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1 — ràng buộc của lượt bước (xem `TurnAxis.quest`) */
/** `role` ([2026-10-21 12:13 PM Johnny Chu - Chu Hoàng Anh] R-PROMPT-CHAIN PC-2): the role of the link (research · document · media · post · compose · other) — its system prompt and output criteria */
export type BizCityQuestStep = { jobId: string; stepId: string; allow: readonly string[]; role?: string; /** [2026-10-22 04:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 doc 64 G-1: the step's agent-task@1 <gioi_han max_tool_calls> — the ReAct loop stops there */ maxSteps?: number; /** [2026-10-22 11:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-B5: the step's token cap (sum of the turn's calls), from the job budget minus the reserve of the steps after it */ tokenCap?: number };

/** [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — ràng buộc của lượt job_due (xem `TurnAxis.jobDue`) */
export type BizCityJobDueTurn = { publishScenario: string | null; scenarioRuns: number; runId: string; eventId: number; workflowId?: number; /** S102-B7: skill ghim theo tên của lịch chạy skill */ skill?: string }; // [2026-10-10 12:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-W13 — + workflowId (dòng neo của site)

// [2026-10-12 12:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P26 — + masked args and result summary (items/bytes/code/as_of), merged from the RAM call log; never the body
export type McpCallTrace = { tool: string; ms: number; ok: boolean; degraded: boolean; args?: MaskedArgs; items?: number; bytes?: number; code?: string; as_of?: string };

export type SiteToolsListing = { state: "ok" | "failed" | "denied"; code?: string; hint?: string };

/** PHASE-0.88: record one MCP call (or its pack fallback) in the turn evidence */
export function recordMcpCall(axis: TurnAxis | undefined, c: McpCallTrace): void {
  if (!axis) return;
  const e = c.args ? null : takeTurnCall(axis.tenantId, axis.accountId, axis.traceId, c.tool);
  const row: McpCallTrace = e
    ? { ...c, args: e.args, bytes: e.result.bytes, ...(e.result.items !== undefined ? { items: e.result.items } : {}), ...(e.result.code ? { code: e.result.code } : {}), ...(e.result.as_of ? { as_of: e.result.as_of } : {}) }
    : c;
  (axis.mcpCalls ??= []).push(row);
  // [2026-10-13 01:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B14 — mỗi lời gọi tool MCP của site = một hàng sổ `tool_kind = mcp` (nền, không chặn lượt).
  // Import động: turn-axis được mọi tool nạp, tool-usage kéo hub-sink + db - tránh vòng import.
  const index = axis.mcpCalls.length - 1;
  void import("../brain-core/usage/tool-usage.js")
    .then((m) => m.recordMcpToolLedger({ tenantId: axis.tenantId, accountId: axis.accountId, traceId: axis.traceId, index, tool: c.tool, ok: c.ok, degraded: c.degraded }))
    .catch(() => undefined);
}

/** The part of the axis the tool filter needs (no collectors, no principal) */
export type ToolAxisScope = Pick<TurnAxis, "role" | "modes" | "capture"> & Partial<Pick<TurnAxis, "guruDomains" | "surface" | "siteTools" | "siteToolsListing" | "vertical" | "route" | "customerTools" | "jobDue" | "quest" | "consult" | "policy" | "toolsOff" | "personToolsOff" | "siteMedia">>; // + siteMedia (PHASE-0.145 S145-G5) // [2026-10-12 12:09 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B6 — + policy (guru_tools_off) · [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — + jobDue · [2026-10-09 03:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G3 — + consult

export function recordPackRead(axis: TurnAxis | undefined, p: { kind: string; version: string; as_of: string }): void {
  if (!axis) return;
  if (!axis.packsRead.some((x) => x.kind === p.kind && x.version === p.version)) axis.packsRead.push(p);
}
