/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 09:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B4 (doc 52 §6.1, §6.3) — new file: gửi BẢN CHỦ SỐ của ops-day@1 (chỉ đếm) cell → Hub → site BrainLedger.
//
// Cùng khuôn activity-day (activity-rollup.ts): mỗi nhịp 10 phút, mọi (tenant > 0, số) có lượt hoặc việc nền hôm nay / hôm qua ⇒ dựng bản chủ số, băm, gửi khi
// băm khác lần trước; trạng thái gửi ở `activity_day_sent` với account_id = "<số>#ops" (không bảng mới, không đụng hàng activity-day). Hub / site chưa có route
// (404) ⇒ lùi dần, không ảnh hưởng gì khác. Không ném.
import { env } from "../config/env.js";
import { botTimeZone } from "../config/runtime-tuning-settings.js";
import { getDb, nowIso } from "../db/index.js";
import { upsertSql } from "../db/sql.js";
import { backoffMs } from "../hub-sink/outbox-store.js";
import { todayKey } from "../shared/zone-time.js";
import { authAccountFor } from "../brain-core/ledger/client-ledger-sender.js";
import { prevDay, dayBoundsUtc } from "../brain-core/activity/activity-rollup.js";
import { brainLogger } from "../brain-core/log.js";
import { buildOpsDay, opsDayHash, ownerCopy, type OpsDayOwner } from "./ops-day.js";
import { guruDayRows, gurusBlock } from "./guru-feedback.js"; // [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL1 (C-BM2)

const log = brainLogger("ops-day");
const TIMEOUT_MS = 15_000;
export const OPS_SENT_SUFFIX = "#ops";

export const opsDayUrl = (baseUrl = env.HUB_BASE_URL): string => `${baseUrl.replace(/\/+$/, "")}/zalo-hub/ops-day`;

type Deps = { fetch?: typeof fetch; baseUrl?: string; cellSecret?: string; now?: Date; tz?: string };
type SentRow = { payload_hash: string; attempts: number; next_at: string; state: string };

const wireId = (id: string): number | string => (/^\d{1,15}$/.test(id) ? Number(id) : id);

/** the owner copy of one (tenant, number, day); null when the number had neither a turn nor a planned job that day */
export async function ownerOpsDay(tenantId: number, accountId: string, day: string, tz: string): Promise<OpsDayOwner | null> {
  const d = await buildOpsDay({ tenantId, accountId }, day, tz);
  if (!d.metrics.measured.turns && !d.metrics.measured.jobs) return null;
  // [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL1 (doc 35 C-BM2) — khối `gurus` (tuỳ chọn) từ guru_day_counters của (tenant, ngày, số); đọc hỏng ⇒ gửi như cũ
  const gurus = await guruDayRows(tenantId, day, accountId).then(gurusBlock).catch(() => []);
  return ownerCopy(d, tenantId, accountId, gurus);
}

export async function syncOpsDay(tenantId: number, accountId: string, day: string, deps: Deps = {}): Promise<"sent" | "unchanged" | "wait" | "failed" | "skipped"> {
  const now = deps.now ?? new Date();
  const secret = deps.cellSecret ?? env.CELL_SECRET;
  if (!secret) return "skipped";
  const o = await ownerOpsDay(tenantId, accountId, day, deps.tz ?? botTimeZone());
  if (!o) return "skipped";
  const db = getDb();
  const key = `${accountId}${OPS_SENT_SUFFIX}`;
  const hash = opsDayHash(o);
  const prev = await db.get<SentRow>("SELECT payload_hash, attempts, next_at, state FROM activity_day_sent WHERE tenant_id = ? AND account_id = ? AND day = ?", [tenantId, key, day]);
  if (prev && prev.payload_hash === hash && prev.state === "ok") return "unchanged";
  if (prev && prev.next_at && prev.next_at > now.toISOString()) return "wait";
  const attempts = (prev?.attempts ?? 0) + 1;
  const COLS = ["tenant_id", "account_id", "day", "payload_hash", "state", "attempts", "next_at", "sent_at", "last_error"];
  const upsert = upsertSql({ table: "activity_day_sent", insert: COLS, conflict: ["tenant_id", "account_id", "day"], update: Object.fromEntries(COLS.slice(3).map((c) => [c, `EXCLUDED.${c}`])) }, db.dialect);
  const save = async (state: string, p: { hash?: string; error?: string | null; nextAt?: string; sent?: boolean }) =>
    db.run(upsert, [tenantId, key, day, p.hash ?? prev?.payload_hash ?? "", state, state === "ok" ? 0 : attempts, p.nextAt ?? "", p.sent ? nowIso() : null, p.error ?? null]);
  const auth = await authAccountFor(tenantId, accountId);
  if (!auth) {
    await save("no_auth_account", { nextAt: new Date(now.getTime() + 15 * 60_000).toISOString(), error: "no active bridge account of this tenant on the cell" });
    return "failed";
  }
  const body = { ...o, key_id: tenantId, account_id: wireId(accountId), auth_account_id: wireId(auth), idempotency_key: `od:${tenantId}:${accountId}:${day}:${hash.slice(0, 12)}` };
  try {
    const res = await (deps.fetch ?? globalThis.fetch)(opsDayUrl(deps.baseUrl), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${secret}`, "x-bizcity-key-id": String(tenantId), "x-bizcity-cell-id": env.CELL_ID, "x-bizcity-request-id": body.idempotency_key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json = (await res.json().catch(() => null)) as { ok?: boolean; duplicate?: boolean; code?: string } | null;
    if (res.status === 200 && json && (json.ok === true || json.duplicate === true)) {
      await save("ok", { hash, sent: true });
      return "sent";
    }
    await save(res.status === 404 ? "no_route" : "backoff", { nextAt: new Date(now.getTime() + backoffMs(attempts)).toISOString(), error: `http ${res.status} ${json?.code ?? ""}`.trim() });
    if (attempts === 1 || attempts % 20 === 0) log.warn({ tenantId, status: res.status, attempts }, "Gói ops-day chưa được nhận - giữ lại, thử sau");
    return "failed";
  } catch (err) {
    await save("backoff", { nextAt: new Date(now.getTime() + backoffMs(attempts)).toISOString(), error: `transport: ${err instanceof Error ? err.message : String(err)}`.slice(0, 500) });
    return "failed";
  }
}

let busy = false;

/** one beat (with the activity-day beat): every (tenant > 0, number) with a turn TODAY or YESTERDAY ⇒ sync both days. Returns the number sent. Never throws. */
export async function opsDayTick(deps: Deps = {}): Promise<number> {
  if (busy || !(deps.cellSecret ?? env.CELL_SECRET)) return 0;
  busy = true;
  let sent = 0;
  try {
    const now = deps.now ?? new Date();
    const tz = deps.tz ?? botTimeZone();
    const today = todayKey(tz, now);
    const { from } = dayBoundsUtc(prevDay(today), tz);
    const pairs = await getDb().all<{ tenant_id: number; account_id: string }>("SELECT DISTINCT tenant_id, account_id FROM agent_turns WHERE tenant_id > 0 AND created_at >= ? LIMIT 5000", [from]);
    for (const p of pairs) {
      for (const day of [prevDay(today), today]) {
        if ((await syncOpsDay(Number(p.tenant_id), String(p.account_id), day, { ...deps, now, tz })) === "sent") sent++;
      }
    }
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Nhịp ops-day lỗi - lần sau thử lại");
  } finally {
    busy = false;
  }
  return sent;
}
