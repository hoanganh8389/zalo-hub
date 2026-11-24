import type { UsageReading } from "./read-usage.js";

/**
 * C-3 - một event usage do CELL khởi tạo (01 §C-3). `request_id` duy nhất toàn cục: `zh-<key>-<account>-<turn>-<step>`
 * (step 0 = cả lượt). Đi outbox như mọi event, gửi theo lô bởi `batch-sender.ts`.
 */
// PHASE-0.87 BC-17 (NV-5): `chat_web` = lượt TwinChat / Twin GPT, `f2_api` = F2 (Hub HB-6 nhận cả hai)
export type UsagePurpose = "bot_zalo" | "summary" | "vision" | "test_turn" | "scheduled" | "embeddings" | "chat_web" | "f2_api";

export type LlmUsageEvent = {
  event: "llm_usage";
  request_id: string;
  key_id: number;
  account_id: number | string;
  service: "zalo_hub";
  purpose: UsagePurpose;
  provider: string;
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
  cached_tokens: number;
  reasoning_tokens: number;
  cost_usd: number;
  latency_ms: number;
  is_error: boolean;
  error_code: string;
  finish_reason: string;
  stream: boolean;
  ts: string;
  /** BC-17: "web" cho lượt web (Hub cho phép thiếu account_id khi channel=web); vắng = Zalo */
  channel?: "web";
  /** PHASE-0.89 S89-Q2: the vertical brain mode of a web turn (registry id). Additive: a Hub that does not know it ignores it. */
  vertical?: string;
  /** [2026-10-12 10:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B14 (additive): `cell_chat` = lượt TwinChat gương lượt Zalo của số — cùng mục đích + hạn mức, chỉ để tách thống kê */
  surface?: "cell_chat";
  // [2026-10-13 01:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B7 — bizcity-provider-plane/1.2 (fixture s107/usage-batch.v12.json), chỉ THÊM:
  // số do sổ cái cell tính (Hub chép nguyên, không bao giờ tính token). `cost_usd` ở trên vẫn là giá vốn THẬT - không nhân token bonus.
  billed_prompt_tokens?: number;
  billed_completion_tokens?: number;
  billed_tokens?: number;
  /** = cost_usd × (1 + markup) - số Hub thu của khách cho lượt cell (Hub commission 0, Q107-10) */
  revenue_usd?: number;
  token_policy_id?: number | null;
  markup_pct?: number;
  ledger_seq?: number;
  ledger_row_hash?: string;
  // [2026-10-15 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 — additive: nền tảng + kênh của lượt (Hub lưu ở bảng phụ usage_dims)
  platform?: string;
  channel_ref?: string;
};

/** [2026-10-13 01:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B7 — phần 1.2 của sự kiện, lấy từ hàng sổ vừa ghi */
export type LedgerEventFields = {
  billedPromptTokens: number;
  billedCompletionTokens: number;
  billedTokens: number;
  revenueUsd: number;
  policyId: number | null;
  markupBp: number;
  seq: number;
  rowHash: string;
};

// [2026-10-13 05:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B31 (G2) — lời gọi KHÁC lượt chính (vision, read_image, OCR, embeddings...) cùng `turnId` + bước 0
// từng đụng khoá với hàng của lượt chính và bị bỏ im lặng như "trùng". Lượt chính (callKind vắng hoặc "llm") GIỮ NGUYÊN `zh-<key>-<account>-<turn>-<step>`
// (fixture usage-batch.v12 `zh-123-100123-5521-0`); loại khác thêm đuôi `-<kind>-<seq>`. `seq` là số thứ tự lời gọi trong lượt (người gọi cấp, hoặc bộ đếm
// `nextCallSeq`); cùng (kind, seq) gọi lại ⇒ cùng khoá ⇒ vẫn idempotent.
export function usageRequestId(keyId: number, accountId: string, turnId: number | string, step = 0, callKind?: string, callSeq = 0): string {
  const base = `zh-${keyId}-${accountId}-${turnId}-${step}`;
  const kind = (callKind ?? "").replace(/[^a-z0-9_]/gi, "").slice(0, 24);
  return kind && kind !== "llm" ? `${base}-${kind}-${Math.max(0, Math.floor(callSeq))}` : base;
}

const callSeqs = new Map<string, number>();
/** Số thứ tự lời gọi kế tiếp của (tenant, account, turn, kind) - trong bộ nhớ, giới hạn kích thước; hai lời gọi khác nhau cùng lượt không bao giờ trùng khoá */
export function nextCallSeq(keyId: number, accountId: string, turnId: number | string, callKind: string): number {
  const k = `${keyId}|${accountId}|${turnId}|${callKind}`;
  const n = (callSeqs.get(k) ?? 0) + 1;
  if (callSeqs.size > 4000) callSeqs.clear();
  callSeqs.set(k, n);
  return n;
}

const PURPOSES: readonly string[] = ["bot_zalo", "summary", "vision", "test_turn", "scheduled", "embeddings", "chat_web", "f2_api"];

export function buildLlmUsageEvent(i: {
  keyId: number;
  accountId: string;
  turnId: number | string;
  step?: number;
  purpose: string;
  provider: string;
  model: string;
  usage: Partial<UsageReading> | null;
  latencyMs: number;
  isError?: boolean;
  errorCode?: string;
  finishReason?: string;
  stream?: boolean;
  at?: Date;
  channel?: "web";
  vertical?: string;
  surface?: string;
  /** [2026-10-13 05:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B31: loại + số thứ tự lời gọi ngoài lượt chính (đuôi `request_id`) */
  callKind?: string;
  callSeq?: number;
  // [2026-10-13 06:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B41 — khoá yêu cầu tường minh của cổng LLM của cell (`gw-<key>-<băm>`), thắng khoá `zh-…`
  requestId?: string;
  /** PHASE-0.107 S107-B7: hàng sổ cái của lời gọi này ⇒ thêm trường 1.2 */
  ledger?: LedgerEventFields;
  /** PHASE-0.111: trục danh tính của hàng sổ (nền tảng + kênh); vắng ⇒ event như trước */
  dims?: { platform: string; channel_ref: string };
}): LlmUsageEvent {
  const u = i.usage ?? {};
  const l = i.ledger;
  return {
    event: "llm_usage",
    request_id: i.requestId ?? usageRequestId(i.keyId, i.accountId, i.turnId, i.step ?? 0, i.callKind, i.callSeq),
    key_id: i.keyId,
    account_id: /^\d{1,15}$/.test(i.accountId) ? Number(i.accountId) : i.accountId,
    service: "zalo_hub",
    purpose: (PURPOSES.includes(i.purpose) ? i.purpose : "bot_zalo") as UsagePurpose,
    provider: i.provider,
    model: i.model,
    prompt_tokens: u.prompt_tokens ?? 0,
    completion_tokens: u.completion_tokens ?? 0,
    cached_tokens: u.cached_tokens ?? 0,
    reasoning_tokens: u.reasoning_tokens ?? 0,
    cost_usd: u.cost_usd ?? 0,
    latency_ms: Math.max(0, Math.round(i.latencyMs)),
    is_error: Boolean(i.isError),
    error_code: i.errorCode ?? "",
    finish_reason: i.finishReason ?? (i.isError ? "error" : "stop"),
    stream: i.stream ?? true,
    ts: (i.at ?? new Date()).toISOString().replace(/\.\d{3}Z$/, "Z"),
    ...(i.channel ? { channel: i.channel } : {}),
    ...(i.vertical && /^[a-z][a-z0-9_]{1,31}$/.test(i.vertical) ? { vertical: i.vertical } : {}),
    ...(i.surface === "cell_chat" ? { surface: "cell_chat" as const } : {}),
    ...(i.dims ? { platform: i.dims.platform, channel_ref: i.dims.channel_ref } : {}),
    ...(l
      ? {
          billed_prompt_tokens: l.billedPromptTokens,
          billed_completion_tokens: l.billedCompletionTokens,
          billed_tokens: l.billedTokens,
          revenue_usd: l.revenueUsd,
          token_policy_id: l.policyId,
          markup_pct: l.markupBp / 100,
          ledger_seq: l.seq,
          ledger_row_hash: l.rowHash,
        }
      : {}),
  };
}
