/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 06:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B40/B41/B42 — cổng LLM của cell (cell-llm@1): cell THỰC THI mọi lời gọi chat / stream / embeddings
//
// Hub chỉ chuyển tiếp. Thứ tự: auth → tenant (middleware) → idempotency → cổng quyền/ngân sách (TRƯỚC khi gọi nhà cung cấp) → chọn model
// theo cấu hình CELL → trần đồng thời → gọi nhà cung cấp bằng khoá của cell → MỘT hàng sổ mỗi lần gọi có usage (cùng giao dịch với event
// outbox, qua recordLlmUsage) → trả lời + `x_bizcity`. Không log nội dung tin, không trả khoá / base URL.
//
// Gọi nhà cung cấp bằng fetch thẳng tới `<base>/chat/completions` (không qua AI SDK): cổng là bộ chuyển tiếp OpenAI-shaped, mọi khoá lạ
// của body (tools, response_format, ...) phải đi nguyên. Vẫn dùng cùng lớp provider: cấu hình `getEffectiveLlmSettings`, `readRawUsage`
// (usage.cost), fetch làm sạch đuôi SSE, tiêu đề OpenRouter. Phần SSE nằm ở `stream.ts`.
import { createHash, randomBytes } from "node:crypto";
import { createSanitizingFetch } from "../agent/llm-response-sanitizer.js";
import { getEffectiveLlmSettings } from "../config/runtime-llm-settings.js";
import { readSetting } from "../config/settings-cache.js";
import { ensureWebHomeAccount, webHomeIdOf } from "../conversation/web-home-store.js";
import { getDb } from "../db/index.js";
import { evaluate, peekSnapshot } from "../brain-core/entitlement/store.js";
import { billedPart } from "../brain-core/ledger/ledger-math.js";
import { resolvePolicy } from "../brain-core/ledger/token-policy.js";
import type { UsageIdentity } from "../brain-core/ledger/usage-identity.js";
import { allowedFallbacks, chooseModel } from "../brain-core/llm/choose-model.js";
import { isAllowed } from "../brain-core/llm/model-allowed.js";
import { isOpenRouter, OPENROUTER_TITLE } from "../brain-core/llm/tenant-model.js";
import { brainLogger } from "../brain-core/log.js";
import { getPlatformConfig, purposeConfig, type PurposeConfig } from "../brain-core/platform/config-store.js";
import { recordLlmUsage } from "../brain-core/usage/record.js";
import { readRawUsage, type UsageReading } from "../brain-core/usage/read-usage.js";
import { FALLBACK_PURPOSE, cellConfigVersion } from "./cell-llm-config.js";

const log = brainLogger("llm-gateway");

export const CELL_LLM_CONTRACT = "cell-llm@1";
export const EMBEDDINGS_MAX_INPUTS = 256;
export const EMBEDDINGS_MAX_CHARS = 300_000;
export const DEFAULT_TENANT_CONCURRENCY = 4;
export const IDEMPOTENCY_TTL_MS = 15 * 60_000;
export const HEARTBEAT_MS = 15_000;
const MAX_ATTEMPTS = 4;

export class GatewayError extends Error {
  constructor(
    readonly status: 402 | 403 | 422 | 429 | 500 | 502 | 503,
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

// ── settings (runtime_settings, đổi ở dashboard) ──────────────────────────────────────────────────────────────────────────
const intSetting = (key: string, dflt: number, min: number, max: number): number => {
  const n = Number(readSetting(key));
  return Number.isInteger(n) && n >= min && n <= max ? n : dflt;
};
export const TENANT_CONCURRENCY_KEY = "llm_gateway_tenant_concurrency";
export const tenantConcurrencyCap = (): number => intSetting(TENANT_CONCURRENCY_KEY, DEFAULT_TENANT_CONCURRENCY, 1, 64);
export const providerTimeoutMs = (): number => intSetting("llm_gateway_timeout_s", 120, 5, 600) * 1000;
/** Chờ sự kiện SSE đầu tiên của nhà cung cấp (giây, mặc định 60, 5…300) - hiện ở nhóm Cấu hình "Mô hình theo mục đích" cạnh trần đồng thời */
export const FIRST_EVENT_KEY = "llm_gateway_first_event_s";
export const firstEventTimeoutMs = (): number => intSetting(FIRST_EVENT_KEY, 60, 5, 300) * 1000;

// ── test seams ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
let fetchImpl: typeof fetch | undefined;
export function setGatewayFetchForTest(f: typeof fetch | undefined): void {
  fetchImpl = f;
}
let heartbeatMs = HEARTBEAT_MS;
export function setGatewayHeartbeatForTest(ms: number | undefined): void {
  heartbeatMs = ms ?? HEARTBEAT_MS;
}
export const heartbeatInterval = (): number => heartbeatMs;
export const providerFetch = (): typeof fetch => createSanitizingFetch({ baseFetch: fetchImpl ?? globalThis.fetch });

// ── cấu hình nhà cung cấp của cell ─────────────────────────────────────────────────────────────────────────────────────────
export type ProviderConf = { baseUrl: string; apiKey: string; openrouter: boolean; cellModel: string };

/** Cấu hình gọi nhà cung cấp hoặc null khi cell chưa có khoá / URL / không phải kiểu openai-compatible (không bao giờ lộ giá trị) */
export function providerConf(): ProviderConf | null {
  const s = getEffectiveLlmSettings();
  if (s.provider !== "openai-compatible" || !s.apiKey || !s.baseUrl) return null;
  return { baseUrl: s.baseUrl.replace(/\/+$/, ""), apiKey: s.apiKey, openrouter: isOpenRouter(s.baseUrl), cellModel: s.model ?? "" };
}

export type Area = "chat" | "stream" | "embeddings";

const embeddingConfig = (): PurposeConfig | null => purposeConfig("embedding") ?? purposeConfig("embeddings");

/** B40 - vùng nào sẵn sàng NGAY BÂY GIỜ (không gọi nhà cung cấp) */
export function readiness(): Record<Area, boolean> {
  const p = providerConf();
  const chat = !!p && !!((purposeConfig(FALLBACK_PURPOSE)?.primary ?? "").trim() || p.cellModel.trim());
  const emb = !!p && !!(embeddingConfig()?.primary ?? "").trim();
  return { chat, stream: chat, embeddings: emb };
}

export function capabilitiesBody(cellId: string) {
  return {
    contract: CELL_LLM_CONTRACT,
    cell_id: cellId,
    areas: { chat: true, stream: true, embeddings: true },
    ready: readiness(),
    limits: { tenant_concurrency: tenantConcurrencyCap(), embeddings_max_inputs: EMBEDDINGS_MAX_INPUTS, embeddings_max_chars: EMBEDDINGS_MAX_CHARS },
    config: { config_source: "cell", config_version: cellConfigVersion(), models_url: "/wp/llm/v1/models" },
  };
}

// ── ngữ cảnh một lời gọi ───────────────────────────────────────────────────────────────────────────────────────────────────
export type CallCtx = { keyId: number; caller: string; idempotencyKey: string; /** X-BizCity-Model-Strict: 1 ⇒ model ép mà gói không cho = 403 thay vì rơi về model của mục đích */ strict: boolean };

export function ctxOf(h: (name: string) => string | undefined, keyId: number): CallCtx {
  const caller = (h("x-bizcity-caller") ?? "").trim().toLowerCase();
  return {
    keyId,
    caller: /^[a-z0-9_.:-]{1,64}$/.test(caller) ? caller : "",
    idempotencyKey: (h("idempotency-key") ?? h("x-request-id") ?? "").trim().slice(0, 200),
    strict: (h("x-bizcity-model-strict") ?? "").trim() === "1",
  };
}

export const requestIdOf = (keyId: number, idem: string): string =>
  `gw-${keyId}-${idem ? createHash("sha256").update(idem).digest("hex").slice(0, 12) : randomBytes(6).toString("hex")}`;

// [2026-10-13 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B41 — migration 035 nới `token_ledger.surface` lên VARCHAR(96) ⇒ ghi đủ `gateway:<nguồn gọi>` (nguồn gọi ≤ 64 ⇒ tối đa 72 ký tự)
export const surfaceOf = (callerOrPurpose: string): string => `gateway:${callerOrPurpose.replace(/[^a-z0-9_.:-]/g, "").slice(0, 64)}`;

// [2026-10-13 06:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B50..B53 — `export` để các op W-R2 (ops/*.ts) ghi cùng danh tính cổng
export const identityOf = (callerOrPurpose: string): UsageIdentity => ({
  platform: "gateway",
  channelRef: "gateway",
  threadId: null,
  actorRole: "system",
  actorUserHash: null,
  contactRef: null,
  surface: surfaceOf(callerOrPurpose),
});

// ── idempotency (đệm RAM, 15 phút) + trần đồng thời ────────────────────────────────────────────────────────────────────────
export type Stored = { kind: "json"; status: number; body: unknown } | { kind: "sse"; frames: string[] };
type ReplayEntry = { at: number; value: Promise<Stored | null> };
const replay = new Map<string, ReplayEntry>();
const concurrent = new Map<number, number>();
const ensuredAccounts = new Set<number>();

export function replayHit(ctx: CallCtx): ReplayEntry | null {
  if (!ctx.idempotencyKey) return null;
  const e = replay.get(`${ctx.keyId}|${ctx.idempotencyKey}`);
  return e && Date.now() - e.at < IDEMPOTENCY_TTL_MS ? e : null;
}

export function replayPut(ctx: CallCtx, value: Promise<Stored | null>): () => void {
  const k = `${ctx.keyId}|${ctx.idempotencyKey}`;
  if (replay.size >= 500) {
    const now = Date.now();
    for (const [key, v] of replay) if (now - v.at > IDEMPOTENCY_TTL_MS) replay.delete(key);
    if (replay.size > 4000) replay.clear();
  }
  const entry = { at: Date.now(), value };
  replay.set(k, entry);
  return () => {
    if (replay.get(k) === entry) replay.delete(k);
  };
}

export function acquireSlot(keyId: number): () => void {
  const n = concurrent.get(keyId) ?? 0;
  if (n >= tenantConcurrencyCap()) throw new GatewayError(429, "cell_busy", "Cell đang bận", { retry_after_s: 2 });
  concurrent.set(keyId, n + 1);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const m = (concurrent.get(keyId) ?? 1) - 1;
    if (m <= 0) concurrent.delete(keyId);
    else concurrent.set(keyId, m);
  };
}

/** Chỉ cho test */
export function resetGatewayState(): void {
  replay.clear();
  concurrent.clear();
  ensuredAccounts.clear();
}

// ── cổng quyền + model ─────────────────────────────────────────────────────────────────────────────────────────────────────
export async function gate(keyId: number): Promise<void> {
  const r = await evaluate(keyId);
  if (r.ok) return;
  if (r.reason === "budget_exhausted") throw new GatewayError(402, "budget_exhausted", "Ví của khoá đã hết số dư", { hint: "Nạp thêm token" });
  if (r.reason === "snapshot_missing") throw new GatewayError(403, "tenant_not_on_cell", "Khoá chưa được cấp quyền trên cell này", { hint: "Hub chưa đẩy snapshot quyền" });
  throw new GatewayError(403, "entitlement_denied", "Khoá không được phép gọi model", { hint: String(r.reason) });
}

export type Plan = { chain: string[]; pc: PurposeConfig | null; purpose: string; snapshotCap: number | null };

/** Model + chuỗi dự phòng theo cấu hình CELL (B43). Mục đích lạ ⇒ model của `chat`. Model bị ép mà gói không cho ⇒ rơi về model của mục đích (403 chỉ khi `strict`). */
export function plan(keyId: number, area: "chat" | "embeddings", rawModel: unknown, rawPurpose: unknown, p: ProviderConf, strict = false): Plan {
  const wanted = typeof rawPurpose === "string" ? rawPurpose.trim().toLowerCase() : "";
  const purpose = area === "embeddings" ? "embedding" : wanted || FALLBACK_PURPOSE;
  const pc = area === "embeddings" ? embeddingConfig() : purposeConfig(purpose) ?? purposeConfig(FALLBACK_PURPOSE);
  const snap = peekSnapshot(keyId);
  const policy = snap?.model_policy ?? null;
  const forced = typeof rawModel === "string" ? rawModel.trim() : "";
  let first = "";
  if (forced && !isAllowed(forced, policy) && strict) throw new GatewayError(403, "model_not_allowed", "Model không nằm trong danh sách cho phép của gói");
  // model ép mà gói không cho (không strict) ⇒ rơi về model của mục đích; x_bizcity.served_model báo model thật
  if (forced && isAllowed(forced, policy)) {
    first = forced;
  } else {
    const r = chooseModel({ purpose: pc, policy, cellDefault: area === "chat" ? p.cellModel : "" });
    if (!r.ok) {
      if (r.tried.length === 0) throw new GatewayError(503, "llm_not_ready", area === "embeddings" ? "Cell chưa chọn model embedding" : "Cell chưa chọn model");
      throw new GatewayError(403, "model_not_allowed", "Model không nằm trong danh sách cho phép của gói");
    }
    first = r.model;
  }
  return { chain: [first, ...allowedFallbacks(first, pc, policy)].slice(0, MAX_ATTEMPTS), pc, purpose, snapshotCap: snap?.max_tokens_cap ?? null };
}

const minDefined = (...n: unknown[]): number | undefined => {
  const ok = n.filter((x): x is number => typeof x === "number" && Number.isFinite(x) && x > 0);
  return ok.length ? Math.floor(Math.min(...ok)) : undefined;
};

// ── gọi nhà cung cấp ───────────────────────────────────────────────────────────────────────────────────────────────────────
const retryable = (status: number): boolean => status === 404 || status === 408 || status === 429 || status >= 500;

/** Thông điệp lỗi an toàn: không khoá, không dài */
export function sanitizeProviderMessage(s: unknown): string {
  return String(s ?? "")
    .replace(/(sk-[A-Za-z0-9_-]{6,}|Bearer\s+\S+|[A-Za-z0-9_-]{32,})/g, "***")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

export function providerHeaders(p: ProviderConf, ctx: CallCtx, accept: string): Record<string, string> {
  const site = peekSnapshot(ctx.keyId)?.key.domain?.trim() ?? "";
  return {
    "content-type": "application/json",
    accept,
    authorization: `Bearer ${p.apiKey}`,
    ...(p.openrouter ? { "X-Title": OPENROUTER_TITLE, ...(site ? { "HTTP-Referer": `https://${site}` } : {}) } : {}),
  };
}

export type AttemptFail = { retry: boolean; error: GatewayError };

export function failOf(p: ProviderConf, status: number, text: string): AttemptFail {
  let msg = text;
  try {
    const j = JSON.parse(text) as { error?: { message?: unknown } | string; message?: unknown };
    msg = String((typeof j.error === "object" && j.error ? j.error.message : j.error) ?? j.message ?? text);
  } catch {
    /* không phải JSON */
  }
  return { retry: retryable(status), error: new GatewayError(502, "provider_error", `${p.openrouter ? "openrouter" : "provider"} ${status}: ${sanitizeProviderMessage(msg)}`) };
}

export function netFail(p: ProviderConf, err: unknown): AttemptFail {
  const timeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
  const what = timeout ? "timeout" : err instanceof Error ? err.message : String(err);
  return { retry: true, error: new GatewayError(502, "provider_error", `${p.openrouter ? "openrouter" : "provider"}: ${sanitizeProviderMessage(what)}`) };
}

// ── ghi sổ ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type Ledgered = { seq: number | null; billed: { prompt_tokens: number; completion_tokens: number; total_tokens: number } };

export async function ledgerOne(i: {
  keyId: number;
  account: string;
  requestId: string;
  attempt: number;
  callerOrPurpose: string;
  purpose: "chat_web" | "embeddings" | "vision"; // [2026-10-13 06:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B51 — `vision` cho vision / OCR / transcribe qua cell
  p: ProviderConf;
  model: string;
  usage: Partial<UsageReading> | null;
  startedAt: number;
  isError?: boolean;
  errorCode?: string;
  stream?: boolean;
}): Promise<Ledgered> {
  // lần gọi đầu mang khoá `gw-<key>-<băm>` (= x_bizcity.request_id); lần dự phòng thứ n thêm `-a<n>` ⇒ MỘT hàng mỗi lần gọi
  const ref = i.attempt <= 1 ? i.requestId : `${i.requestId}-a${i.attempt}`;
  await recordLlmUsage({
    tenantId: i.keyId,
    accountId: i.account,
    turnId: i.requestId,
    step: Math.max(0, i.attempt - 1),
    purpose: i.purpose,
    provider: i.p.openrouter ? "openrouter" : "openai-compatible",
    model: i.model,
    usage: i.usage,
    latencyMs: Date.now() - i.startedAt,
    isError: i.isError,
    errorCode: i.errorCode,
    stream: i.stream,
    channel: "web",
    identity: identityOf(i.callerOrPurpose),
    requestId: ref,
  });
  const row = await getDb().get<{ seq: number; billed_prompt_tokens: number; billed_completion_tokens: number; billed_tokens: number }>(
    "SELECT seq, billed_prompt_tokens, billed_completion_tokens, billed_tokens FROM token_ledger WHERE tenant_id = ? AND ref_request_id = ? AND entry_kind = 'llm'",
    [i.keyId, ref],
  );
  if (row) {
    return { seq: Number(row.seq), billed: { prompt_tokens: Number(row.billed_prompt_tokens), completion_tokens: Number(row.billed_completion_tokens), total_tokens: Number(row.billed_tokens) } };
  }
  // Sổ không ghi được (recordLlmUsage đã log): vẫn trả lời, token tính phí theo chính sách hiện hành để Hub không phải đoán
  const bp = (await resolvePolicy(i.keyId, new Date())).markupBp;
  const a = billedPart(i.usage?.prompt_tokens ?? 0, bp);
  const b = billedPart(i.usage?.completion_tokens ?? 0, bp);
  log.error({ tenantId: i.keyId, requestId: ref }, "Cổng LLM: không đọc lại được hàng sổ vừa ghi");
  return { seq: null, billed: { prompt_tokens: a, completion_tokens: b, total_tokens: a + b } };
}

export const xBizcity = (requestId: string, l: Ledgered, servedModel: string) => ({
  contract: CELL_LLM_CONTRACT,
  request_id: requestId,
  ledger_seq: l.seq,
  billed_usage: l.billed,
  served_model: servedModel,
  lane: "cell" as const,
});

/** Tài khoản web của tenant (`web-<key_id>`), tạo như web-home-store; nhớ trong RAM để không đọc DB mỗi lời gọi */
export async function accountFor(keyId: number): Promise<string> {
  if (!ensuredAccounts.has(keyId)) {
    await ensureWebHomeAccount(keyId);
    ensuredAccounts.add(keyId);
  }
  return webHomeIdOf(keyId);
}

// ── body gửi nhà cung cấp ──────────────────────────────────────────────────────────────────────────────────────────────────
export function chatPayload(body: Record<string, unknown>, model: string, pl: Plan, p: ProviderConf, stream: boolean): Record<string, unknown> {
  const payload: Record<string, unknown> = { ...body, model };
  delete payload.purpose;
  delete payload.models; // chuỗi dự phòng do cell điều khiển (mỗi lần gọi một hàng sổ), nhà cung cấp không tự chuyển
  const cap = minDefined(body.max_tokens, pl.pc?.max_tokens, pl.snapshotCap);
  if (cap !== undefined) payload.max_tokens = cap;
  else delete payload.max_tokens;
  if (typeof body.max_completion_tokens === "number") {
    const c = minDefined(body.max_completion_tokens, pl.snapshotCap);
    if (c !== undefined) payload.max_completion_tokens = c;
  }
  if (p.openrouter) {
    payload.usage = { include: true };
    const prefs = getPlatformConfig()?.provider_prefs.openrouter;
    if (prefs && Object.keys(prefs).length > 0 && payload.provider === undefined) payload.provider = prefs;
    if (pl.pc && pl.pc.reasoning !== "off" && payload.reasoning === undefined) payload.reasoning = { effort: pl.pc.reasoning };
  }
  if (stream) {
    payload.stream = true;
    payload.stream_options = { ...(typeof body.stream_options === "object" && body.stream_options ? body.stream_options : {}), include_usage: true };
  } else {
    delete payload.stream;
    delete payload.stream_options;
  }
  return payload;
}

function embeddingsPayload(body: Record<string, unknown>, model: string): Record<string, unknown> {
  return {
    model,
    input: body.input,
    ...(typeof body.dimensions === "number" ? { dimensions: body.dimensions } : {}),
    ...(typeof body.encoding_format === "string" ? { encoding_format: body.encoding_format } : {}),
  };
}

export function validateChat(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new GatewayError(422, "invalid_request", "Body phải là JSON object kiểu OpenAI");
  const b = body as Record<string, unknown>;
  if (!Array.isArray(b.messages) || b.messages.length === 0) throw new GatewayError(422, "invalid_request", "Thiếu messages");
  return b;
}

/** 422 khi vượt 256 đoạn hoặc 300000 ký tự */
export function validateEmbeddings(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new GatewayError(422, "invalid_request", "Body phải là JSON object kiểu OpenAI");
  const b = body as Record<string, unknown>;
  const list = typeof b.input === "string" ? [b.input] : b.input;
  if (!Array.isArray(list) || list.length === 0 || !list.every((x) => typeof x === "string")) throw new GatewayError(422, "invalid_request", "input phải là chuỗi hoặc mảng chuỗi");
  if (list.length > EMBEDDINGS_MAX_INPUTS) throw new GatewayError(422, "invalid_request", `Tối đa ${EMBEDDINGS_MAX_INPUTS} đoạn mỗi lần gọi`);
  if (list.reduce((s: number, x) => s + (x as string).length, 0) > EMBEDDINGS_MAX_CHARS) throw new GatewayError(422, "invalid_request", `Tối đa ${EMBEDDINGS_MAX_CHARS} ký tự mỗi lần gọi`);
  return b;
}

// ── JSON (chat không stream + embeddings) ──────────────────────────────────────────────────────────────────────────────────
export type JsonResult = { status: number; body: unknown; headers: Record<string, string> };

function errorResult(err: unknown, ctx: CallCtx): JsonResult {
  if (err instanceof GatewayError) return { status: err.status, body: err.body(), headers: err.headers() };
  log.error({ tenantId: ctx.keyId, err: err instanceof Error ? err.message : String(err) }, "Cổng LLM: lỗi nội bộ");
  return { status: 500, body: { error: { code: "internal", message: "Lỗi nội bộ của cell" } }, headers: {} };
}

/** Chat không stream hoặc embeddings. Không ném: mọi lỗi thành `{status, body:{error}}`. Câu trả lời 200 được đệm theo Idempotency-Key. */
export async function runJson(area: "chat" | "embeddings", body: Record<string, unknown>, ctx: CallCtx): Promise<JsonResult> {
  try {
    const hit = replayHit(ctx);
    if (hit) {
      const v = await hit.value;
      if (v?.kind === "json") return { status: v.status, body: v.body, headers: {} };
    }
    const value = executeJson(area, body, ctx);
    const forget = ctx.idempotencyKey ? replayPut(ctx, value.then((r): Stored => ({ kind: "json", status: 200, body: r })).catch(() => null)) : null;
    try {
      return { status: 200, body: await value, headers: {} };
    } catch (err) {
      forget?.();
      throw err;
    }
  } catch (err) {
    return errorResult(err, ctx);
  }
}

async function executeJson(area: "chat" | "embeddings", body: Record<string, unknown>, ctx: CallCtx): Promise<unknown> {
  await gate(ctx.keyId);
  const p = providerConf();
  if (!p) throw new GatewayError(503, "llm_not_ready", "Cell chưa cấu hình khoá LLM");
  const pl = plan(ctx.keyId, area, body.model, body.purpose, p, ctx.strict);
  const account = await accountFor(ctx.keyId);
  const requestId = requestIdOf(ctx.keyId, ctx.idempotencyKey);
  const callerOrPurpose = ctx.caller || pl.purpose;
  const release = acquireSlot(ctx.keyId);
  try {
    let last = new GatewayError(502, "provider_error", "provider: không có model để gọi");
    for (let n = 1; n <= pl.chain.length; n++) {
      const model = pl.chain[n - 1]!;
      const startedAt = Date.now();
      const payload = area === "chat" ? chatPayload(body, model, pl, p, false) : embeddingsPayload(body, model);
      let res: Response;
      let text: string;
      try {
        res = await providerFetch()(`${p.baseUrl}/${area === "chat" ? "chat/completions" : "embeddings"}`, {
          method: "POST",
          headers: providerHeaders(p, ctx, "application/json"),
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(providerTimeoutMs()),
        });
        text = await res.text();
      } catch (err) {
        last = netFail(p, err).error;
        if (n < pl.chain.length) continue;
        throw last;
      }
      let json: Record<string, unknown> | null = null;
      try {
        json = JSON.parse(text) as Record<string, unknown>;
      } catch {
        /* không phải JSON */
      }
      const inBody = json?.error;
      if (!res.ok || !json || (typeof inBody === "object" && inBody !== null)) {
        const f = failOf(p, !res.ok ? res.status : Number((inBody as { code?: unknown } | undefined)?.code) || 502, text);
        last = f.error;
        if (f.retry && n < pl.chain.length) continue;
        throw last;
      }
      const served = typeof json.model === "string" && json.model ? json.model : model;
      const l = await ledgerOne({
        keyId: ctx.keyId, account, requestId, attempt: n, callerOrPurpose,
        purpose: area === "chat" ? "chat_web" : "embeddings", p, model: served, usage: readRawUsage(json.usage), startedAt,
      });
      return { ...json, x_bizcity: xBizcity(requestId, l, served) };
    }
    throw last;
  } finally {
    release();
  }
}
