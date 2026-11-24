/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 01:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B6/B11/B14 — ghi MỘT hàng sổ cái token trong giao dịch của người gọi
//
// Người gọi (`recordLlmUsage`, `recordToolUsage`, lời gọi MCP) mở `withTx` và gọi `appendLedgerRow(tx, …)` rồi xếp sự kiện Hub
// vào outbox bằng CÙNG `tx` ⇒ sổ và sự kiện không bao giờ lệch: không hàng sổ thì không sự kiện, outbox lỗi thì cả hàng sổ
// rollback. Thứ tự trong giao dịch: chống trùng theo (tenant, ref_request_id, entry_kind) → khoá đầu sổ tenant (MySQL
// `SELECT … FOR UPDATE`; SQLite đã `BEGIN IMMEDIATE`) → khoá đầu sổ account → tính số nguyên → băm → INSERT → cập nhật hai đầu sổ.
// Mốc chính sách được giải TRƯỚC giao dịch (truyền vào) - SQLite chặn getDb() bên trong withTx.
import type { DbExecutor } from "../../db/index.js";
import { upsertSql } from "../../db/sql.js";
import {
  billedPart,
  canonicalOf,
  GENESIS_HASH,
  revenueE8,
  rowHash,
  type ActivityClass,
  type ActivityCode,
  type CostSource,
  type EntryKind,
  type EventKind,
  type LedgerDbRow,
  type ThreadKind,
  type ToolKind,
} from "./ledger-math.js";
import { activityClassOfTool, eventKindOf, threadKindOf } from "../activity/meter-registry.js";
import { bizcityCurrentUsageSubject, bizcityUsageSubjectOf } from "../usage/subject-context.js"; // [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B23
import type { ResolvedPolicy } from "./token-policy.js";
import type { UsageIdentity } from "./usage-identity.js";

export type LedgerAppendInput = {
  tenantId: number;
  accountId: string;
  entryKind: EntryKind;
  refRequestId: string;
  occurredAt: Date;
  turnId: string | null;
  stepNo: number;
  provider: string;
  model: string;
  promptTokens?: number;
  completionTokens?: number;
  cachedTokens?: number;
  reasoningTokens?: number;
  /** giá vốn THẬT (e8); null = không biết (tool không báo giá) */
  costE8: bigint | null;
  costSource: CostSource;
  tool?: string | null;
  toolKind?: ToolKind | null;
  units?: number;
  isError?: boolean;
  identity: UsageIdentity;
  policy: ResolvedPolicy;
  note?: string;
  /**
   * [2026-10-15 03:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B1/B2 — đo hoạt động. Vắng ⇒ suy ra: thread_kind/event_kind từ danh tính (adapter nói rõ thì thắng, nền tảng
   * quyết mặc định), activity_class từ bảng công cụ (hàng `tool`). `activityCode` chỉ cho hàng `entry_kind = activity`. Hàng `adjust`/`reversal` KHÔNG được gắn nhãn.
   */
  threadKind?: ThreadKind;
  eventKind?: EventKind;
  /** // [2026-10-16 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I3 — `user_ref` của chủ số lúc ghi (tra TRƯỚC giao dịch bằng `ownerUserRefOf`); vắng ⇒ danh tính, rồi null */
  ownerUserRef?: string | null;
  /**
   * [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B23 — tệp mà hàng phục vụ (`TL-<id>` / `file:<msgId>`). `undefined` ⇒ phạm vi
   * `bizcityWithUsageSubject` đang chạy (subject-context.ts), ngoài phạm vi ⇒ null. `null` tường minh ⇒ không gắn. Sai dạng ⇒ null.
   */
  subjectRef?: string | null;
  activityClass?: ActivityClass;
  activityCode?: ActivityCode;
  /**
   * [2026-10-13 02:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B8 — dựng event Hub của hàng (cần seq + băm vừa tính). Event được LƯU vào
   * `hub_event` (đọc lại cho Hub, fixture ledger-replay) và trả về để người gọi xếp outbox - một object, hai nơi, không lệch.
   */
  hubEvent?: (w: Omit<LedgerAppended, "duplicate" | "hubEvent">) => Record<string, unknown> | null;
};

export type LedgerAppended = {
  duplicate: false;
  seq: number;
  accountSeq: number;
  rowHash: string;
  policyId: number | null;
  markupBp: number;
  billedPromptTokens: number;
  billedCompletionTokens: number;
  billedTokens: number;
  costE8: bigint | null;
  revenueE8: bigint | null;
  /** event Hub đã lưu ở `hub_event` (null khi người gọi không dựng) */
  hubEvent: Record<string, unknown> | null;
};

export type LedgerAppendResult = LedgerAppended | { duplicate: true; seq: number };

const forUpdate = (x: DbExecutor) => (x.dialect === "mysql" ? " FOR UPDATE" : "");

export async function appendLedgerRow(tx: DbExecutor, i: LedgerAppendInput): Promise<LedgerAppendResult> {
  const dup = await tx.get<{ seq: number }>("SELECT seq FROM token_ledger WHERE tenant_id = ? AND ref_request_id = ? AND entry_kind = ?", [i.tenantId, i.refRequestId, i.entryKind]);
  if (dup) return { duplicate: true, seq: Number(dup.seq) };
  const now = i.occurredAt.toISOString();

  await tx.run(upsertSql({ table: "token_ledger_heads", insert: ["tenant_id", "last_seq", "last_hash", "updated_at"], conflict: ["tenant_id"] }, tx.dialect), [i.tenantId, 0, GENESIS_HASH, now]);
  const head = await tx.get<{ last_seq: number; last_hash: string }>(`SELECT last_seq, last_hash FROM token_ledger_heads WHERE tenant_id = ?${forUpdate(tx)}`, [i.tenantId]);
  await tx.run(
    upsertSql({ table: "token_ledger_account_heads", insert: ["tenant_id", "account_id", "last_account_seq", "client_acked_seq", "client_state", "client_attempts", "client_next_at", "updated_at"], conflict: ["tenant_id", "account_id"] }, tx.dialect),
    [i.tenantId, i.accountId, 0, 0, "pending", 0, "", now],
  );
  const acc = await tx.get<{ last_account_seq: number }>(`SELECT last_account_seq FROM token_ledger_account_heads WHERE tenant_id = ? AND account_id = ?${forUpdate(tx)}`, [i.tenantId, i.accountId]);

  const seq = Number(head?.last_seq ?? 0) + 1;
  const accountSeq = Number(acc?.last_account_seq ?? 0) + 1;
  const prevHash = head?.last_hash || GENESIS_HASH;
  const bp = i.policy.markupBp;
  const llm = i.entryKind !== "tool";
  const measured = i.entryKind === "llm" || i.entryKind === "tool" || i.entryKind === "activity";
  const prompt = Math.max(0, Math.trunc(i.promptTokens ?? 0));
  const completion = Math.max(0, Math.trunc(i.completionTokens ?? 0));
  const bPrompt = llm ? billedPart(prompt, bp) : 0;
  const bCompletion = llm ? billedPart(completion, bp) : 0;
  // Hàng tool: tiền tool do Hub định giá theo đơn giá tool × units cell đếm (D107-19) ⇒ revenue null ở cell
  const rev = llm && i.costE8 !== null ? revenueE8(i.costE8, bp) : null;
  const row: LedgerDbRow = {
    tenant_id: i.tenantId,
    seq,
    account_id: i.accountId,
    account_seq: accountSeq,
    entry_kind: i.entryKind,
    ref_request_id: i.refRequestId,
    occurred_at: now,
    platform: i.identity.platform,
    channel_ref: i.identity.channelRef,
    thread_id: i.identity.threadId,
    turn_id: i.turnId,
    step_no: Math.max(0, Math.trunc(i.stepNo)),
    actor_role: i.identity.actorRole,
    actor_user_hash: i.identity.actorUserHash,
    contact_ref: i.identity.contactRef,
    surface: i.identity.surface,
    provider: i.provider,
    model: i.model,
    tool: i.tool ?? null,
    tool_kind: i.toolKind ?? null,
    units_e4: Math.round(Math.max(0, i.units ?? 0) * 1e4),
    is_error: i.isError ? 1 : 0,
    prompt_tokens: prompt,
    completion_tokens: completion,
    cached_tokens: Math.max(0, Math.trunc(i.cachedTokens ?? 0)),
    reasoning_tokens: Math.max(0, Math.trunc(i.reasoningTokens ?? 0)),
    real_tokens: prompt + completion,
    policy_id: i.policy.policyId,
    markup_bp: bp,
    usd_vnd_rate_c: i.policy.usdVndRateC,
    billed_prompt_tokens: bPrompt,
    billed_completion_tokens: bCompletion,
    billed_tokens: bPrompt + bCompletion,
    cost_e8: i.costE8,
    cost_source: i.costSource,
    revenue_e8: rev,
    note: (i.note ?? "").slice(0, 500),
    owner_user_ref: i.ownerUserRef ?? i.identity.ownerUserRef ?? null,
    subject_ref: bizcityUsageSubjectOf(i.subjectRef === undefined ? bizcityCurrentUsageSubject() : i.subjectRef), // [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B23
    thread_kind: measured ? (i.threadKind ?? threadKindOf(i.identity.platform, i.identity.threadKind)) : null,
    event_kind: measured ? (i.eventKind ?? eventKindOf(i.identity.platform, i.identity.eventKind)) : null,
    activity_class: i.entryKind === "tool" ? (i.activityClass ?? activityClassOfTool(i.tool)) : null,
    activity_code: i.entryKind === "activity" ? (i.activityCode ?? null) : null,
    prev_hash: prevHash,
    row_hash: "",
  };
  row.row_hash = rowHash(prevHash, canonicalOf(row));
  const result: Omit<LedgerAppended, "duplicate" | "hubEvent"> = {
    seq,
    accountSeq,
    rowHash: row.row_hash,
    policyId: i.policy.policyId,
    markupBp: bp,
    billedPromptTokens: bPrompt,
    billedCompletionTokens: bCompletion,
    billedTokens: bPrompt + bCompletion,
    costE8: i.costE8,
    revenueE8: rev,
  };
  const hubEvent = i.hubEvent ? i.hubEvent(result) : null;

  const cols = Object.keys(row) as (keyof LedgerDbRow)[];
  const values = cols.map((c) => {
    const v = row[c];
    // e8 của mọi số tiền thực tế < 2^53 ⇒ Number giữ đúng tuyệt đối; hai driver cùng nhận number
    return typeof v === "bigint" ? Number(v) : (v as string | number | null);
  });
  await tx.run(`INSERT INTO token_ledger (${cols.join(", ")}, hub_event) VALUES (${cols.map(() => "?").join(", ")}, ?)`, [...values, hubEvent ? JSON.stringify(hubEvent) : null]);
  await tx.run("UPDATE token_ledger_heads SET last_seq = ?, last_hash = ?, updated_at = ? WHERE tenant_id = ?", [seq, row.row_hash, now, i.tenantId]);
  await tx.run("UPDATE token_ledger_account_heads SET last_account_seq = ?, last_at = ?, updated_at = ? WHERE tenant_id = ? AND account_id = ?", [accountSeq, now, now, i.tenantId, i.accountId]);
  return { duplicate: false, ...result, hubEvent };
}

/** Một hàng sổ đọc từ DB (BIGINT của MySQL có thể là chuỗi - `canonicalOf` ép kiểu) */
// [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B23 — + subject_ref (migration 060)
export const LEDGER_COLUMNS =
  "tenant_id, seq, account_id, account_seq, entry_kind, ref_request_id, occurred_at, platform, channel_ref, thread_id, turn_id, step_no, actor_role, actor_user_hash, contact_ref, surface, provider, model, tool, tool_kind, units_e4, is_error, prompt_tokens, completion_tokens, cached_tokens, reasoning_tokens, real_tokens, policy_id, markup_bp, usd_vnd_rate_c, billed_prompt_tokens, billed_completion_tokens, billed_tokens, cost_e8, cost_source, revenue_e8, note, thread_kind, event_kind, activity_class, activity_code, owner_user_ref, subject_ref, prev_hash, row_hash";
