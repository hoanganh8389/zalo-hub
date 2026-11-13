/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 06:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B54/B55/B56 — phần dùng chung của các lời gọi công cụ qua cổng cell (search · video · PiAPI)
//
// Cùng quy ước với gateway.ts (cell-llm@1): Bearer cell-secret + X-BizCity-Key-Id (middleware), X-BizCity-Caller / Idempotency-Key, lỗi `{error:{code,message}}`,
// kiểm ngân sách TRƯỚC khi gọi nhà cung cấp, trần đồng thời mỗi tenant, một hàng sổ `tool` cho mỗi lời gọi nhà cung cấp tính tiền được (danh tính cổng:
// platform gateway · account web-<key_id> · actor system · surface gateway:<caller>), không log nội dung, không trả khoá.
// Khác chat: cell KHÔNG định giá công cụ (đơn giá nằm ở bảng giá tool của Hub); cell chỉ ghi số đơn vị + giá vốn khi nhà cung cấp BÁO.
import { createHash } from "node:crypto";
import { withUsageScope, setUsageIdentity } from "../../brain-core/ledger/usage-identity.js";
import { recordToolUsage, toolUsageRequestId, type Unit } from "../../brain-core/usage/tool-usage.js";
import { brainLogger } from "../../brain-core/log.js";
import { getDb } from "../../db/index.js";
import { createSanitizingFetch } from "../../agent/llm-response-sanitizer.js";
import { GatewayError, accountFor, acquireSlot, gate, identityOf, replayHit, replayPut, requestIdOf, type CallCtx, type Stored } from "../gateway.js";

const log = brainLogger("llm-gateway-ops");

export const OPS_CONTRACT = "cell-llm@1";

/** Như GatewayError nhưng thêm 404 / 409 (tác vụ không tồn tại / idempotency xung đột) - cùng `body()` và `headers()` */
export class OpsError extends Error {
  constructor(
    readonly status: 402 | 403 | 404 | 409 | 422 | 429 | 500 | 502 | 503,
    readonly code: string,
    message: string,
    readonly extra: { hint?: string; retry_after_s?: number } = {},
  ) {
    super(message);
  }
  body(): { error: { code: string; message: string; hint?: string; retry_after_s?: number } } {
    return { error: { code: this.code, message: this.message, ...this.extra } };
  }
  headers(): Record<string, string> {
    return this.extra.retry_after_s ? { "retry-after": String(this.extra.retry_after_s) } : {};
  }
}

export type OpResult = { status: number; body: unknown; headers: Record<string, string> };

export function toResult(err: unknown, tenantId: number, op: string): OpResult {
  if (err instanceof OpsError || err instanceof GatewayError) return { status: err.status, body: err.body(), headers: err.headers() };
  log.error({ tenantId, op, err: err instanceof Error ? err.message : String(err) }, "Cổng công cụ: lỗi nội bộ");
  return { status: 500, body: { error: { code: "internal", message: "Lỗi nội bộ của cell" } }, headers: {} };
}

// ── test seam + fetch ──────────────────────────────────────────────────────────────────────────────────────────────────────
let fetchImpl: typeof fetch | undefined;
export function setOpsFetchForTest(f: typeof fetch | undefined): void {
  fetchImpl = f;
}
/** Gọi nhà cung cấp công cụ (Tavily · PiAPI · OpenRouter video). Test tiêm được. */
export const opsFetch = (): typeof fetch => fetchImpl ?? globalThis.fetch;
export const opsFetchSanitized = (): typeof fetch => createSanitizingFetch({ baseFetch: opsFetch() });

// ── lỗi nhà cung cấp → mã cell ─────────────────────────────────────────────────────────────────────────────────────────────
/** Không khoá, không dài (cùng luật với sanitizeProviderMessage của chat) */
export function safeMsg(s: unknown): string {
  return String(s ?? "")
    .replace(/(sk-[A-Za-z0-9_-]{6,}|tvly-[A-Za-z0-9_-]{6,}|Bearer\s+\S+|[A-Za-z0-9_-]{32,})/g, "***")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

/** 429 → 429 provider_busy (Retry-After); 401/403 → 503 provider_not_ready (khoá của cell bị từ chối - lỗi cấu hình, không phải của khách); còn lại 502 provider_error */
export function providerFail(name: string, status: number, text: string): OpsError {
  let msg = text;
  try {
    const j = JSON.parse(text) as { error?: { message?: unknown } | string; message?: unknown; detail?: unknown };
    const d = j.detail && typeof j.detail === "object" ? (j.detail as { error?: unknown }).error : j.detail;
    msg = String((typeof j.error === "object" && j.error ? j.error.message : j.error) ?? j.message ?? d ?? text);
  } catch {
    /* không phải JSON */
  }
  if (status === 429) return new OpsError(429, "provider_busy", `${name} 429: ${safeMsg(msg)}`, { retry_after_s: 5 });
  if (status === 401 || status === 403) return new OpsError(503, "provider_not_ready", `${name}: khoá của cell bị nhà cung cấp từ chối`, { hint: "Kiểm tra khoá trong cấu hình cell" });
  return new OpsError(502, "provider_error", `${name} ${status}: ${safeMsg(msg)}`);
}

export function netFail(name: string, err: unknown): OpsError {
  if (err instanceof OpsError) return err;
  const timeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
  const status = (err as { httpStatus?: unknown } | null)?.httpStatus;
  if (typeof status === "number") return providerFail(name, status, err instanceof Error ? err.message : "");
  return new OpsError(502, "provider_error", `${name}: ${timeout ? "timeout" : safeMsg(err instanceof Error ? err.message : err)}`);
}

// ── ghi sổ công cụ ─────────────────────────────────────────────────────────────────────────────────────────────────────────
export type BillInput = {
  keyId: number;
  account: string;
  caller: string;
  /** khoá duy nhất của lời gọi nhà cung cấp (băm task_id hoặc requestId của lời gọi) ⇒ INSERT trùng bị bỏ ⇒ không tính hai lần */
  callKey: string;
  tool: string;
  provider: string;
  model?: string;
  unit: Unit;
  units: number;
  providerCostUsd?: number | null;
  startedAt: number;
  ok: boolean;
  errorCode?: string;
};

export type Billed = { seq: number | null; requestId: string };

/** MỘT hàng sổ `tool` (cùng giao dịch với event Hub `tool_usage` - qua recordToolUsage), danh tính cổng. Không ném. */
export async function billTool(i: BillInput): Promise<Billed> {
  const callId = createHash("sha256").update(i.callKey).digest("hex").slice(0, 16);
  const requestId = toolUsageRequestId(i.keyId, i.account, undefined, callId, i.tool);
  await withUsageScope(async () => {
    setUsageIdentity(identityOf(i.caller));
    await recordToolUsage({
      tenantId: i.keyId,
      accountId: i.account,
      callId,
      tool: i.tool,
      provider: i.provider,
      model: i.model,
      unit: i.unit,
      units: i.units,
      providerCostUsd: i.providerCostUsd ?? null,
      latencyMs: Date.now() - i.startedAt,
      ok: i.ok,
      errorCode: i.errorCode,
    });
  });
  const row = await getDb().get<{ seq: number }>("SELECT seq FROM token_ledger WHERE tenant_id = ? AND ref_request_id = ? AND entry_kind = 'tool'", [i.keyId, requestId]);
  return { seq: row ? Number(row.seq) : null, requestId };
}

/** `x_bizcity` của lời gọi công cụ: cùng khoá với chat / R2 (billed_usage 0 token - giá tool ở Hub, served_model, op, tool, units:{unit,units}) + provider / billed */
export const xTool = (b: Billed | { seq: number | null; requestId: string | null }, i: { op: string; tool: string; unit: Unit; units: number; provider: string; model?: string; billed?: boolean; extra?: Record<string, unknown> }) => ({
  contract: OPS_CONTRACT,
  ...(b.requestId ? { request_id: b.requestId } : {}),
  ledger_seq: b.seq,
  billed_usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
  served_model: i.model || i.provider,
  lane: "cell" as const,
  op: i.op,
  tool: i.tool,
  units: { unit: i.unit, units: i.units },
  provider: i.provider,
  ...(i.billed === undefined ? {} : { billed: i.billed }),
  ...(i.extra ?? {}),
});

// ── thân yêu cầu ───────────────────────────────────────────────────────────────────────────────────────────────────────────
export function objectBody(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new OpsError(422, "invalid_request", "Body phải là JSON object");
  return body as Record<string, unknown>;
}

export const str = (v: unknown, max = 2000): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

export function httpUrl(v: unknown): string {
  const s = str(v, 2048);
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : "";
  } catch {
    return "";
  }
}

export const hashOf = (v: unknown): string => createHash("sha256").update(JSON.stringify(v)).digest("hex");

/** Ngữ cảnh gọi cho các route công cụ: Idempotency-Key, nếu vắng thì X-Idempotency-Key (cách Hub video/piapi đang gửi) */
export function opsCtxOf(ctx: CallCtx, h: (name: string) => string | undefined): CallCtx {
  const alt = (h("x-idempotency-key") ?? "").trim().slice(0, 200);
  return ctx.idempotencyKey || !alt ? ctx : { ...ctx, idempotencyKey: alt };
}

// ── chạy một lời gọi đồng bộ (search): replay RAM + ngân sách + trần đồng thời ─────────────────────────────────────────────
/**
 * Thứ tự: idempotency (RAM 15 phút) → ngân sách (402) → fn (đã tự kiểm sẵn sàng 503) trong 1 chỗ đồng thời (429) → 200.
 * Lỗi KHÔNG được đệm (lần gửi lại cùng khoá chạy lại). Không ném.
 */
export async function runSync(op: string, ctx: CallCtx, fn: (i: { account: string; requestId: string; caller: string }) => Promise<unknown>): Promise<OpResult> {
  try {
    const rctx: CallCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ? `${op}|${ctx.idempotencyKey}` : "" };
    const hit = replayHit(rctx);
    if (hit) {
      const v = await hit.value;
      if (v?.kind === "json") return { status: v.status, body: v.body, headers: {} };
    }
    const value = (async () => {
      await gate(ctx.keyId);
      const account = await accountFor(ctx.keyId);
      const release = acquireSlot(ctx.keyId);
      try {
        return await fn({ account, requestId: requestIdOf(ctx.keyId, ctx.idempotencyKey), caller: ctx.caller || op });
      } finally {
        release();
      }
    })();
    const forget = rctx.idempotencyKey ? replayPut(rctx, value.then((r): Stored => ({ kind: "json", status: 200, body: r })).catch(() => null)) : null;
    try {
      return { status: 200, body: await value, headers: {} };
    } catch (err) {
      forget?.();
      throw err;
    }
  } catch (err) {
    return toResult(err, ctx.keyId, op);
  }
}
