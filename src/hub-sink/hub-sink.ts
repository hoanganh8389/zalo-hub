import { pruneExpiredTenantHistory } from "../conversation/history-retention.js";
import { env } from "../config/env.js";
import { createLogger } from "../shared/logger.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";
import { sendUsageRows } from "../brain-core/usage/batch-sender.js";
import { getTenant } from "../tenant/tenant-store.js";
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
    await post(row.payload, { keyId: tenant.keyId, clientInstanceId: tenant.clientInstanceId }, deps.clientOptions);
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
    const due = await listDueOutbox(nowUtc, 50);
    // PHASE-0.81 A3.4 + PHASE-0.85 §Z4.3 (C85-2): usage (llm_usage + tool_usage) đi THEO LÔ tới route
    // riêng của Hub, không qua `guiMot` (route `/inbound` từng dòng) như các event khác.
    const isUsage = (event: string): boolean => event === "llm_usage" || event === "tool_usage";
    for (const row of due) {
      if (!isUsage(row.event) && (await guiMot(row))) sent++;
    }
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
  const prune = setInterval(() => {
    void pruneSentOutbox().catch(() => {});
    void pruneExpiredTenantHistory().catch((err) => log.warn({ err }, "Dọn lịch sử tenant lỗi - thử lại giờ sau"));
  }, 60 * 60_000);
  void pruneExpiredTenantHistory().catch((err) => log.warn({ err }, "Dọn lịch sử tenant lỗi - thử lại giờ sau"));
  prune.unref();
  void drainOutbox();
  log.info({ pollMs: poll, hub: env.HUB_BASE_URL }, "hub-sink worker đã khởi động");
}

export function stopHubSinkWorker(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}

export { outboxStats };
