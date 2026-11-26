import { pruneExpiredTenantHistory } from "../conversation/history-retention.js";
import { bizcityRollupAllTenantChannels } from "../conversation/memory-rollup.js";
import { bizcityPushPendingMemories } from "../conversation/memory-push.js";
// [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G6/G8b — nhịp tiến hoá tư vấn cùng nhịp rollup
import { bizcityConsultEvolutionTick } from "../conversation/consult-proposals.js";
import { defaultSummaryGenerator } from "../conversation/thread-summarizer.js";
import { env } from "../config/env.js";
import { createLogger } from "../shared/logger.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";
import { sendUsageRows } from "../brain-core/usage/batch-sender.js";
import { getTenant, tenantTargetsCake } from "../tenant/tenant-store.js";
import type { AccountConfig } from "../config/account-store.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";
import { buildBizcityTouch, type TouchOrigin } from "./bizcity-touch.js";
import type { DbExecutor } from "../db/index.js";
import type { HubEvent } from "./events.js";
import { HubClientError, postHubEvent, type HubClientOptions } from "./hub-client.js";
import {
  enqueueOutbox,
  listDueOutbox,
  markOutboxFailed,
  markOutboxSent,
  NON_RETRYABLE_ATTEMPTS,
  outboxStats,
  pruneSentOutbox,
  type OutboxRow,
} from "./outbox-store.js";

const log = createLogger("hub-sink");

/** Event người dùng đang chờ thấy kết quả: gửi trước usage/forward khi hàng đợi dài */
const URGENT_EVENTS = ["owner_capture"] as const;
const URGENT_LIMIT = 10;

/**
 * `hub-sink` (10 §4): điểm phát MỌI event cell → Hub. Ghi outbox trước, worker
 * gửi sau - đường gọi (router tin đến, deliverChatReply, setBotEnabled…) không
 * bao giờ chờ mạng và không bao giờ mất event.
 *
 * Account cell-local (tenant 0) không có Hub ⇒ `emit` là no-op: bản cài đơn
 * chủ chạy y như Libe gốc. `CELL_SECRET` rỗng cũng no-op (chưa đăng ký cell).
 */

export type HubSinkDeps = {
  post?: typeof postHubEvent;
  clientOptions?: HubClientOptions;
  /** Khoảng quét outbox (ms) - test giảm xuống */
  pollMs?: number;
};

let deps: HubSinkDeps = {};
let timer: NodeJS.Timeout | undefined;
let dangChay = false;

/** Cho test/bench tiêm `post` giả hoặc trỏ mock-hub */
export function configureHubSink(next: HubSinkDeps): void {
  deps = { ...deps, ...next };
}

export function hubSinkEnabled(): boolean {
  return Boolean(deps.clientOptions?.cellSecret ?? env.CELL_SECRET);
}

/** Tenant của account có thuộc Hub không (0 = cell-local, không phát event) */
export function isHubAccount(accountId: string): boolean {
  return hubSinkEnabled() && tenantIdOf(accountId) > 0;
}

/**
 * Ghi event vào outbox. Trả id outbox, hoặc null khi account không thuộc tenant
 * Hub. KHÔNG ném lỗi DB ra caller (đường tin đến không được chết vì outbox) -
 * lỗi ghi được log ở mức error vì đó là ca mất event duy nhất còn lại.
 */
export async function emitHubEvent(accountId: string, event: HubEvent): Promise<number | null> {
  const tenantId = accountId ? tenantIdOf(accountId) : (event as { key_id?: number }).key_id ?? 0;
  if (!hubSinkEnabled() || tenantId <= 0) return null;
  try {
    const id = await enqueueOutbox(tenantId, accountId, event);
    // Đánh thức worker sớm thay vì đợi hết chu kỳ quét
    void drainOutbox();
    return id;
  } catch (err) {
    log.error({ err, event: event.event, accountId }, "Không ghi được outbox - event mất");
    return null;
  }
}

/**
 * [2026-10-13 01:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B6/B14 — xếp event vào outbox bằng executor của GIAO DỊCH người gọi
 * (cùng giao dịch với hàng sổ cái token). Lỗi ghi NÉM ra để người gọi rollback cả hàng sổ (khác `emitHubEvent` nuốt lỗi).
 * Không đánh thức worker ở đây - giao dịch chưa commit; người gọi gọi `kickOutbox()` sau commit.
 */
export async function enqueueHubEventTx(tx: DbExecutor, tenantId: number, accountId: string, event: HubEvent): Promise<number | null> {
  if (!hubSinkEnabled() || tenantId <= 0) return null;
  return enqueueOutbox(tenantId, accountId, event, tx);
}

/**
 * [2026-11-26 06:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-5 — phát bizcity_touch@1 SONG SONG inbound_forward khi tenant bật `cake` (D018-2); mặc định không làm gì.
 * Không bao giờ ném lỗi ra đường tin đến: lỗi dựng / đọc tenant chỉ ghi log. Tin vọng của lệnh Cake (origin `cake`, D018-4) không vào đây.
 */
export async function emitCakeTouch(account: Pick<AccountConfig, "id" | "label" | "zaloUid">, msg: ParsedMessage, origin: TouchOrigin, groupName = ""): Promise<number | null> {
  try {
    const keyId = tenantIdOf(account.id);
    if (!hubSinkEnabled() || keyId <= 0 || !(await tenantTargetsCake(keyId))) return null;
    return await emitHubEvent(account.id, { event: "bizcity_touch", ...buildBizcityTouch(account, msg, origin, { groupName }) });
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err), accountId: account.id }, "Không dựng được bizcity_touch - bỏ qua, inbound_forward vẫn đi");
    return null;
  }
}

/** Đánh thức worker outbox (sau commit của giao dịch đã xếp event) */
export function kickOutbox(): void {
  void drainOutbox();
}

/** [2026-10-13 01:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B8 — event đi lô `/zalo-hub/usage` (không qua `/inbound`): llm_usage, tool_usage, ledger_close */
export function isUsageBatchEvent(event: string): boolean {
  return event === "llm_usage" || event === "tool_usage" || event === "ledger_close";
}

/** Chạy `fn` trên mọi phần tử với tối đa `limit` việc cùng lúc; trả số lần `fn` trả true. Không ném: lỗi của một việc đã được `fn` xử lý. */
export async function chayDongThoi<T>(items: readonly T[], limit: number, fn: (item: T) => Promise<boolean>): Promise<number> {
  let next = 0;
  let ok = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      try {
        if (await fn(items[i]!)) ok++;
      } catch (err) {
        log.error({ err }, "Gửi một dòng outbox ném lỗi - dòng giữ nguyên, lượt sau thử lại");
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return ok;
}

/** Gửi một dòng outbox. Trả true khi Hub đã nhận (dòng chuyển `sent`). */
async function guiMot(row: OutboxRow): Promise<boolean> {
  const tenant = await getTenant(row.tenantId);
  // Tenant đã xoá (1c-5) vẫn được gửi ĐÚNG MỘT event của chính nó: `tenant_deleted`
  // (route DELETE /wp/tenants/:id ghi outbox rồi mới đặt status=deleted).
  if (!tenant || (tenant.status === "deleted" && row.event !== "tenant_deleted")) {
    await markOutboxFailed(row.id, NON_RETRYABLE_ATTEMPTS, "tenant không tồn tại/đã xoá");
    return false;
  }
  const post = deps.post ?? postHubEvent;
  try {
    await post(row.payload, { keyId: tenant.keyId, clientInstanceId: tenant.clientInstanceId, accountId: row.accountId }, deps.clientOptions);
    await markOutboxSent(row.id);
    return true;
  } catch (err) {
    const attempts = row.attempts + 1;
    const retryable = err instanceof HubClientError ? err.retryable : true;
    const status = await markOutboxFailed(row.id, retryable ? attempts : NON_RETRYABLE_ATTEMPTS, err instanceof Error ? err.message : String(err));
    if (status === "dead") {
      log.error(
        { outboxId: row.id, event: row.event, attempts, tenantId: row.tenantId, err },
        "Event tới Hub chết sau nhiều lần thử - cần vận hành xem /wp/diagnostics",
      );
    } else {
      log.warn({ outboxId: row.id, event: row.event, attempts, err }, "Gửi Hub thất bại - sẽ thử lại");
    }
    return false;
  }
}

/**
 * Một lượt quét: gửi mọi event đến hạn. An toàn khi gọi chồng (có khoá - lượt
 * chồng trả 0 ngay). Trả số event Hub ĐÃ NHẬN trong lượt (không đếm lần thất bại).
 */
export async function drainOutbox(nowUtc = new Date().toISOString()): Promise<number> {
  if (!hubSinkEnabled() || dangChay) return 0;
  dangChay = true;
  let sent = 0;
  try {
    // [2026-10-13 11:25 PM Johnny Chu - Chu Hoàng Anh] event chủ đang chờ (ghi nhớ vào sổ) đi TRƯỚC: khi hàng đợi dài (Hub chậm), 50 dòng cũ nhất
    // toàn usage ⇒ owner_capture mới không bao giờ tới lượt (2026-10-13: 5.3k dòng chờ, ghi chú không vào sổ). Vẫn tối đa 50 dòng/lượt.
    const urgent = await listDueOutbox(nowUtc, URGENT_LIMIT, URGENT_EVENTS);
    const seen = new Set(urgent.map((r) => r.id));
    const rest = (await listDueOutbox(nowUtc, 50)).filter((r) => !seen.has(r.id));
    const due = [...urgent, ...rest].slice(0, 50);
    // PHASE-0.81 A3.4 + PHASE-0.85 §Z4.3 (C85-2): usage (llm_usage + tool_usage) đi THEO LÔ tới route
    // riêng của Hub, không qua `guiMot` (route `/inbound` từng dòng) như các event khác.
    // [2026-10-13 01:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B8 — + ledger_close (cùng lô, ledger-close@1)
    const isUsage = isUsageBatchEvent;
    // [2026-10-13 11:59 PM Johnny Chu - Chu Hoàng Anh] song song có giới hạn (OUTBOX_CONCURRENCY, mặc định 4; 1 = tuần tự như cũ).
    // Mỗi dòng vẫn tự đánh dấu sent/failed riêng nên một dòng lỗi không kéo theo dòng khác; backoff/dead không đổi.
    const singles = due.filter((r) => !isUsage(r.event));
    sent += await chayDongThoi(singles, env.OUTBOX_CONCURRENCY, guiMot);
    const usage = due.filter((r) => isUsage(r.event));
    if (usage.length > 0) sent += await sendUsageRows(usage, { fetch: deps.clientOptions?.fetchImpl, baseUrl: deps.clientOptions?.baseUrl, cellSecret: deps.clientOptions?.cellSecret });
  } catch (err) {
    log.error({ err }, "Quét outbox lỗi - lần sau thử lại");
  } finally {
    dangChay = false;
  }
  return sent;
}

export function startHubSinkWorker(): void {
  if (timer) return;
  if (!hubSinkEnabled()) {
    log.info("CELL_SECRET trống - hub-sink tắt (bản cài đơn chủ, không qua Hub)");
    return;
  }
  const poll = deps.pollMs ?? 1_000;
  timer = setInterval(() => void drainOutbox(), poll);
  timer.unref();
  // Dọn event đã gửi + lịch sử tenant quá hạn (D-ZA-3) mỗi giờ; lịch sử dọn cả lúc khởi động
  // [2026-10-08 02:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-4 — cùng nhịp mỗi giờ: cuộn gọn tóm tắt quá hạn (không xoá trắng) + cuộn lên tầng kênh (L1, tự gác 1 lần/ngày)
  const prune = setInterval(() => {
    void pruneSentOutbox().catch(() => {});
    void pruneExpiredTenantHistory(Date.now(), defaultSummaryGenerator).catch((err) => log.warn({ err }, "Dọn lịch sử tenant lỗi - thử lại giờ sau"));
    void bizcityRollupAllTenantChannels(defaultSummaryGenerator).catch((err) => log.warn({ err }, "Cuộn tóm tắt kênh lỗi - thử lại giờ sau"));
    // [2026-10-08 11:56 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-8 — fact chờ đẩy về client (chỉ khi site đã có MCP memory.save)
    void bizcityPushPendingMemories().catch((err) => log.warn({ err }, "Đẩy ghi nhớ chờ lỗi - thử lại giờ sau"));
    // [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G6/G8b — chốt kết cục vết tư vấn + báo cáo khoảng trống + đề xuất (1 lần/ngày/tenant, ≤ 5)
    void bizcityConsultEvolutionTick().catch((err) => log.warn({ err }, "Nhịp tiến hoá tư vấn lỗi - thử lại giờ sau"));
  }, 60 * 60_000);
  void pruneExpiredTenantHistory(Date.now(), defaultSummaryGenerator).catch((err) => log.warn({ err }, "Dọn lịch sử tenant lỗi - thử lại giờ sau"));
  prune.unref();
  void drainOutbox();
  log.info({ pollMs: poll, hub: env.HUB_BASE_URL }, "hub-sink worker đã khởi động");
}

export function stopHubSinkWorker(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}

export { outboxStats };
