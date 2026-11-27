/**
 * Hợp đồng `zalo-hub-bridge/1.0` §5.3 - MỘT route Hub (`/zalo-personal-bridge/inbound`),
 * nhiều `event`. Hình dạng `inbound_forward` chép từ `wpSink.ts:160–200` của
 * zca-bridge (parity), các event khác là 🆕 của PHASE-0.80. Fixture ở
 * `contracts/fixtures/*.json` - test hợp đồng kiểm mọi payload sinh ra ở đây
 * khớp fixture.
 */

import type { LlmUsageEvent } from "../brain-core/usage/usage-event.js";
import type { ToolUsageEvent } from "../brain-core/usage/tool-usage.js";
import type { LedgerCloseEvent } from "../brain-core/ledger/ledger-close.js";

export const CONTRACT_VERSION = "zalo-hub-bridge/1.0";

export type HubEventName =
  | "inbound_forward"
  | "bot_reply"
  | "thread_state"
  | "usage"
  | "llm_usage"
  /** PHASE-0.85 §Z4.3 (C85-2) - KHÔNG đi `/inbound`, gom lô cùng `llm_usage` gửi `/zalo-hub/usage` */
  | "tool_usage"
  | "supersede_notify"
  | "tenant_deleted"
  /** PHASE-0.87 BC-9 (SEAM-3) - route riêng `/zalo-hub/turn-complete`, không đi `/inbound` */
  | "twin_agent_turn_complete"
  /** PHASE-0.87 BC-13/BC-14 (SEAM-7) - route riêng `/zalo-hub/owner-capture`, không đi `/inbound` */
  | "owner_capture"
  /** PHASE-0.87 BC-10 (SEAM-6) - route riêng `/zalo-hub/deep-analysis`, không đi `/inbound` */
  | "deep_analysis_job"
  /** [2026-10-14 07:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B12 - route riêng `/zalo-hub/channel-record` (Hub chuyển về site CRM), không đi `/inbound` */
  | "channel_record"
  /** [2026-10-14 09:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B8 (D110-12) - route riêng `/zalo-hub/cell-output-ready` (Hub chuyển về site), không đi `/inbound` */
  | "cell_output_ready"
  /** [2026-10-13 01:22 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B8 - ledger-close@1: chốt ngày theo tenant, CÙNG lô `/zalo-hub/usage` với llm_usage */
  | "ledger_close"
  /** [2026-10-17 02:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J3 - route riêng `/zalo-hub/job-event` (Hub chuyển về event stream của site), không đi `/inbound` */
  | "job_event"
  /** [2026-11-26 03:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-3 - bizcity_touch@1 cho Open Cake: route riêng `/zalo-hub/touch` (Hub ký rồi chuyển sang Cake), KHÔNG đi `/inbound` */
  | "bizcity_touch";

export type InboundForwardEvent = {
  event: "inbound_forward";
  account_id: string;
  bridge_instance_id: string;
  bridge_region: string;
  account_name: string;
  kind: "personal";
  thread_kind: "user" | "group";
  thread_id: string;
  is_group: boolean;
  /** [2026-10-20 08:43 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 — tên nhóm THẬT (zca getGroupInfo); vắng khi chưa đọc được ⇒ site giữ tên cũ */
  group_name?: string;
  from_user_id: string;
  from_user_name: string;
  conversation_id: string;
  message_id: string;
  message_text: string;
  /**
   * Chỉ 3 giá trị vì đó là những gì CRM của WP hiển thị được (`class-zalo-inbound-emitter.php`
   * đổi mọi giá trị khác thành text và BỎ attachment): tin thoại đi như `file` (nhân viên nghe
   * được trong inbox), nhãn dán đi như `text` với nhãn "[Nhãn dán]".
   */
  message_type: "text" | "image" | "file";
  /** Unix seconds */
  message_time: number;
  image_url: string;
  file_url: string;
  file_name: string;
  quote_msg_id: string;
  quote_src: unknown | null;
  is_self: 0 | 1;
  mentions: { pos: number; len: number; uid: string }[];
  mentions_me: 0 | 1;
  origin: "customer" | "native_zalo" | "crm";
  trace_id: string;
  /** 🆕 vì sao bot không trả lời tin này (allowlist, tắt bot, pause, manual…) - rỗng = bot sẽ xử lý */
  bot_skipped_reason: string;
  /**
   * [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z10 (zalo-hub-bridge/1.3) — CHỈ tin của nick Facebook mang hai trường này;
   * tin Zalo giữ y hình dạng 1.0. Chỉ phát tới tenant đã khai `accepts_platforms ∋ facebook_personal` (D017-5).
   */
  platform?: "facebook_personal";
  e2ee?: boolean;
  /**
   * [2026-11-26 Johnny Chu - Chu Hoàng Anh] PHASE-017 — tên NGƯỜI ĐỐI DIỆN của chat 1-1 (threadName của bridge), cả tin đến lẫn tin do chính nick gửi.
   * Khác `from_user_name` (tên người GỬI, rỗng với tin tự gửi vì đó là tên nhân viên). Vắng (không có khoá) khi bridge chưa biết tên; không bao giờ rỗng nếu có mặt.
   */
  thread_name?: string;
};

export type BotReplyEvent = {
  event: "bot_reply";
  account_id: string;
  bridge_instance_id: string;
  conversation_id: string;
  thread_kind: "user" | "group";
  message_id: string;
  text: string;
  part: number;
  parts: number;
  attachments: { url: string; name: string }[];
  trace_ref: string;
  /** `zh:<key_id>:<account>:<turn_id>:<part>` - WP dedupe */
  idempotency_key: string;
  sent_at: string;
  /**
   * [2026-09-27 Claude Sonnet 5] PHASE-0.80 doc 28 T-2 - "agent" = model thật viết; hai giá trị fallback
   * là câu cố định agent-loop.ts tự gửi khi hỏng (KHÔNG phải Guru trả lời), xem `AgentReplyKind` ở
   * `agent/agent-loop.ts`. Trước trường này, WP/CRM không có cách nào phân biệt hai loại - phải đọc log
   * cell mới biết một lượt "đã trả lời" có thật hay chỉ là câu xin lỗi.
   */
  reply_kind: "agent" | "fallback_router_empty" | "fallback_step_limit";
};

export type ThreadStateEvent = {
  event: "thread_state";
  account_id: string;
  bridge_instance_id: string;
  conversation_id: string;
  bot_enabled: boolean;
  paused_until: string | null;
  reason: string;
};

export type UsageEvent = {
  event: "usage";
  key_id: number;
  account_id: string;
  bridge_instance_id: string;
  turn_id: number;
  tokens_in: number;
  tokens_out: number;
  model: string;
};

export type SupersedeNotifyEvent = {
  event: "supersede_notify";
  bridge_instance_id: string;
  superseded_account_id: string;
  new_account_id: string;
  reason: string;
  trace_id: string;
};

// [2026-10-08 07:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-10 — `memory_upsert` (cell → Hub → WP) đã bỏ theo chủ: ghi nhớ dài hạn đi MCP memory.save / recall / forget (doc 80/81); không còn bên nhận nào.

export type TenantDeletedEvent = {
  event: "tenant_deleted";
  bridge_instance_id: string;
  /** Account đầu tiên bị xoá - Hub `/inbound` đòi `account_id` > 0 để tìm registry */
  account_id: string;
  key_id: number;
  deleted_accounts: string[];
  deleted_at: string;
};

/** twin-agent-turn-complete@1.0.0 (fixture `taa/turn-complete.json` request.body) */
export type TwinAgentTurnCompleteEvent = {
  event: "twin_agent_turn_complete";
  /** 1.1.0 (W2-10, `taa/turn-complete.staff.json`) only for a staff turn - adds `user_hash`; owner/customer stay 1.0.0 */
  contract: "twin-agent-turn-complete@1.0.0" | "twin-agent-turn-complete@1.1.0" | "twin-agent-turn-complete@1.2.0";
  /**
   * [2026-10-13 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.106 S106-B1 — 1.2.0 (additive, Cell Chat): the TwinChat session the turn belongs to
   * (echoed as the site sent it), which cell thread answered, and the files the turn made (`cell-output@1`). Superset of 1.1.0 (`user_hash` kept for staff).
   */
  session_id?: string;
  thread_kind?: "zalo_1_1" | "cellchat" | "cellchat_session";
  files?: import("../agent/cell-chat/cell-output.js").CellOutput[];
  /** `taa:<key_id>:<surface>:<trace_id>` */
  idempotency_key: string;
  trace_id: string;
  surface: "zalo_personal" | "twinchat" | "gpt" | "channel";
  account_id: string;
  wp_user_id: number;
  /** [2026-10-12 10:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B13 (additive): lượt do Cell Chat (TwinChat) gương lượt Zalo 1-1 — CRM ghi nhãn, không tính chăm sóc khách */
  via?: "cell_chat" | "zalo";
  /** PHASE-0.87 (additive): reasoning level that really ran (web turns that picked a level) */
  reasoning_effort?: string;
  /** PHASE-0.87 (additive): only when the picked level was lowered - effort_model_unsupported | effort_capped */
  reasoning_limit?: { code: string; requested: string; effective: string };
  role: "owner" | "staff" | "customer";
  /** staff turns only: the staff member's user_hash (the site resolves their user_id) */
  user_hash?: string;
  modes: string[];
  blocks: string[];
  answer_md: string;
  finish_reason: "stop" | "length" | "client_abort" | "error";
  model: string;
  tokens: { prompt: number; completion: number };
  tools: { tool: string; ok: boolean; ms: number }[];
  packs_read: { kind: string; version: string; as_of: string }[];
  /** PHASE-0.88 (additive, optional): site MCP calls of the turn - canonical tool name, ms, ok, degraded */
  mcp_calls?: { tool: string; ms: number; ok: boolean; degraded: boolean }[];
  captured: number;
  spans: Record<string, number>;
  events: { event_uuid: string; event_type: string; payload: Record<string, unknown> }[];
};

/**
 * [2026-10-12 09:46 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B8 — thẻ do cell trích (doc 92 §2, INTERFACES I-3):
 * `journal_note` gọi được cho một tệp (kind "nutri.meal", "biz.contract"…); `subject`/`fields` nội dung THẬT nằm ở site,
 * cell chỉ chuyển tiếp - không log giá trị field (R-CID-11, chỉ log tên kind/source ở nơi khác).
 */
export type JournalCard = {
  kind: string;
  title: string;
  doc_date?: string;
  /** [2026-10-18 02:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A2-4 (S121-R2) — 1-3 câu tóm tắt từ nội dung ĐÃ ĐỌC (≤ 300 ký tự); thành `summary` của dòng sổ (T1 của thang trả lời) */
  summary?: string;
  subject?: { type: "self" | "contact" | "thread" | "none"; hash?: string };
  tags: string[];
  fields: Record<string, unknown>;
  confidence: number;
};

/** owner-capture@1.0.0 (fixtures `taa/owner-capture.{file,remember}.json` request.body) - wire body has no `event` */
export type OwnerCaptureEvent = {
  event: "owner_capture";
  /**
   * 1.1.0 (W2-10, `taa/owner-capture.staff.json`) only for a staff turn - it adds `role`; owner payloads stay 1.0.0.
   * [2026-10-12 09:46 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B8/B9 — 1.2.0 (fixture `taa/owner-capture.card.json`):
   * a `kind: "card"` follow-up event (journal_note called AFTER the file item already queued) (D100-25 owner-only: no guest label)
   * 1.0/1.1 payloads stay byte-identical - this is additive only.
   */
  contract: "owner-capture@1.0.0" | "owner-capture@1.1.0" | "owner-capture@1.2.0";
  role?: "staff";
  /** `oc:<key_id>:<account_id>:<msg_id>:<i>` */
  idempotency_key: string;
  account_id: string;
  user_hash: string;
  trace_id: string;
  sent_at: string;
  /** [2026-10-12 09:46 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B8 — "card": thẻ đến SAU file (site cập nhật dòng chỉ mục theo idempotency_key của file đó) */
  kind: "file" | "remember" | "card";
  /**
   * [2026-10-27 09:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B6 (fixture s145/owner-capture.batch.json) — additive: ONE "file" event per inbound batch.
   * `batch_ref` = "CB-" + hex6(sha256(account|thread|first msg id)); items carry `i` / `key` (oc:<key>:<acct>:<msgId>:<i>) / `message_id` / `name` beside the old fields.
   * A site that ignores these keys still loops `items` (backward compatible).
   */
  origin?: "owner_capture";
  batch_ref?: string;
  batch_total?: number;
  overflow?: number;
  items: (
    | { kind: "image" | "file" | "audio"; url: string; file_name: string; msg_id: string; card?: JournalCard; i?: number; key?: string; message_id?: string; name?: string }
    | { kind: "text"; title_hint: string; text: string; /** [2026-10-18 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M2 — meeting notes / OCR carry the meeting tag (site items_from_owner_capture keeps a text item's card) */ card?: JournalCard }
    | { msg_id: string; index: number; card: JournalCard }
  )[];
};

/**
 * [2026-10-14 07:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B12 (channel-record@1.0.0, fixture cid/channel-record.*.json) — the site keeps the raw customer data (D-OB-8b):
 * the cell tells it each message in / out / handed to a person so CRM `contact_inboxes` stays complete although the webhook no longer touches PHP.
 * `handoff` = the cell did NOT answer (window closed, token invalid, bot error, bot off) and a person should follow up. Wire body keeps `event`.
 */
export type ChannelRecordEvent = {
  event: "channel_record";
  contract: "channel-record@1.0.0";
  /** `cr:<direction>:<platform>:<channel_ref>:<mid>` */
  idempotency_key: string;
  direction: "in" | "out" | "handoff";
  platform: string;
  channel_ref: string;
  platform_uid: string;
  display_name?: string;
  text: string;
  /** platform message id (in: the customer's mid; out: the page message id, "" when handed off) */
  mid: string;
  trace_id: string;
  at: string;
  /** handoff only */
  reason?: "window_closed" | "token_invalid" | "no_token" | "bot_error" | "bot_off" | "send_failed";
};

/**
 * [2026-10-14 09:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B8 (cell-output-ready@1.0.0, fixture taa/cell-output-ready.json) - một tệp cell làm RA NGOÀI lượt chat
 * (việc nền, vd video MoneyPrinter dựng từ ảnh Zalo của chủ). Site ghi `cell_output_created` (KHÔNG tin bot, KHÔNG đếm lượt) rồi kéo file theo `media_id` qua Hub về thư viện
 * media (hook R2 đẩy lên R2). Giai đoạn 1 chỉ role "owner". Wire body giữ `event`.
 */
export type CellOutputReadyEvent = {
  event: "cell_output_ready";
  contract: "cell-output-ready@1.0.0";
  /** `cor:<key_id>:<job_id>` */
  idempotency_key: string;
  trace_id: string;
  surface: "zalo_personal";
  account_id: string;
  /** 0 = site tự tra chủ của số (như turn-complete của chủ) */
  wp_user_id: number;
  role: "owner";
  source: "photo_video" | "create_image";
  job_id: string;
  files: import("../agent/cell-chat/cell-output.js").CellOutput[];
};

export type HubEvent =
  | InboundForwardEvent
  | BotReplyEvent
  | ThreadStateEvent
  | UsageEvent
  /** PHASE-0.81 C-3: KHÔNG đi `/inbound` - gom lô gửi `/zalo-hub/usage` (brain-core/usage/batch-sender.ts) */
  | LlmUsageEvent
  /** PHASE-0.85 §Z4.3 (C85-2): cùng lô `/zalo-hub/usage` với `llm_usage`, KHÔNG đi `/inbound` */
  | ToolUsageEvent
  | SupersedeNotifyEvent
  | TenantDeletedEvent
  | TwinAgentTurnCompleteEvent
  | OwnerCaptureEvent
  | DeepAnalysisJobEvent
  | ChannelRecordEvent
  | CellOutputReadyEvent
  /** [2026-10-13 01:22 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B8 - lô `/zalo-hub/usage`, không đi `/inbound` */
  | LedgerCloseEvent
  /** [2026-10-17 02:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J3 */
  | JobEvent
  | BizcityTouchEvent;

/** Khoá idempotency của `bot_reply` (01 §6) */
export function botReplyIdempotencyKey(keyId: number, accountId: string, turnId: number, part: number): string {
  return `zh:${keyId}:${accountId}:${turnId}:${part}`;
}

/** deep-analysis-job@1.1.0 start (fixture `taa/deep-analysis-job.json` request.body) - wire body has no `event` */
export type DeepAnalysisJobEvent = {
  event: "deep_analysis_job";
  contract: "deep-analysis-job@1.1.0";
  /** `da:<key_id>:<account_id>:<job_id>` */
  idempotency_key: string;
  job_id: string;
  trace_id: string;
  started_on: "zalo_personal" | "twinchat" | "gpt" | "channel";
  account_id: string;
  user_hash: string;
  // [2026-10-07 10:05 Johnny Chu - Chu Hoàng Anh] TWINBRAIN-SPLIT-CORE-ADDON Q-4 — every TwinBrain vertical (site WEB_MODES); the site
  // runs an unknown or add-on-less vertical as plain deep MPR.
  vertical:
    | "woo_bizops" | "astro" | "crm_customer" | "notebooks"
    | "products" | "quick" | "deep" | "social" | "company" | "med" | "scholar" | "nutri" | "law" | "tax" | "gov";
  question: string;
  sent_at: string;
  /** [2026-10-12 12:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P29 — notebooks the cell narrowed (≤ 5); absent ⇒ the site's selector chooses */
  notebook_ids?: number[];
};

/**
 * [2026-10-17 02:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J3 — `job-event@1`: one progress line of an assistant Job (doc 50 §1). References + hashes only (R-JOB-6).
 * `seq` grows per Job (R-JOB-9): the site folds events by seq, ignores a seq it already applied, asks `GET /wp/jobs/:id` on a gap.
 * `kind: completed` carries the full `job-result@1` snapshot so a lost older event never loses the result.
 */
/**
 * [2026-11-26 03:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-3 - thân là `BizcityTouchBody` (bizcity-touch.ts); `event` chỉ để outbox / route biết loại, bị bỏ khi gửi (wireBody).
 */
export type BizcityTouchEvent = { event: "bizcity_touch" } & import("./bizcity-touch.js").BizcityTouchWire;

export type JobEvent = {
  event: "job_event";
  /** 1.1.0 only when the event carries `quest` (PHASE-0.125): every other event keeps its exact 1.0.0 bytes */
  contract: "job-event@1.0.0" | "job-event@1.1.0" | "job-event@1.2.0";
  /** `job:<key_id>:<job_id>:<seq>` */
  idempotency_key: string;
  /** = job_id */
  trace_id: string;
  /** the Zalo number the Job came from (the Hub routes by it) */
  account_id: string;
  role: "owner";
  owner_user_ref: string;
  job_id: string;
  seq: number;
  kind: "requested" | "approval_requested" | "progressed" | "completed" | "owner_asked" | "owner_answered";
  status: string;
  step_id?: string;
  /** [2026-10-17 02:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J5: why the Job stopped (no_sheet_binding, read_back_mismatch…) — a code, never a sentence from the provider */
  failure_code?: string;
  /** [2026-10-17 05:54 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J6: the skill id (ledger.setup, debts.record…) on EVERY event, so the Job page can name a Job that has not finished yet */
  skill?: string;
  /** [2026-10-18 06:16 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2h: the draft (act_…) an approval_requested event waits on, so the Job page can approve / reject it in place */
  draft_id?: string;
  result?: import("../jobs/job-contracts.js").JobResult;
  /** [2026-10-20 02:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1 — quest-view@1 snapshot (derived from the job rows) for the Quest Map */
  quest?: import("../jobs/quest-contracts.js").QuestView;
  /** [2026-10-21 11:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.7 — job-event@1.2.0 (fixture `s125/job-event.v1.2.json`): the owner question (owner_asked) or its answer (owner_answered) */
  gate?: JobEventGate;
};

export type JobEventGate =
  | { ask_id: string; kind: "approve" | "decide" | "info" | "continue" | "start" /* [2026-10-23 12:12 AM Johnny Chu - Chu Hoàng Anh] S127-FB2: + continue (additive, job-event@1.2) · [2026-10-24 05:07 PM Johnny Chu - Chu Hoàng Anh] D128-14: + start (the confirm card) */; step_id: string; question: string; options: { n: number; label: string }[]; default: number | null; asked_at: string; expires_at: string }
  | { ask_id: string; answer: { n: number | null; text: string }; by: "owner" | "staff" | "default" | "timeout"; at: string };

