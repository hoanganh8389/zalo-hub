import { getTuning } from "../config/runtime-tuning-settings.js";

/**
 * Lùi theo ACCOUNT khi bị từ chối (10 §6): không gọi lại LLM trong `ON_BEHALF_DENIED_BACKOFF_MINUTES`, tin vẫn
 * forward về CRM (fail closed giữ dữ liệu - R-B2B2C-ZH §6). Không retry vòng lặp.
 *
 * PHASE-0.81 A1.5: lượt tenant không còn đi Branch 21 on-behalf (D-S81-1) nên nguồn `403 on_behalf_denied` từ Hub đã
 * hết; từ chối thương mại nay đến từ cổng snapshot C-1 (`bot-gate.ts`, kiểm lại MỖI tin - không cần lùi). Giữ cơ chế
 * lùi (tên mới `markTenantDenied`/`tenantDeniedReason`, tên cũ là alias) cho lời gọi Hub-relay còn trả 403 này.
 */

const denied = new Map<string, { until: number; reason: string }>();

export function markOnBehalfDenied(accountId: string, reason: string, nowMs = Date.now()): void {
  denied.set(accountId, { until: nowMs + getTuning("ON_BEHALF_DENIED_BACKOFF_MINUTES") * 60_000, reason });
}

export const markTenantDenied = markOnBehalfDenied;

/** Lý do đang bị lùi, hoặc null nếu được gọi LLM */
export function onBehalfBackoffReason(accountId: string, nowMs = Date.now()): string | null {
  const d = denied.get(accountId);
  if (!d) return null;
  if (nowMs >= d.until) {
    denied.delete(accountId);
    return null;
  }
  return d.reason;
}

export const tenantDeniedReason = onBehalfBackoffReason;

export function clearOnBehalfBackoff(accountId?: string): void {
  if (accountId) denied.delete(accountId);
  else denied.clear();
}

/** Lỗi provider nhận diện được là on-behalf bị từ chối (403 + code) */
export class OnBehalfDeniedError extends Error {
  constructor(readonly reason: string) {
    super(`on_behalf_denied:${reason}`);
    this.name = "OnBehalfDeniedError";
  }
}

/**
 * Nhận diện `on_behalf_denied` từ lỗi của AI SDK (`APICallError` có
 * `statusCode` 403 và body JSON `{code:'on_behalf_denied', reason}`) hoặc từ
 * chính `OnBehalfDeniedError`.
 */
export function detectOnBehalfDenied(err: unknown): string | null {
  if (err instanceof OnBehalfDeniedError) return err.reason;
  const e = err as { statusCode?: number; responseBody?: string; message?: string } | null;
  if (!e || typeof e !== "object") return null;
  if (e.statusCode !== 403) return null;
  const body = typeof e.responseBody === "string" ? e.responseBody : "";
  if (/on_behalf_denied/.test(body) || /on_behalf_denied/.test(String(e.message ?? ""))) {
    try {
      // WP_Error của Hub: {code:'on_behalf_denied', message, data:{status, reason, help_code}}
      const j = JSON.parse(body) as { reason?: unknown; data?: { reason?: unknown }; error?: { reason?: unknown } };
      const r = j.reason ?? j.data?.reason ?? j.error?.reason;
      return typeof r === "string" && r ? r : "denied";
    } catch {
      return "denied";
    }
  }
  return null;
}
