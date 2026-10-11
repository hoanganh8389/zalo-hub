/**
 * Hợp đồng `zalo-hub-bridge/1.0` §5.3 - MỘT route Hub (`/zalo-personal-bridge/inbound`),
 * nhiều `event`. Hình dạng `inbound_forward` chép từ `wpSink.ts:160–200` của
 * zca-bridge (parity), các event khác là 🆕 của PHASE-0.80. Fixture ở
 * `contracts/fixtures/*.json` - test hợp đồng kiểm mọi payload sinh ra ở đây
 * khớp fixture.
 */

import type { LlmUsageEvent } from "../brain-core/usage/usage-event.js";
import type { ToolUsageEvent } from "../brain-core/usage/tool-usage.js";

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
  | "memory_upsert"
  | "tenant_deleted"
  /** PHASE-0.87 BC-9 (SEAM-3) - route riêng `/zalo-hub/turn-complete`, không đi `/inbound` */
  | "twin_agent_turn_complete"
  /** PHASE-0.87 BC-13/BC-14 (SEAM-7) - route riêng `/zalo-hub/owner-capture`, không đi `/inbound` */
  | "owner_capture"
  /** PHASE-0.87 BC-10 (SEAM-6) - route riêng `/zalo-hub/deep-analysis`, không đi `/inbound` */
  | "deep_analysis_job";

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

export type MemoryUpsertEvent = {
  event: "memory_upsert";
  account_id: string;
  bridge_instance_id: string;
  from_user_id: string;
  fact_id: number;
  text: string;
  op: "upsert" | "delete";
};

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
  contract: "twin-agent-turn-complete@1.0.0" | "twin-agent-turn-complete@1.1.0";
  /** `taa:<key_id>:<surface>:<trace_id>` */
  idempotency_key: string;
  trace_id: string;
  surface: "zalo_personal" | "twinchat" | "gpt";
  account_id: string;
  wp_user_id: number;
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

/** owner-capture@1.0.0 (fixtures `taa/owner-capture.{file,remember}.json` request.body) - wire body has no `event` */
export type OwnerCaptureEvent = {
  event: "owner_capture";
  /** 1.1.0 (W2-10, `taa/owner-capture.staff.json`) only for a staff turn - it adds `role`; owner payloads stay 1.0.0 */
  contract: "owner-capture@1.0.0" | "owner-capture@1.1.0";
  role?: "staff";
  /** `oc:<key_id>:<account_id>:<msg_id>:<i>` */
  idempotency_key: string;
  account_id: string;
  user_hash: string;
  trace_id: string;
  sent_at: string;
  kind: "file" | "remember";
  items: (
    | { kind: "image" | "file" | "audio"; url: string; file_name: string; msg_id: string }
    | { kind: "text"; title_hint: string; text: string }
  )[];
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
  | MemoryUpsertEvent
  | TenantDeletedEvent
  | TwinAgentTurnCompleteEvent
  | OwnerCaptureEvent
  | DeepAnalysisJobEvent;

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
  started_on: "zalo_personal" | "twinchat" | "gpt";
  account_id: string;
  user_hash: string;
  vertical: "woo_bizops" | "astro" | "crm_customer" | "notebooks";
  question: string;
  sent_at: string;
};
