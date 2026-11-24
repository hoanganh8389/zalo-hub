import { env } from "../../config/env.js";
import { getDb, isDbOpen, nowIso } from "../../db/index.js";
import { upsertSql } from "../../db/sql.js";
import { enqueueHubEventTx, isHubAccount, kickOutbox } from "../../hub-sink/hub-sink.js";
import { appendLedgerRow } from "../ledger/ledger-store.js";
import { usdToE8 } from "../ledger/ledger-math.js";
import { resolvePolicy } from "../ledger/token-policy.js";
import { currentUsageIdentity, eventDimsOf, systemIdentityOf, type UsageIdentity } from "../ledger/usage-identity.js";
import { addSpend } from "../entitlement/spend-counter.js";
import { peekSnapshot } from "../entitlement/store.js";
import { brainLogger } from "../log.js";
import { ownerUserRefOf } from "../identity/user-ref.js";
import { addUnits } from "./counters.js";
import { dayKey } from "./day-key.js";

const log = brainLogger("tool-usage");

/**
 * Sổ vận hành theo lượt/tool (PHASE-0.85 §Z4.2, S85-A5/A6/C85-2) - MỘT hàm chung cho mọi tool
 * media/search: ghi 1 dòng `tool_usage` (mọi tenant, kể cả chủ cell - sổ vận hành nội bộ) + 1 event
 * Hub `tool_usage` (chỉ tenant > 0, KHÔNG BAO GIỜ kèm `thread_id`/nội dung - R-B2B2C).
 *
 * `callId` thay "stepIndex" trong phác thảo gốc của tài liệu: AI SDK đã cấp sẵn `toolCallId` DUY NHẤT
 * cho mỗi lần model gọi tool (kể cả nhiều lần cùng tool trong một lượt nhiều step) - dùng thẳng giá
 * trị đó cho `request_id` tránh phải luồn một bộ đếm step qua toàn bộ `agent-loop.ts` (rủi ro cao hơn
 * lợi ích, vì `tools` của AI SDK được dựng MỘT LẦN cho cả lượt streamText, không phải mỗi step - một
 * số step đọc lại `ctx.stepIndex` tại thời điểm build sẽ luôn thấy cùng một giá trị, không tăng lên
 * theo step thật). Tool không chạy trong lượt agent (STT tin thoại đến, sidecar đọc ảnh) tự đặt
 * `callId` sao cho duy nhất theo lời gọi (vd id tin nhắn).
 */

// [2026-10-13 06:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B54/B55/B56 — thêm task / segment / credit cho cổng search · video · PiAPI (đơn vị 1 tác vụ · 1 đoạn 5 giây · 1 credit nhà cung cấp)
// [2026-10-13 09:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B60 — thêm `call` cho cổng chiêm tinh (1 lời gọi nhà cung cấp FreeAstrology)
// [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B19 — thêm `minute` cho `video_read` (doc 10 §6: video_minute = phút video đã đọc, gồm tiếng + khung hình)
export type Unit = "image" | "char" | "second" | "track" | "query" | "run" | "item" | "task" | "segment" | "credit" | "call" | "minute";

export type ToolUsageInput = {
  tenantId: number;
  accountId: string;
  threadId?: string;
  turnId?: number;
  callId: string;
  tool: string;
  provider: string;
  model?: string;
  unit: Unit;
  units: number;
  providerCostUsd: number | null;
  latencyMs: number;
  ok: boolean;
  errorCode?: string;
  /** [2026-10-15 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 — phép đo từng bước của một việc nền (giây / số đếm; vd photo-video). Additive trên event; Hub lưu JSON ở bảng phụ. */
  measure?: Record<string, number | string>;
  /** [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B23 — tệp mà lời gọi phục vụ (`TL-…` / `file:…`); vắng ⇒ phạm vi `bizcityWithUsageSubject` (appendLedgerRow). Chỉ vào sổ cell, không lên event Hub. */
  subjectRef?: string | null;
};

export type ToolUsagePurpose = "tool" | "stt";

/** C85-2 - event gửi Hub CÙNG LÔ với `llm_usage` (`batch-sender.ts` gộp cả hai loại `event`). */
export type ToolUsageEvent = {
  /** Discriminator NỘI BỘ của outbox/hub-sink (`row.event`) - KHÔNG lên wire, `toWire()` bóc trước khi gửi. */
  event: "tool_usage";
  /** Discriminator TRÊN WIRE theo C85-2 (`type`) - Hub phân biệt `tool_usage` với `llm_usage` (vắng `type`) bằng field này. */
  type: "tool_usage";
  request_id: string;
  key_id: number;
  account_id: number | string;
  service: "zalo_hub";
  purpose: ToolUsagePurpose;
  tool: string;
  provider: string;
  model: string;
  unit: Unit;
  units: number;
  provider_cost_usd: number | null;
  tokens_prompt: number;
  tokens_completion: number;
  latency_ms: number;
  is_error: boolean;
  error_code: string;
  ts: string;
  // [2026-10-13 01:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B7/B14 — bizcity-provider-plane/1.2 (fixture s107/usage-batch.v12.json): cell là nguồn đếm tool
  /** builtin = tool của cell (meterTool); mcp = tool của site (không gửi Hub ở đợt này) */
  tool_kind?: "builtin" | "mcp";
  /** seq của hàng sổ cái token (entry_kind `tool`) ghi cùng giao dịch */
  ledger_seq?: number;
  // [2026-10-15 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 — additive: chiều số Zalo / kênh / nơi phát sinh + phép đo bước (Hub cũ bỏ qua khoá lạ)
  platform?: string;
  channel_ref?: string;
  surface?: string;
  measure?: Record<string, number | string>;
  /** [2026-10-15 04:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.113 Q113-2 — như llm_usage (BC-17): account `web-<key>` không phải số ⇒ Hub chỉ nhận khi channel=web (trước đây tool_usage của tài khoản web bị Hub trả invalid_event) */
  channel?: "web";
};

export function toolUsageRequestId(tenantId: number, accountId: string, turnId: number | undefined, callId: string, tool: string): string {
  return `zh-${tenantId}-${accountId}-${turnId ?? "x"}-${callId}-${tool}`;
}

export function buildToolUsageEvent(u: ToolUsageInput, requestId: string, at: Date, ledgerSeq?: number, toolKind: "builtin" | "mcp" = "builtin", identity?: UsageIdentity): ToolUsageEvent {
  return {
    event: "tool_usage",
    type: "tool_usage",
    request_id: requestId,
    key_id: u.tenantId,
    account_id: /^\d{1,15}$/.test(u.accountId) ? Number(u.accountId) : u.accountId,
    ...(/^web-[1-9]\d{0,17}$/.test(u.accountId) ? { channel: "web" as const } : {}),
    service: "zalo_hub",
    purpose: u.tool === "stt" ? "stt" : "tool",
    tool: u.tool,
    provider: u.provider,
    model: u.model ?? "",
    unit: u.unit,
    units: u.units,
    provider_cost_usd: u.providerCostUsd,
    tokens_prompt: 0,
    tokens_completion: 0,
    latency_ms: Math.max(0, Math.round(u.latencyMs)),
    is_error: !u.ok,
    error_code: u.errorCode ?? "",
    ts: at.toISOString().replace(/\.\d{3}Z$/, "Z"),
    tool_kind: toolKind,
    ...(ledgerSeq !== undefined ? { ledger_seq: ledgerSeq } : {}),
    ...(identity ? eventDimsOf(identity) : {}),
    ...(u.measure && Object.keys(u.measure).length > 0 ? { measure: u.measure } : {}),
  };
}

/**
 * Ghi MỘT lời gọi nhà cung cấp. Idempotent theo `request_id` (INSERT OR IGNORE) - gọi lại (retry ở
 * caller sau lỗi mạng giữa chừng) không nhân đôi dòng, không cộng units hai lần.
 *
 * KHÔNG throw: usage hỏng không được làm hỏng lượt agent đã trả lời (cùng nguyên tắc `recordLlmUsage`).
 */
export async function recordToolUsage(u: ToolUsageInput): Promise<void> {
  const requestId = toolUsageRequestId(u.tenantId, u.accountId, u.turnId, u.callId, u.tool);
  const now = new Date();
  const tz = u.tenantId > 0 ? (peekSnapshot(u.tenantId)?.tz ?? env.USAGE_TZ) : env.USAGE_TZ;
  const day = dayKey(now, tz);

  // [2026-10-13 01:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B14 (D107-17) — MỘT giao dịch: dòng tool_usage + hàng sổ cái token
  // `entry_kind = tool` (tool, tool_kind builtin, units, trục danh tính) + event Hub `tool_usage` 1.2 (tool_kind, ledger_seq). Tool lỗi vẫn
  // một hàng sổ (`units = 0`, `is_error`) để đếm minh bạch. Event Hub giữ nguyên ranh giới R-B2B2C (không thread / người).
  let fresh = false;
  let enqueued = false;
  try {
    const db = getDb();
    const identity = currentUsageIdentity() ?? systemIdentityOf(u.accountId);
    const policy = await resolvePolicy(u.tenantId, now);
    const ownerUserRef = await ownerUserRefOf(u.tenantId, u.accountId); // [2026-10-16 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I3
    const toHub = u.tenantId > 0 && isHubAccount(u.accountId);
    await db.withTx(async (tx) => {
      const r = await tx.run(
        upsertSql({ table: "tool_usage", insert: ["request_id", "tenant_id", "account_id", "thread_id", "turn_id", "step", "tool", "provider", "model", "unit", "units", "latency_ms", "ok", "error_code", "provider_cost_usd", "day", "created_at"], conflict: ["request_id"] }, tx.dialect),
        [requestId, u.tenantId, u.accountId, u.threadId ?? null, u.turnId ?? null, u.callId, u.tool, u.provider, u.model ?? null, u.unit, u.units, Math.max(0, Math.round(u.latencyMs)), u.ok ? 1 : 0, u.errorCode ?? null, u.providerCostUsd, day, nowIso()],
      );
      if (r.changes === 0) {
        log.debug({ requestId }, "tool_usage đã có dòng này (gọi lại cùng request_id) - bỏ qua");
        return; // đã ghi ở lần gọi trước - không cộng lại counters/spend/event
      }
      fresh = true;
      const w = await appendLedgerRow(tx, {
        tenantId: u.tenantId,
        accountId: u.accountId,
        entryKind: "tool",
        refRequestId: requestId,
        occurredAt: now,
        turnId: u.turnId === undefined || u.turnId === null ? null : String(u.turnId),
        stepNo: /^\d{1,9}$/.test(u.callId) ? Number(u.callId) : 0,
        provider: u.provider,
        model: u.model ?? "",
        costE8: usdToE8(u.providerCostUsd),
        costSource: typeof u.providerCostUsd === "number" ? "provider" : "none",
        tool: u.tool,
        toolKind: "builtin",
        units: u.ok ? u.units : 0,
        isError: !u.ok,
        identity: identity.threadId || !u.threadId ? identity : { ...identity, threadId: u.threadId },
        ownerUserRef,
        ...(u.subjectRef !== undefined ? { subjectRef: u.subjectRef } : {}), // [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B23 — vắng ⇒ phạm vi tệp
        policy,
        // [2026-10-13 02:22 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B8 — event lưu ở hub_event (đọc lại cho Hub, ledger-replay) = event xếp outbox
        hubEvent: u.tenantId > 0 ? (lw) => buildToolUsageEvent(u, requestId, now, lw.seq, "builtin", identity) : undefined,
      });
      if (!toHub || w.duplicate || !w.hubEvent) return;
      enqueued = (await enqueueHubEventTx(tx, u.tenantId, u.accountId, w.hubEvent as unknown as ToolUsageEvent)) !== null;
    });
  } catch (err) {
    log.error({ err, requestId }, "Không ghi được tool_usage (dòng + sổ cái + outbox đã rollback)");
    return;
  }

  if (!fresh || u.tenantId <= 0) return; // sổ vận hành của chủ cell dừng ở đây - không counters/spend/event (những thứ đó là cơ chế THEO TENANT)

  await addUnits({ tenantId: u.tenantId, tool: u.tool, units: u.units, isError: !u.ok, now, tz });
  if (typeof u.providerCostUsd === "number") addSpend(u.tenantId, u.providerCostUsd);
  if (enqueued) kickOutbox();
}

/**
 * [2026-10-13 01:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B14 (T107-17) — một lời gọi tool MCP của site trong lượt ⇒ một hàng sổ
 * `entry_kind = tool`, `tool_kind = mcp` (units 1 khi chạy thật, 0 khi lỗi / dùng gói thay), CÙNG giao dịch với event Hub `tool_usage`
 * (`tool_kind: mcp`, D107-17: cell đếm, Hub định giá theo đơn giá tool của nó). Mọi hàng sổ Hub thấy đều có event ⇒ `ledger_close` (rows,
 * tool_calls) khớp được với Hub. Hub chưa có đơn giá cho tool đó ⇒ nó trả `rejected unknown_tool` cho riêng event này (không ảnh hưởng lô).
 * Nền, không ném, không chặn lượt.
 */
export async function recordMcpToolLedger(i: { tenantId: number; accountId: string; traceId: string; index: number; tool: string; ok: boolean; degraded: boolean }): Promise<void> {
  if (i.tenantId < 0 || !i.accountId || !isDbOpen()) return;
  try {
    const now = new Date();
    const identity = currentUsageIdentity() ?? systemIdentityOf(i.accountId);
    const policy = await resolvePolicy(i.tenantId, now);
    const ownerUserRef = await ownerUserRefOf(i.tenantId, i.accountId); // [2026-10-16 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I3
    const toHub = i.tenantId > 0 && isHubAccount(i.accountId);
    const requestId = `zh-${i.tenantId}-${i.accountId}-${i.traceId}-mcp${i.index}-${i.tool}`.slice(0, 191);
    const units = i.ok && !i.degraded ? 1 : 0;
    const input: ToolUsageInput = { tenantId: i.tenantId, accountId: i.accountId, callId: `mcp${i.index}`, tool: i.tool.slice(0, 64), provider: "site_mcp", unit: "run", units, providerCostUsd: null, latencyMs: 0, ok: i.ok, ...(i.ok ? {} : { errorCode: "mcp_error" }) };
    let enqueued = false;
    await getDb().withTx(async (tx) => {
      const w = await appendLedgerRow(tx, {
        tenantId: i.tenantId,
        accountId: i.accountId,
        entryKind: "tool",
        refRequestId: requestId,
        occurredAt: now,
        turnId: i.traceId,
        stepNo: i.index,
        provider: "site_mcp",
        model: "",
        costE8: null,
        costSource: "none",
        tool: input.tool,
        toolKind: "mcp",
        units,
        isError: !i.ok,
        identity,
        ownerUserRef,
        policy,
        hubEvent: i.tenantId > 0 ? (lw) => buildToolUsageEvent(input, requestId, now, lw.seq, "mcp", identity) : undefined,
      });
      if (!toHub || w.duplicate || !w.hubEvent) return;
      enqueued = (await enqueueHubEventTx(tx, i.tenantId, i.accountId, w.hubEvent as unknown as ToolUsageEvent)) !== null;
    });
    if (enqueued) kickOutbox();
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err), tool: i.tool }, "Không ghi được hàng sổ tool MCP");
  }
}

/**
 * [2026-10-16 03:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-B4 — tool dựng sẵn loại "việc" không tự ghi sổ (schedule_task, send_file, create_*_file…): vòng agent gọi hàm này sau mỗi lần chạy.
 * CHỈ hàng sổ `token_ledger` (tool_kind builtin, provider cell, 1 đơn vị khi ok / 0 khi lỗi): KHÔNG có dòng `tool_usage` và KHÔNG có event Hub
 * (tool không có giá nhà cung cấp). Lưu ý: `ledger_close` đếm cả hàng này — Hub chưa xác nhận khớp với hàng không kèm event (xem checklist 116).
 */
export async function recordBuiltinTaskRun(i: { tenantId: number; accountId: string; traceId: string; index: number; tool: string; ok: boolean }): Promise<void> {
  if (i.tenantId <= 0 || !i.accountId || !isDbOpen()) return;
  try {
    const now = new Date();
    const identity = currentUsageIdentity() ?? systemIdentityOf(i.accountId);
    const policy = await resolvePolicy(i.tenantId, now);
    const ownerUserRef = await ownerUserRefOf(i.tenantId, i.accountId);
    const requestId = `zh-${i.tenantId}-${i.accountId}-${i.traceId}-bt${i.index}-${i.tool}`.slice(0, 191);
    await getDb().withTx(async (tx) => {
      await appendLedgerRow(tx, {
        tenantId: i.tenantId,
        accountId: i.accountId,
        entryKind: "tool",
        refRequestId: requestId,
        occurredAt: now,
        turnId: i.traceId,
        stepNo: i.index,
        provider: "cell",
        model: "",
        costE8: null,
        costSource: "none",
        tool: i.tool.slice(0, 64),
        toolKind: "builtin",
        units: i.ok ? 1 : 0,
        isError: !i.ok,
        identity,
        ownerUserRef,
        policy,
      });
    });
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err), tool: i.tool }, "Không ghi được hàng sổ tool dựng sẵn");
  }
}

/**
 * Bọc một lời gọi nhà cung cấp: đo thời gian, ghi usage cả khi lỗi (`units:0`), NÉM LẠI lỗi gốc cho
 * caller xử lý như trước (không nuốt lỗi - `meterTool` chỉ thêm phép đo, không đổi luồng lỗi).
 */
export async function meterTool<T>(
  meta: Omit<ToolUsageInput, "latencyMs" | "ok" | "units" | "providerCostUsd" | "errorCode">,
  call: () => Promise<{ value: T; units: number; providerCostUsd: number | null; model?: string; provider?: string }>,
): Promise<T> {
  const startedAt = Date.now();
  try {
    const { value, units, providerCostUsd, model, provider } = await call();
    // `provider` ghi đè được: tool đọc/search có CHUỖI nhà cung cấp fallback, provider THẬT đã trả
    // kết quả chỉ biết được SAU khi gọi xong (vd web-search-tool.ts: brave hay duckduckgo mới thắng).
    await recordToolUsage({ ...meta, provider: provider ?? meta.provider, model: model ?? meta.model, units, providerCostUsd, latencyMs: Date.now() - startedAt, ok: true });
    return value;
  } catch (err) {
    await recordToolUsage({
      ...meta,
      units: 0,
      providerCostUsd: null,
      latencyMs: Date.now() - startedAt,
      ok: false,
      errorCode: err instanceof Error ? err.constructor.name || "error" : "error",
    });
    throw err;
  }
}
