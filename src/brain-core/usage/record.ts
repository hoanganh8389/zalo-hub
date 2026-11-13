import { getDb } from "../../db/index.js";
import { enqueueHubEventTx, isHubAccount, kickOutbox } from "../../hub-sink/hub-sink.js";
import { addSpend } from "../entitlement/spend-counter.js";
import { appendLedgerRow } from "../ledger/ledger-store.js";
import { scaledToNumber, usdToE8 } from "../ledger/ledger-math.js";
import { resolveLlmCost } from "../ledger/llm-pricing.js"; // [2026-10-13 08:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B57
import { resolvePolicy } from "../ledger/token-policy.js";
import { currentUsageIdentity, systemIdentityOf, type UsageIdentity } from "../ledger/usage-identity.js";
import { brainLogger } from "../log.js";
import { ownerUserRefOf } from "../identity/user-ref.js";
import type { UsageReading } from "./read-usage.js";
import { buildLlmUsageEvent, nextCallSeq, usageRequestId, type LlmUsageEvent } from "./usage-event.js";
import { hubPurposeOf, isOrchSideKind, type OrchSideKind } from "./orch-kind.js";

const log = brainLogger("usage");

/**
 * A3.3 - chốt usage của MỘT lời gọi do cell khởi tạo cho tenant: cộng chi tiêu cục bộ (A2.5) và ghi event `llm_usage`
 * (C-3) vào outbox. Không ném: usage hỏng không được làm hỏng lượt đã trả lời.
 *
 * [2026-10-13 01:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B6/B11 (R-TOKEN-LEDGER-CELL) — chỗ DUY NHẤT thấy mọi lần gọi LLM ⇒
 * trong MỘT giao dịch: hàng sổ cái token (mốc chính sách, token tính phí, giá vốn, doanh thu, chuỗi băm, trục danh tính) + event
 * `llm_usage` 1.2 vào outbox. Outbox lỗi ⇒ rollback cả hàng sổ. Tenant 0 (chủ cell) ghi sổ để minh bạch, KHÔNG gửi Hub.
 * Thiếu `usage.cost` ⇒ giá vốn từ bảng giá OpenRouter của cell (`cost_source = price_table`), không bỏ trống, không bù sau.
 * `cost_usd` gửi Hub LUÔN là giá vốn thật (S107-B4) - doanh thu đi riêng ở `revenue_usd`.
 */
export async function recordLlmUsage(i: {
  tenantId: number;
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
  /** BC-17: lượt web (TwinChat, Twin GPT) */
  channel?: "web";
  /** S89-Q2: vertical brain mode of a web turn, so the Hub can count cost per vertical */
  vertical?: string;
  /** [2026-10-12 10:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B14: `cell_chat` ⇒ nhãn tách thống kê (cùng mục đích + hạn mức với lượt Zalo) */
  surface?: string;
  /** [2026-10-13 01:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B11: vắng ⇒ danh tính của phạm vi lượt đang chạy (usage-identity.ts), ngoài lượt ⇒ system */
  identity?: UsageIdentity;
  /** [2026-10-13 05:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B31 (G2): loại lời gọi ngoài lượt chính (vision, read_image, ocr...) + số thứ tự trong lượt ⇒ đuôi của `request_id`, không đụng khoá lượt chính. Vắng ⇒ khoá cũ. */
  callKind?: string;
  callSeq?: number;
  // [2026-10-13 06:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B41 — khoá yêu cầu tường minh của cổng LLM của cell (`gw-<key>-<băm>`), thắng khoá `zh-…`
  requestId?: string;
  /** [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B23 — tệp mà lời gọi phục vụ (`TL-…` / `file:…`); vắng ⇒ phạm vi `bizcityWithUsageSubject` (appendLedgerRow). Chỉ vào sổ cell, event Hub không đổi. */
  subjectRef?: string | null;
  /** chỉ test: đồng hồ của hàng sổ */
  at?: Date;
}): Promise<void> {
  if (i.tenantId < 0) return;
  try {
    const at = i.at ?? new Date();
    const u = i.usage ?? {};
    const prompt = u.prompt_tokens ?? 0;
    const completion = u.completion_tokens ?? 0;
    // [2026-10-13 08:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B57 — định giá qua `resolveLlmCost`: provider → bảng giá tay (`manual`) → danh mục OpenRouter (`price_table`) → `none`
    const { costUsd, source: costSource } = await resolveLlmCost({
      providerCostUsd: u.cost_usd,
      model: i.model,
      promptTokens: prompt,
      completionTokens: completion,
      cachedTokens: u.cached_tokens ?? 0,
    });
    const costE8 = usdToE8(costUsd) ?? 0n;
    const realCost = Number(costE8) / 1e8;
    const identity = i.identity ?? currentUsageIdentity() ?? systemIdentityOf(i.accountId);
    const policy = await resolvePolicy(i.tenantId, at);
    const ownerUserRef = await ownerUserRefOf(i.tenantId, i.accountId); // [2026-10-16 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I3
    const toHub = i.tenantId > 0 && isHubAccount(i.accountId);
    const step = i.step ?? 0;
    let written = false;
    let enqueued = false;
    await getDb().withTx(async (tx) => {
      const w = await appendLedgerRow(tx, {
        tenantId: i.tenantId,
        accountId: i.accountId,
        entryKind: "llm",
        refRequestId: i.requestId ?? usageRequestId(i.tenantId, i.accountId, i.turnId, step, i.callKind, i.callSeq),
        occurredAt: at,
        turnId: String(i.turnId),
        stepNo: step,
        provider: i.provider,
        model: i.model,
        promptTokens: prompt,
        completionTokens: completion,
        cachedTokens: u.cached_tokens ?? 0,
        reasoningTokens: u.reasoning_tokens ?? 0,
        costE8,
        costSource,
        isError: i.isError,
        identity,
        ownerUserRef,
        ...(i.subjectRef !== undefined ? { subjectRef: i.subjectRef } : {}), // [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B23 — vắng ⇒ phạm vi tệp
        policy,
        // event 1.2 dựng từ hàng vừa ghi, lưu ở hub_event (đọc lại cho Hub) - tenant 0 không có event
        hubEvent: i.tenantId > 0 ? (w) => buildLlmUsageEvent({
        keyId: i.tenantId,
        accountId: i.accountId,
        turnId: i.turnId,
        step,
        purpose: i.purpose,
        provider: i.provider,
        model: i.model,
        usage: { ...u, cost_usd: realCost },
        latencyMs: i.latencyMs,
        isError: i.isError,
        errorCode: i.errorCode,
        finishReason: i.finishReason,
        stream: i.stream,
        at,
        channel: i.channel,
        vertical: i.vertical,
        surface: i.surface,
        callKind: i.callKind,
        callSeq: i.callSeq,
        requestId: i.requestId,
        dims: { platform: identity.platform, channel_ref: identity.channelRef },
        ledger: {
          billedPromptTokens: w.billedPromptTokens,
          billedCompletionTokens: w.billedCompletionTokens,
          billedTokens: w.billedTokens,
          revenueUsd: scaledToNumber(w.revenueE8, 8) ?? 0,
          policyId: w.policyId,
          markupBp: w.markupBp,
          seq: w.seq,
          rowHash: w.rowHash,
        },
      }) : undefined,
      });
      if (w.duplicate) return; // cùng request_id đã có hàng sổ (gọi lại) - không cộng chi tiêu, không event lần hai
      written = true;
      if (!toHub || !w.hubEvent) return;
      enqueued = (await enqueueHubEventTx(tx, i.tenantId, i.accountId, w.hubEvent as unknown as LlmUsageEvent)) !== null;
    });
    if (written && i.tenantId > 0) addSpend(i.tenantId, realCost);
    if (enqueued) kickOutbox();
  } catch (err) {
    log.warn({ tenantId: i.tenantId, err: err instanceof Error ? err.message : String(err) }, "Không ghi được usage của lời gọi (sổ cái + outbox đã rollback)");
  }
}

/**
 * A3.5 - usage của lời gọi KHÔNG thuộc lượt tin nhắn (tóm tắt, Thử bot, lịch hẹn): cùng event C-3, `turn` là id lượt nếu có,
 * không thì mốc ms (duy nhất đủ dùng cho `request_id`). `steps` = các step AI SDK (đọc `providerMetadata` qua read-usage).
 */
export async function recordSideCallUsage(i: {
  tenantId: number;
  accountId: string;
  // [2026-10-21 09:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B2 (D127-17) — + kind điều phối router/plan/review/compact/assemble: đuôi `request_id` trong sổ CELL; purpose gửi Hub qua hubPurposeOf (danh sách Hub cố định)
  purpose: "summary" | "test_turn" | "scheduled" | "vision" | "embeddings" | "harness_job" | "skill_compile" | OrchSideKind; // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B9 — dịch lời dặn skill · [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B13 (G2) — việc harness native
  /** PHASE-0.127: purpose of the chat turn a `router` call belongs to (bot_zalo / chat_web); absent ⇒ bot_zalo */
  turnPurpose?: string;
  model: string;
  usage: Partial<UsageReading> | null;
  startedAt: number;
  turnId?: number;
  isError?: boolean;
  errorCode?: string;
  provider?: string;
  /** [2026-10-13 05:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B31: gọi lại CÙNG lời gọi ⇒ truyền cùng `callSeq` ⇒ idempotent; vắng ⇒ bộ đếm theo lượt */
  callSeq?: number;
  /** [2026-10-13 05:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B36: danh tính tường minh (vd dashboard_test) thay cho `system`/phạm vi lượt */
  identity?: UsageIdentity;
  /** [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B23 — tệp mà lời gọi phục vụ; vắng ⇒ phạm vi `bizcityWithUsageSubject` */
  subjectRef?: string | null;
}): Promise<void> {
  // [2026-10-13 05:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B31 — lời gọi phụ thuộc MỘT lượt thật (turnId > 0) mang đuôi `<purpose>-<seq>`; lời gọi tự mốc ms thì khoá đã duy nhất
  const inTurn = !!(i.turnId && i.turnId > 0) && i.purpose !== "scheduled" && i.purpose !== "test_turn"; // lượt hẹn giờ / Thử bot LÀ lượt chính của turnId đó ⇒ giữ khoá cũ
  // PHASE-0.127 S127-B2: a kind điều phối luôn mang đuôi (cả khi không có lượt — mốc ms vẫn duy nhất) để sổ cell tách được chi phí điều phối
  const orch = isOrchSideKind(i.purpose);
  const anchor = i.turnId && i.turnId > 0 ? i.turnId : i.startedAt;
  await recordLlmUsage({
    ...(inTurn || orch ? { callKind: i.purpose, callSeq: i.callSeq ?? nextCallSeq(i.tenantId, i.accountId, anchor, i.purpose) } : {}),
    ...(i.identity ? { identity: i.identity } : {}),
    ...(i.subjectRef !== undefined ? { subjectRef: i.subjectRef } : {}), // [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B23
    tenantId: i.tenantId,
    accountId: i.accountId,
    turnId: i.turnId && i.turnId > 0 ? i.turnId : i.startedAt,
    purpose: isOrchSideKind(i.purpose) ? hubPurposeOf(i.purpose, i.turnPurpose ?? "") : i.purpose,
    provider: i.provider ?? "openrouter",
    model: i.model,
    usage: i.usage,
    latencyMs: Date.now() - i.startedAt,
    isError: i.isError,
    errorCode: i.errorCode,
  });
}
