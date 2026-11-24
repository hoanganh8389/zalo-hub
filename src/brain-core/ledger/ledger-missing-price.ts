/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 08:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B35 (G6) — "thiếu giá": hàng sổ llm có token nhưng `cost_source = none` (giá vốn 0 vì
// provider không báo `usage.cost` và model chưa có trong bảng giá). Không bao giờ để giá 0 im lặng: (1) `ledgerMissingPrice` liệt kê cho dashboard;
// (2) `backfillMissingCost` là HELPER bù giá sau bằng một hàng `adjust` (chỉ thêm - sổ cái không bao giờ sửa / xoá hàng, hash-chain giữ nguyên).
//
// CÁCH DÙNG `backfillMissingCost` (KHÔNG chạy tự động - người vận hành gọi tay sau khi chắc giá, vd bảng giá model đã có trong catalog):
//   1. xem danh sách: GET /api/ledger/missing-price?range=30d
//   2. với mỗi hàng muốn bù: `await backfillMissingCost({ tenantId, seq, costUsd })`  (costUsd = giá vốn THẬT của hàng đó, > 0)
//      hoặc `await backfillFromCatalog({ tenantId, seq })` khi model đã có trong bảng giá OpenRouter của cell.
//   3. hàng `adjust` mang token 0, giá vốn = costUsd, doanh thu = costUsd × (1 + markup của CHÍNH hàng gốc), ref_request_id = `<gốc>~cost`
//      ⇒ chạy lại cùng hàng là no-op (chống trùng của sổ). Hàng gốc giữ nguyên `cost_source = none`; danh sách "thiếu giá" bỏ qua hàng đã có `adjust`.
//   4. tenant > 0 ⇒ kèm event `llm_usage` 0 token mang đúng phần giá vốn bù (request_id = ref của adjust) để ledger_close cell ↔ Hub vẫn khớp số hàng.
import { getDb, type SqlParam } from "../../db/index.js";
import { enqueueHubEventTx, isHubAccount, kickOutbox } from "../../hub-sink/hub-sink.js";
import { brainLogger } from "../log.js";
import { priceFromCatalog } from "../platform/models-catalog.js";
import { buildLlmUsageEvent, type LlmUsageEvent } from "../usage/usage-event.js";
import { LEDGER_COLUMNS, appendLedgerRow } from "./ledger-store.js";
import { scaledToNumber, usdToE8, type LedgerDbRow } from "./ledger-math.js";
import { rowView, type LedgerRowView } from "./ledger-read.js";
import type { ResolvedPolicy } from "./token-policy.js";
import type { UsageIdentity } from "./usage-identity.js";

const log = brainLogger("ledger-missing-price");
const MAX_SCAN = 5000;
export const COST_BACKFILL_SUFFIX = "~cost";

export type MissingPriceView = {
  rows: number;
  real_tokens: number;
  by_model: { model: string; rows: number; real_tokens: number }[];
  /** mới nhất trước, tối đa `limit` */
  list: LedgerRowView[];
};

async function adjustedRefs(): Promise<Set<string>> {
  const r = await getDb().all<{ ref_request_id: string }>(`SELECT ref_request_id FROM token_ledger WHERE entry_kind = 'adjust' AND ref_request_id LIKE '%${COST_BACKFILL_SUFFIX}'`);
  return new Set(r.map((x) => x.ref_request_id));
}

/** Hàng llm có token mà chưa có giá vốn trong [from, to), chưa được bù; `tenantId` vắng = mọi tenant */
export async function ledgerMissingPrice(from: string, to: string, opts: { tenantId?: number; limit?: number } = {}): Promise<MissingPriceView> {
  const params: SqlParam[] = [from, to];
  if (opts.tenantId !== undefined) params.push(opts.tenantId);
  const raw = await getDb().all<LedgerDbRow>(
    `SELECT ${LEDGER_COLUMNS} FROM token_ledger WHERE entry_kind = 'llm' AND cost_source = 'none' AND real_tokens > 0 AND occurred_at >= ? AND occurred_at < ?${opts.tenantId !== undefined ? " AND tenant_id = ?" : ""} ORDER BY occurred_at DESC LIMIT ${MAX_SCAN}`,
    params,
  );
  const done = await adjustedRefs();
  const open = raw.filter((r) => !done.has(`${r.ref_request_id}${COST_BACKFILL_SUFFIX}`));
  const byModel = new Map<string, { model: string; rows: number; real_tokens: number }>();
  let tokens = 0;
  for (const r of open) {
    const k = r.model || "(trống)";
    const m = byModel.get(k) ?? { model: k, rows: 0, real_tokens: 0 };
    m.rows++;
    m.real_tokens += Number(r.real_tokens);
    tokens += Number(r.real_tokens);
    byModel.set(k, m);
  }
  const limit = Math.max(1, Math.min(200, Math.trunc(opts.limit ?? 50)));
  return {
    rows: open.length,
    real_tokens: tokens,
    by_model: [...byModel.values()].sort((a, b) => b.real_tokens - a.real_tokens).slice(0, 20),
    list: open.slice(0, limit).map(rowView),
  };
}

export type BackfillResult = { ok: true; seq: number } | { ok: false; code: "not_found" | "not_missing_price" | "already_backfilled" | "bad_cost" | "error"; message: string };

/** Bù giá vốn cho MỘT hàng thiếu giá bằng hàng `adjust` (xem đầu file). Không ném. */
export async function backfillMissingCost(i: { tenantId: number; seq: number; costUsd: number; at?: Date }): Promise<BackfillResult> {
  const costE8 = usdToE8(i.costUsd);
  if (costE8 === null || costE8 <= 0n) return { ok: false, code: "bad_cost", message: "costUsd phải là số > 0" };
  try {
    const orig = await getDb().get<LedgerDbRow>(`SELECT ${LEDGER_COLUMNS} FROM token_ledger WHERE tenant_id = ? AND seq = ?`, [i.tenantId, i.seq]);
    if (!orig) return { ok: false, code: "not_found", message: "Không có hàng sổ này" };
    if (orig.entry_kind !== "llm" || orig.cost_source !== "none") return { ok: false, code: "not_missing_price", message: "Hàng này không thiếu giá" };
    const at = i.at ?? new Date();
    const ref = `${orig.ref_request_id}${COST_BACKFILL_SUFFIX}`;
    // mốc chính sách của CHÍNH hàng gốc (doanh thu bù cùng markup, cùng tỷ giá chụp)
    const policy: ResolvedPolicy = { policy: null, source: "none", via: null, policyId: orig.policy_id, markupBp: Number(orig.markup_bp), usdVndRateC: orig.usd_vnd_rate_c === null ? null : Number(orig.usd_vnd_rate_c) };
    const identity: UsageIdentity = {
      platform: orig.platform,
      channelRef: orig.channel_ref,
      threadId: orig.thread_id,
      actorRole: orig.actor_role as UsageIdentity["actorRole"],
      actorUserHash: orig.actor_user_hash,
      contactRef: orig.contact_ref,
      surface: orig.surface,
    };
    const toHub = i.tenantId > 0 && isHubAccount(orig.account_id);
    let written = false;
    let enqueued = false;
    await getDb().withTx(async (tx) => {
      const w = await appendLedgerRow(tx, {
        tenantId: i.tenantId,
        accountId: orig.account_id,
        entryKind: "adjust",
        refRequestId: ref,
        occurredAt: at,
        turnId: orig.turn_id,
        stepNo: Number(orig.step_no),
        provider: orig.provider,
        model: orig.model,
        costE8,
        costSource: "price_table",
        identity,
        ownerUserRef: orig.owner_user_ref ?? null, // [2026-10-16 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I3 — hàng adjust giữ chủ của hàng gốc
        subjectRef: orig.subject_ref ?? null, // [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B23 — hàng adjust giữ tệp của hàng gốc (không lấy phạm vi của worker)
        policy,
        note: `cost_backfill seq=${i.seq}`,
        hubEvent: i.tenantId > 0
          ? (lw) => buildLlmUsageEvent({
              keyId: i.tenantId,
              accountId: orig.account_id,
              turnId: orig.turn_id ?? `adj${i.seq}`,
              purpose: orig.surface === "gpt" || orig.surface === "twinchat" || orig.platform === "web" ? "chat_web" : "bot_zalo",
              provider: orig.provider,
              model: orig.model,
              usage: { prompt_tokens: 0, completion_tokens: 0, cached_tokens: 0, reasoning_tokens: 0, cost_usd: scaledToNumber(costE8, 8) ?? 0 },
              latencyMs: 0,
              at,
              requestId: ref,
              dims: { platform: orig.platform, channel_ref: orig.channel_ref },
              ledger: { billedPromptTokens: 0, billedCompletionTokens: 0, billedTokens: 0, revenueUsd: scaledToNumber(lw.revenueE8, 8) ?? 0, policyId: lw.policyId, markupBp: lw.markupBp, seq: lw.seq, rowHash: lw.rowHash },
            })
          : undefined,
      });
      if (w.duplicate) return;
      written = true;
      if (!toHub || !w.hubEvent) return;
      enqueued = (await enqueueHubEventTx(tx, i.tenantId, orig.account_id, w.hubEvent as unknown as LlmUsageEvent)) !== null;
    });
    if (enqueued) kickOutbox();
    return written ? { ok: true, seq: i.seq } : { ok: false, code: "already_backfilled", message: "Hàng này đã được bù giá trước đó" };
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Không bù được giá vốn");
    return { ok: false, code: "error", message: err instanceof Error ? err.message : String(err) };
  }
}

/** Bù theo bảng giá OpenRouter đang có trong đệm của cell (token của chính hàng gốc). Model chưa có trong bảng giá ⇒ `bad_cost`. */
export async function backfillFromCatalog(i: { tenantId: number; seq: number; at?: Date }): Promise<BackfillResult> {
  const orig = await getDb().get<LedgerDbRow>(`SELECT ${LEDGER_COLUMNS} FROM token_ledger WHERE tenant_id = ? AND seq = ?`, [i.tenantId, i.seq]);
  if (!orig) return { ok: false, code: "not_found", message: "Không có hàng sổ này" };
  const usd = priceFromCatalog(orig.model, Number(orig.prompt_tokens), Number(orig.completion_tokens));
  if (usd === null || usd <= 0) return { ok: false, code: "bad_cost", message: "Model chưa có trong bảng giá của cell" };
  return backfillMissingCost({ tenantId: i.tenantId, seq: i.seq, costUsd: usd, at: i.at });
}
