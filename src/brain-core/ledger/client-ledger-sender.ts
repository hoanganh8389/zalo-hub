/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 01:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B13 — mục đích outbox `client_ledger`: bản chiếu sổ cái cho site (usage-ledger@1)
//
// Cell → `POST <HUB>/zalo-hub/usage-ledger` (Bearer cell secret) → Hub chuyển nguyên → site `usage/ledger-ingest`. Fixture
// s107/usage-ledger.v1.json. Một lô ≤ 200 hàng của MỘT (tenant, account), theo `account_seq`. Bản chiếu cho KHÁCH: không có
// cost_usd, token thật / prompt / completion, markup_pct, nội dung, WP user id thô.
//
// Nơi giữ bền là CHÍNH sổ cái (không chép hàng sang bảng outbox): đầu sổ account giữ `client_acked_seq` + trạng thái gửi
// (`client_state`, số lần, hạn thử lại). Như vậy "gửi lại từ gap" chỉ là lùi `client_acked_seq`, và không hàng nào mất khi
// site / Hub chưa có route: 404 / 5xx / mạng ⇒ lùi dần, giữ nguyên. Web home (`web-<key>`) không có bridge ở Hub ⇒ xác thực
// bằng một số Zalo đang bật của cùng tenant trên cell này; không có số nào ⇒ `no_auth_account`, giữ hàng, thử lại sau.
import { env } from "../../config/env.js";
import { getDb, nowIso } from "../../db/index.js";
import { backoffMs } from "../../hub-sink/outbox-store.js";
import { brainLogger } from "../log.js";
import { fixed, type LedgerDbRow } from "./ledger-math.js";
import { LEDGER_COLUMNS } from "./ledger-store.js";
import { isLedgerWebAccount } from "./usage-identity.js";

const log = brainLogger("client-ledger");

export const USAGE_LEDGER_CONTRACT = "usage-ledger@1";
export const CLIENT_LEDGER_BATCH_MAX = 200;
const TIMEOUT_MS = 15_000;
/** Không có số để xác thực: thử lại mỗi 15 phút (số có thể vừa đăng nhập) */
const NO_AUTH_RETRY_MS = 15 * 60_000;

export type UsageLedgerRow = {
  account_seq: number;
  kind: string;
  at: string;
  row_ref: string;
  platform: string;
  account_id: string;
  channel_ref: string;
  thread_ref: string | null;
  turn_ref: string | null;
  actor_role: string;
  actor_user_hash: string | null;
  contact_ref: string | null;
  surface: string;
  model: string;
  tool: string | null;
  tool_kind: string | null;
  units: string;
  billed_tokens: number;
  billed_usd: string | null;
  is_error: 0 | 1;
  /** [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B24 — tệp mà hàng phục vụ (`TL-…` / `file:…`); VẮNG khi null ⇒ lô cũ y hệt, site cũ bỏ qua khoá lạ */
  subject_ref?: string;
};

export type UsageLedgerBatch = {
  contract: typeof USAGE_LEDGER_CONTRACT;
  key_id: number;
  account_id: number | string;
  auth_account_id: number | string;
  idempotency_key: string;
  from_account_seq: number;
  to_account_seq: number;
  rows: UsageLedgerRow[];
};

const wireId = (id: string): number | string => (/^\d{1,15}$/.test(id) ? Number(id) : id);

/** Thuần: phép chiếu MỘT hàng sổ sang bản sao site (hàng tool: billed_usd null - site nhân đơn giá Hub, D107-19) */
export function projectForClient(r: LedgerDbRow): UsageLedgerRow {
  const llm = r.entry_kind !== "tool";
  return {
    account_seq: Number(r.account_seq),
    kind: r.entry_kind,
    at: r.occurred_at,
    row_ref: String(r.row_hash).slice(-8),
    platform: r.platform,
    account_id: String(r.account_id),
    channel_ref: r.channel_ref,
    thread_ref: r.thread_id ?? null,
    turn_ref: r.turn_id ?? null,
    actor_role: r.actor_role,
    actor_user_hash: r.actor_user_hash ?? null,
    contact_ref: r.contact_ref ?? null,
    surface: r.surface,
    model: r.model,
    tool: r.tool ?? null,
    tool_kind: r.tool_kind ?? null,
    units: fixed(BigInt(r.units_e4 ?? 0), 4)!,
    billed_tokens: Number(r.billed_tokens),
    billed_usd: llm && r.revenue_e8 !== null && r.revenue_e8 !== undefined ? fixed(BigInt(r.revenue_e8), 8) : null,
    is_error: Number(r.is_error) ? 1 : 0,
    ...(r.subject_ref ? { subject_ref: r.subject_ref } : {}), // [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B24 — chỉ khi khác null
  };
}

/** Thuần: một lô usage-ledger@1 (đúng thứ tự khoá của fixture) */
export function buildUsageLedgerBatch(tenantId: number, accountId: string, authAccountId: string, rows: LedgerDbRow[]): UsageLedgerBatch {
  const proj = rows.map(projectForClient);
  const from = proj[0]?.account_seq ?? 0;
  const to = proj[proj.length - 1]?.account_seq ?? 0;
  return {
    contract: USAGE_LEDGER_CONTRACT,
    key_id: tenantId,
    account_id: wireId(accountId),
    auth_account_id: wireId(authAccountId),
    idempotency_key: `ul:${tenantId}:${accountId}:${from}-${to}`,
    from_account_seq: from,
    to_account_seq: to,
    rows: proj,
  };
}

export function usageLedgerUrl(baseUrl = env.HUB_BASE_URL): string {
  return `${baseUrl.replace(/\/+$/, "")}/zalo-hub/usage-ledger`;
}

/** Số dùng để xác thực lô: chính account khi là số Zalo; web home ⇒ một số đang bật bất kỳ của tenant (ưu tiên đang connected) */
export async function authAccountFor(tenantId: number, accountId: string): Promise<string | null> {
  if (!isLedgerWebAccount(accountId)) return accountId;
  const r = await getDb().get<{ id: string }>(
    "SELECT id FROM accounts WHERE tenant_id = ? AND enabled = 1 AND id NOT LIKE 'web-%' ORDER BY CASE WHEN status = 'connected' THEN 0 ELSE 1 END, created_at ASC LIMIT 1",
    [tenantId],
  );
  return r?.id ?? null;
}

type Head = { tenant_id: number; account_id: string; last_account_seq: number; client_acked_seq: number; client_attempts: number };

type Deps = { fetch?: typeof fetch; baseUrl?: string; cellSecret?: string; now?: () => number };

async function setState(h: Head, patch: { acked?: number; state: string; attempts: number; nextAt: string; error?: string | null }): Promise<void> {
  const now = nowIso();
  if (patch.acked !== undefined) {
    await getDb().run(
      "UPDATE token_ledger_account_heads SET client_acked_seq = ?, client_acked_at = ?, client_state = ?, client_attempts = ?, client_next_at = ?, client_last_error = ?, updated_at = ? WHERE tenant_id = ? AND account_id = ?",
      [patch.acked, now, patch.state, patch.attempts, patch.nextAt, patch.error ?? null, now, h.tenant_id, h.account_id],
    );
    return;
  }
  await getDb().run(
    "UPDATE token_ledger_account_heads SET client_state = ?, client_attempts = ?, client_next_at = ?, client_last_error = ?, updated_at = ? WHERE tenant_id = ? AND account_id = ?",
    [patch.state, patch.attempts, patch.nextAt, (patch.error ?? null)?.slice(0, 500) ?? null, now, h.tenant_id, h.account_id],
  );
}

type SiteAnswer = { ok?: boolean; duplicate?: boolean; acked_to_account_seq?: unknown; gap_from_account_seq?: unknown; code?: string };

/** Gửi MỘT lô của một account. Trả số hàng site đã xác nhận mới. Không ném. */
export async function sendAccountBatch(h: Head, deps: Deps = {}): Promise<number> {
  const nowMs = (deps.now ?? Date.now)();
  const retryAt = (attempts: number) => new Date(nowMs + backoffMs(attempts)).toISOString();
  const auth = await authAccountFor(Number(h.tenant_id), h.account_id);
  if (!auth) {
    await setState(h, { state: "no_auth_account", attempts: Number(h.client_attempts), nextAt: new Date(nowMs + NO_AUTH_RETRY_MS).toISOString(), error: "no active bridge account of this tenant on the cell" });
    return 0;
  }
  const rows = await getDb().all<LedgerDbRow>(
    `SELECT ${LEDGER_COLUMNS} FROM token_ledger WHERE tenant_id = ? AND account_id = ? AND account_seq > ? ORDER BY account_seq ASC LIMIT ${CLIENT_LEDGER_BATCH_MAX}`,
    [h.tenant_id, h.account_id, h.client_acked_seq],
  );
  if (rows.length === 0) {
    // hàng đã xoá theo hạn / acked lùi quá xa: không có gì để gửi - đánh dấu xong tới đầu sổ
    await setState(h, { acked: Number(h.last_account_seq), state: "ok", attempts: 0, nextAt: "" });
    return 0;
  }
  const batch = buildUsageLedgerBatch(Number(h.tenant_id), h.account_id, auth, rows);
  const attempts = Number(h.client_attempts) + 1;
  let res: Response;
  let json: SiteAnswer | null;
  try {
    res = await (deps.fetch ?? globalThis.fetch)(usageLedgerUrl(deps.baseUrl), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${deps.cellSecret ?? env.CELL_SECRET}`,
        "x-bizcity-key-id": String(h.tenant_id),
        "x-bizcity-cell-id": env.CELL_ID,
        "x-bizcity-request-id": batch.idempotency_key,
      },
      body: JSON.stringify(batch),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    json = (await res.json().catch(() => null)) as SiteAnswer | null;
  } catch (err) {
    await setState(h, { state: "backoff", attempts, nextAt: retryAt(attempts), error: `transport: ${err instanceof Error ? err.message : String(err)}` });
    return 0;
  }
  if (res.status === 200 && json && json.duplicate === true) {
    // Hub đã chuyển lô cùng idempotency_key trước đó ⇒ coi là site đã nhận lô này
    await setState(h, { acked: batch.to_account_seq, state: "ok", attempts: 0, nextAt: "" });
    return rows.length;
  }
  if (res.status === 200 && json && json.ok === true) {
    const gap = Number(json.gap_from_account_seq);
    if (Number.isInteger(gap) && gap > 0) {
      // site thiếu từ `gap` ⇒ gửi lại từ đó ngay lượt sau (có thể lùi dưới mốc đã ack: site là bên biết mình thiếu gì)
      await setState(h, { acked: gap - 1, state: "gap", attempts: 0, nextAt: "", error: `gap_from ${gap}` });
      log.warn({ tenantId: h.tenant_id, gapFrom: gap }, "Site báo thiếu hàng sổ - gửi lại từ gap");
      return 0;
    }
    const acked = Number(json.acked_to_account_seq);
    if (Number.isInteger(acked) && acked >= Number(h.client_acked_seq)) {
      await setState(h, { acked: Math.min(acked, Number(h.last_account_seq)), state: "ok", attempts: 0, nextAt: "" });
      return Math.max(0, Math.min(acked, batch.to_account_seq) - Number(h.client_acked_seq));
    }
  }
  // 404 (site / Hub chưa có route), 5xx, 401, phản hồi lạ ⇒ giữ hàng, lùi dần. Không bao giờ bỏ hàng.
  await setState(h, { state: res.status === 404 ? "no_route" : "backoff", attempts, nextAt: retryAt(attempts), error: `http ${res.status} ${json?.code ?? ""}`.trim() });
  if (attempts === 1 || attempts % 20 === 0) log.warn({ tenantId: h.tenant_id, status: res.status, attempts }, "Lô sổ cái cho site chưa được nhận - giữ lại, thử sau");
  return 0;
}

let busy = false;

/** Một lượt: mọi account có hàng chưa ack (tenant > 0) đã đến hạn. Tenant 0 không bao giờ gửi. Không ném. */
export async function drainClientLedger(deps: Deps = {}, limit = 50): Promise<number> {
  if (busy || !(deps.cellSecret ?? env.CELL_SECRET)) return 0;
  busy = true;
  let acked = 0;
  try {
    const now = new Date((deps.now ?? Date.now)()).toISOString();
    const heads = await getDb().all<Head>(
      "SELECT tenant_id, account_id, last_account_seq, client_acked_seq, client_attempts FROM token_ledger_account_heads WHERE tenant_id > 0 AND last_account_seq > client_acked_seq AND (client_next_at = '' OR client_next_at <= ?) ORDER BY client_next_at ASC LIMIT ?",
      [now, limit],
    );
    for (const h of heads) acked += await sendAccountBatch(h, deps);
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Quét sổ cái cho site lỗi - lần sau thử lại");
  } finally {
    busy = false;
  }
  return acked;
}
