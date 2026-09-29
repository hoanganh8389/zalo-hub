import { getTuning } from "../config/runtime-tuning-settings.js";
import { createLogger } from "../shared/logger.js";

const log = createLogger("tenant-quota");

/**
 * Hàng công bằng + circuit breaker theo tenant (1c-3) - chống noisy neighbor:
 *
 *   - Semaphore: mỗi tenant tối đa `TENANT_MAX_CONCURRENT_TURNS` lượt agent
 *     đồng thời; vượt thì XẾP HÀNG (không bỏ lượt). Tenant 0 (cell-local) không
 *     giới hạn - bản đơn chủ chạy y như cũ.
 *   - Circuit breaker LLM: `LLM_CIRCUIT_FAILURES` lỗi provider liên tiếp ⇒ mở
 *     mạch `LLM_CIRCUIT_OPEN_SECONDS`; trong lúc mở, lượt bị chặn ngay (không
 *     đốt worker Hub). Hết giờ ⇒ half-open: cho MỘT lượt thử, thành công thì đóng.
 *
 * `on_behalf_denied` KHÔNG tính vào breaker - đó là quyết định của Hub theo
 * gói/quota, xử lý riêng bằng backoff theo account (`on-behalf-backoff.ts`).
 */

type Sem = { active: number; queue: (() => void)[] };
const sems = new Map<number, Sem>();

type Circuit = { failures: number; openUntil: number; halfOpen: boolean };
const circuits = new Map<number, Circuit>();

function semOf(tenantId: number): Sem {
  let s = sems.get(tenantId);
  if (!s) {
    s = { active: 0, queue: [] };
    sems.set(tenantId, s);
  }
  return s;
}

/** Giữ một suất; trả hàm nhả. Tenant 0 nhả ngay không xếp hàng. */
export async function acquireTurnSlot(tenantId: number): Promise<() => void> {
  if (tenantId <= 0) return () => {};
  const s = semOf(tenantId);
  const max = getTuning("TENANT_MAX_CONCURRENT_TURNS");
  if (s.active >= max) {
    await new Promise<void>((resolve) => s.queue.push(resolve));
  }
  s.active++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    s.active--;
    const next = s.queue.shift();
    if (next) next();
    if (s.active === 0 && s.queue.length === 0) sems.delete(tenantId);
  };
}

export class LlmCircuitOpenError extends Error {
  constructor(readonly tenantId: number, readonly retryAtMs: number) {
    super(`circuit open for tenant ${tenantId}`);
    this.name = "LlmCircuitOpenError";
  }
}

/** Ném `LlmCircuitOpenError` khi mạch đang mở; half-open cho đúng một lượt qua. */
export function assertCircuitClosed(tenantId: number, nowMs = Date.now()): void {
  if (tenantId <= 0) return;
  const c = circuits.get(tenantId);
  if (!c || c.openUntil === 0) return;
  if (nowMs < c.openUntil) throw new LlmCircuitOpenError(tenantId, c.openUntil);
  if (c.halfOpen) throw new LlmCircuitOpenError(tenantId, c.openUntil);
  c.halfOpen = true; // lượt này là lượt thử
}

/**
 * [2026-09-27] PHASE-0.80 doc 26 OB-7 — CHỈ ĐỌC: mạch có đang chặn lượt thật không. Lượt "Thử bot" dùng hàm
 * này thay cho `assertCircuitClosed` (hàm đó bật `halfOpen` = nhận làm lượt thử; lượt chạy thử không ghi
 * thành công/thất bại vào mạch ⇒ mạch sẽ kẹt vĩnh viễn).
 */
export function peekCircuit(tenantId: number, nowMs = Date.now()): { open: boolean; retryAtMs?: number } {
  if (tenantId <= 0) return { open: false };
  const c = circuits.get(tenantId);
  if (!c || c.openUntil === 0) return { open: false };
  if (nowMs < c.openUntil || c.halfOpen) return { open: true, retryAtMs: c.openUntil };
  return { open: false };
}

export function recordLlmSuccess(tenantId: number): void {
  if (tenantId <= 0) return;
  const c = circuits.get(tenantId);
  if (c && (c.failures > 0 || c.openUntil > 0)) log.info({ tenantId }, "Mạch LLM đóng lại");
  circuits.delete(tenantId);
}

export function recordLlmFailure(tenantId: number, nowMs = Date.now()): void {
  if (tenantId <= 0) return;
  const c = circuits.get(tenantId) ?? { failures: 0, openUntil: 0, halfOpen: false };
  c.failures++;
  c.halfOpen = false;
  if (c.failures >= getTuning("LLM_CIRCUIT_FAILURES")) {
    c.openUntil = nowMs + getTuning("LLM_CIRCUIT_OPEN_SECONDS") * 1000;
    log.warn({ tenantId, failures: c.failures, openSeconds: getTuning("LLM_CIRCUIT_OPEN_SECONDS") }, "Mở mạch LLM cho tenant");
  }
  circuits.set(tenantId, c);
}

/** Cho /wp/metrics và test */
export function quotaSnapshot(): { tenants: { tenantId: number; active: number; queued: number; circuitOpen: boolean }[] } {
  const ids = new Set([...sems.keys(), ...circuits.keys()]);
  return {
    tenants: [...ids].map((tenantId) => {
      const s = sems.get(tenantId);
      const c = circuits.get(tenantId);
      return {
        tenantId,
        active: s?.active ?? 0,
        queued: s?.queue.length ?? 0,
        circuitOpen: Boolean(c && c.openUntil > Date.now()),
      };
    }),
  };
}

export function resetTenantQuota(): void {
  sems.clear();
  circuits.clear();
}
