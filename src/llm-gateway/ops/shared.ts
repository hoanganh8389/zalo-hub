/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 06:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B50..B53 — W-R2: khung chung của các op cổng ngoài chat (rerank, vision, OCR, transcribe, ảnh)
//
// Cùng quy ước với gateway.ts (cell-llm@1): auth + tenant ở middleware → idempotency → cổng quyền / ngân sách (TRƯỚC khi gọi nhà cung cấp) → chọn
// model theo cấu hình CELL → trần đồng thời của tenant → gọi nhà cung cấp bằng khoá của cell → ghi sổ (llm: MỘT hàng mỗi lần gọi có usage; tool:
// MỘT hàng theo đơn vị) → trả lời + `x_bizcity`. Không log nội dung, không trả khoá / base URL.
//
// Idempotency của op KHÔNG dùng chung kho với chat: khoá được gắn tên op (một `Idempotency-Key` dùng lại cho op khác không trả nhầm câu trả lời,
// không đụng `ref_request_id` của sổ) và kho giới hạn theo BYTE (ảnh sinh ra nặng hàng MB).
import { createHash } from "node:crypto";
import { getVisionSettings, isSidecarConfigured } from "../../config/runtime-vision-settings.js";
import { peekSnapshot } from "../../brain-core/entitlement/store.js";
import { isAllowed } from "../../brain-core/llm/model-allowed.js";
import { isOpenRouter } from "../../brain-core/llm/tenant-model.js";
import { brainLogger } from "../../brain-core/log.js";
import { getPlatformConfig, purposeConfig } from "../../brain-core/platform/config-store.js";
import { readRawUsage } from "../../brain-core/usage/read-usage.js";
import {
  GatewayError,
  IDEMPOTENCY_TTL_MS,
  accountFor,
  acquireSlot,
  failOf,
  gate,
  ledgerOne,
  netFail,
  plan,
  providerConf,
  providerFetch,
  providerHeaders,
  providerTimeoutMs,
  requestIdOf,
  xBizcity,
  type CallCtx,
  type JsonResult,
  type Ledgered,
  type Plan,
  type ProviderConf,
} from "../gateway.js";

const log = brainLogger("llm-gateway-ops");

export type OpName = "rerank" | "vision" | "ocr" | "transcribe" | "images" | "tts" | "music"; // [2026-10-14 12:13 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-X3

/** Trần ảnh base64 giải mã (cùng trần 8 MB của Hub `/tools/ocr`) */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
/** Trần media nội tuyến cho transcribe (18 MB, cùng trần inline của Hub; vượt ⇒ 422, cell không dùng url_passthrough) */
export const MAX_MEDIA_BYTES = 18 * 1024 * 1024;

export const invalid = (message: string, hint?: string): GatewayError => new GatewayError(422, "invalid_request", message, hint ? { hint } : {});

// ── kho idempotency theo byte ──────────────────────────────────────────────────────────────────────────────────────────────
const REPLAY_BUDGET_BYTES = 48 * 1024 * 1024;
type Entry = { at: number; bytes: number; value: Promise<unknown> };
const replay = new Map<string, Entry>();
let replayBytes = 0;

const approxBytes = (v: unknown): number => {
  try {
    return JSON.stringify(v).length;
  } catch {
    return 1024;
  }
};

function replayEvict(): void {
  const now = Date.now();
  for (const [k, e] of replay) {
    if (replayBytes <= REPLAY_BUDGET_BYTES && now - e.at < IDEMPOTENCY_TTL_MS) continue;
    replay.delete(k);
    replayBytes -= e.bytes;
  }
}

/** Chỉ cho test */
export function resetOpsState(): void {
  replay.clear();
  replayBytes = 0;
}

// ── ngữ cảnh một lời gọi op ────────────────────────────────────────────────────────────────────────────────────────────────
export type OpCtx = {
  op: OpName;
  ctx: CallCtx;
  account: string;
  requestId: string;
  /** nguồn gọi (header X-BizCity-Caller) hoặc tên op - thành `surface = gateway:<…>` */
  callerOrPurpose: string;
};

/**
 * Chạy một op: không ném, mọi lỗi thành `{status, body:{error}}`. 200 được đệm theo Idempotency-Key (gắn tên op) - gọi lại cùng khoá trả đúng kết quả
 * đầu, không gọi nhà cung cấp, không ghi sổ lần hai.
 */
export async function runOp(op: OpName, ctxIn: CallCtx, exec: (oc: OpCtx) => Promise<unknown>): Promise<JsonResult> {
  const ctx: CallCtx = { ...ctxIn, idempotencyKey: ctxIn.idempotencyKey ? `${op}:${ctxIn.idempotencyKey}` : "" };
  const mapKey = `${ctx.keyId}|${ctx.idempotencyKey}`;
  try {
    if (ctx.idempotencyKey) {
      const hit = replay.get(mapKey);
      if (hit && Date.now() - hit.at < IDEMPOTENCY_TTL_MS) {
        try {
          return { status: 200, body: await hit.value, headers: {} };
        } catch {
          /* lần trước lỗi ⇒ chạy lại */
        }
      }
    }
    const value = (async () => {
      await gate(ctx.keyId);
      const account = await accountFor(ctx.keyId);
      return exec({ op, ctx, account, requestId: requestIdOf(ctx.keyId, ctx.idempotencyKey), callerOrPurpose: ctx.caller || op });
    })();
    if (ctx.idempotencyKey) {
      const entry: Entry = { at: Date.now(), bytes: 0, value };
      replay.set(mapKey, entry);
      value.then(
        (v) => {
          if (replay.get(mapKey) !== entry) return;
          entry.bytes = approxBytes(v);
          replayBytes += entry.bytes;
          replayEvict();
        },
        () => {
          if (replay.get(mapKey) === entry) replay.delete(mapKey);
        },
      );
    }
    return { status: 200, body: await value, headers: {} };
  } catch (err) {
    if (err instanceof GatewayError) return { status: err.status, body: err.body(), headers: err.headers() };
    log.error({ tenantId: ctx.keyId, op, err: err instanceof Error ? err.message : String(err) }, "Cổng LLM (op): lỗi nội bộ");
    return { status: 500, body: { error: { code: "internal", message: "Lỗi nội bộ của cell" } }, headers: {} };
  }
}

/** Giữ một chỗ của tenant (429 cell_busy khi hết) suốt `fn` */
export async function withSlot<T>(keyId: number, fn: () => Promise<T>): Promise<T> {
  const release = acquireSlot(keyId);
  try {
    return await fn();
  } finally {
    release();
  }
}

// ── chọn model + nhà cung cấp ──────────────────────────────────────────────────────────────────────────────────────────────
export type Target = { p: ProviderConf; chain: string[]; pl: Plan | null; purpose: string; viaSidecar: boolean };

export type ChatOpSpec = {
  /** mục đích cấu hình theo thứ tự ưu tiên (mục đích đầu có `primary` thắng) */
  purposes: string[];
  /** true ⇒ không rơi về model `chat` (vision / transcribe cần model đọc được media); chỉ vision / OCR còn đường sidecar */
  needsOwnModel: boolean;
  sidecar: boolean;
};

const hasPrimary = (name: string): boolean => !!(purposeConfig(name)?.primary ?? "").trim();
const chatReady = (): boolean => !!(purposeConfig("chat")?.primary ?? "").trim() || !!providerConf()?.cellModel.trim();

/** Cấu hình sidecar đọc ảnh của cell (đã có từ trước) biến thành một nhà cung cấp openai-compatible một model */
function sidecarTarget(keyId: number, rawModel: unknown, strict: boolean): Target {
  const s = getVisionSettings().sidecar;
  const forced = typeof rawModel === "string" ? rawModel.trim() : "";
  const policy = peekSnapshot(keyId)?.model_policy ?? null;
  if (forced && strict && !isAllowed(forced, policy)) throw new GatewayError(403, "model_not_allowed", "Model không nằm trong danh sách cho phép của gói");
  if (!isAllowed(s.model, policy)) throw new GatewayError(403, "model_not_allowed", "Model không nằm trong danh sách cho phép của gói");
  const p: ProviderConf = { baseUrl: s.baseUrl.replace(/\/+$/, ""), apiKey: s.apiKey, openrouter: isOpenRouter(s.baseUrl), cellModel: s.model };
  return { p, chain: [s.model], pl: null, purpose: "vision", viaSidecar: true };
}

/** 503 llm_not_ready khi cell chưa có khoá / model cho loại op này; 403 model_not_allowed theo gói */
export function resolveTarget(spec: ChatOpSpec, keyId: number, rawModel: unknown, strict: boolean, label: string): Target {
  const named = spec.purposes.find(hasPrimary);
  const p = providerConf();
  if (!named && spec.needsOwnModel) {
    if (spec.sidecar && isSidecarConfigured()) return sidecarTarget(keyId, rawModel, strict);
    throw new GatewayError(503, "llm_not_ready", `Cell chưa chọn model ${label}`);
  }
  if (!p) {
    if (spec.sidecar && isSidecarConfigured()) return sidecarTarget(keyId, rawModel, strict);
    throw new GatewayError(503, "llm_not_ready", "Cell chưa cấu hình khoá LLM");
  }
  const purpose = named ?? spec.purposes[0]!;
  const pl = plan(keyId, "chat", rawModel, purpose, p, strict);
  return { p, chain: pl.chain, pl, purpose, viaSidecar: false };
}

/** Sẵn sàng NGAY BÂY GIỜ cho từng op token (không gọi nhà cung cấp) */
export function chatOpReady(spec: ChatOpSpec): boolean {
  const named = spec.purposes.some(hasPrimary);
  if (spec.needsOwnModel) return (named && !!providerConf()) || (spec.sidecar && isSidecarConfigured());
  return !!providerConf() && (named || chatReady());
}

// ── gọi nhà cung cấp (chat completions) ────────────────────────────────────────────────────────────────────────────────────
const minDefined = (...n: unknown[]): number | undefined => {
  const ok = n.filter((x): x is number => typeof x === "number" && Number.isFinite(x) && x > 0);
  return ok.length ? Math.floor(Math.min(...ok)) : undefined;
};

export type ChatOutcome = { json: Record<string, unknown>; served: string; ledgered: Ledgered; attempt: number; latencyMs: number };

/**
 * Chuỗi model của `target`: mỗi lần gọi mà nhà cung cấp trả usage = MỘT hàng sổ `llm` (danh tính cổng). Lỗi retry được ⇒ model kế; hết chuỗi ⇒ 502.
 * `build(model)` dựng `{messages, temperature, response_format?}`; `maxTokens` là trần client xin (đã kẹp), cell kẹp thêm theo cấu hình + gói.
 */
export async function chatAttempts(oc: OpCtx, target: Target, build: (model: string) => Record<string, unknown>, maxTokens: number): Promise<ChatOutcome> {
  const { p, chain, pl } = target;
  const cap = minDefined(maxTokens, pl?.pc?.max_tokens, pl?.snapshotCap, peekSnapshot(oc.ctx.keyId)?.max_tokens_cap);
  let last = new GatewayError(502, "provider_error", "provider: không có model để gọi");
  const t0 = Date.now();
  return withSlot(oc.ctx.keyId, async () => {
    for (let n = 1; n <= chain.length; n++) {
      const model = chain[n - 1]!;
      const startedAt = Date.now();
      const payload: Record<string, unknown> = { ...build(model), model, ...(cap !== undefined ? { max_tokens: cap } : {}) };
      if (p.openrouter) {
        payload.usage = { include: true };
        const prefs = getPlatformConfig()?.provider_prefs.openrouter;
        if (prefs && Object.keys(prefs).length > 0) payload.provider = prefs;
      }
      let res: Response;
      let text: string;
      try {
        res = await providerFetch()(`${p.baseUrl}/chat/completions`, {
          method: "POST",
          headers: providerHeaders(p, oc.ctx, "application/json"),
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(providerTimeoutMs()),
        });
        text = await res.text();
      } catch (err) {
        last = netFail(p, err).error;
        if (n < chain.length) continue;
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
        if (f.retry && n < chain.length) continue;
        throw last;
      }
      const served = typeof json.model === "string" && json.model ? json.model : model;
      const ledgered = await ledgerOne({
        keyId: oc.ctx.keyId, account: oc.account, requestId: oc.requestId, attempt: n, callerOrPurpose: oc.callerOrPurpose,
        purpose: oc.op === "rerank" ? "chat_web" : "vision", p, model: served, usage: readRawUsage(json.usage), startedAt,
      });
      return { json, served, ledgered, attempt: n, latencyMs: Date.now() - t0 };
    }
    throw last;
  });
}

export const messageText = (json: Record<string, unknown>): string => {
  const c = (json.choices as { message?: { content?: unknown } }[] | undefined)?.[0]?.message?.content;
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((x) => (x && typeof x === "object" && typeof (x as { text?: unknown }).text === "string" ? (x as { text: string }).text : "")).join("");
  return "";
};

/** `usage` thật của nhà cung cấp, đã chuẩn hóa (Hub thay bằng billed_usage trước khi trả khách) */
export const usageOf = (json: Record<string, unknown>): { prompt_tokens: number; completion_tokens: number; total_tokens: number } => {
  const u = readRawUsage(json.usage);
  const p = u?.prompt_tokens ?? 0;
  const c = u?.completion_tokens ?? 0;
  return { prompt_tokens: p, completion_tokens: c, total_tokens: p + c };
};

/** `x_bizcity` của op token: cùng khoá với chat + `op` (thêm, Hub bỏ cả khối trước khi trả khách) */
export const xOf = (oc: OpCtx, l: Ledgered, served: string) => ({ ...xBizcity(oc.requestId, l, served), op: oc.op });

// ── ghi sổ tool (ảnh, STT theo giây) ───────────────────────────────────────────────────────────────────────────────────────
export const sha12 = (s: string): string => createHash("sha256").update(s).digest("hex").slice(0, 12);

// ── media dữ liệu ──────────────────────────────────────────────────────────────────────────────────────────────────────────
export const IMAGE_MIMES = ["image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif"];

export type ImageRef = { url: string; mime: string };

const decodedSize = (b64: string): number => Math.floor((b64.length * 3) / 4) - (b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0);

/** `data:image/x;base64,…` hoặc base64 trần + mime ⇒ data URL (422 khi quá 8 MB / mime lạ); URL http(s) giữ nguyên (nhà cung cấp tự tải); khác ⇒ null */
export function imageRefOf(input: { url?: unknown; b64?: unknown; mime?: unknown }): ImageRef | null {
  const wantedMime = (typeof input.mime === "string" && input.mime ? input.mime : "image/png").trim().toLowerCase();
  const b64raw = typeof input.b64 === "string" ? input.b64.trim() : "";
  const url = typeof input.url === "string" ? input.url.trim() : "";
  const data = b64raw || (url.startsWith("data:") ? url : "");
  if (data) {
    let mime = wantedMime;
    let body = data;
    if (data.startsWith("data:")) {
      const comma = data.indexOf(",");
      const head = comma > 0 ? data.slice(5, comma) : "";
      if (comma < 0 || !/;base64$/i.test(head)) return null;
      mime = (head.split(";")[0] ?? "").trim().toLowerCase() || wantedMime;
      body = data.slice(comma + 1);
    }
    body = body.replace(/\s+/g, "");
    if (!IMAGE_MIMES.includes(mime)) throw invalid(`Mime "${mime}" không được hỗ trợ`, "unsupported_mime");
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(body) || body.length === 0) throw invalid("Ảnh base64 không hợp lệ", "invalid_image");
    if (decodedSize(body) > MAX_IMAGE_BYTES) throw invalid(`Ảnh quá lớn (tối đa ${MAX_IMAGE_BYTES} byte)`, "image_too_large");
    return { url: `data:${mime};base64,${body}`, mime };
  }
  if (/^https?:\/\/\S+$/i.test(url)) {
    if (!IMAGE_MIMES.includes(wantedMime)) throw invalid(`Mime "${wantedMime}" không được hỗ trợ`, "unsupported_mime");
    return { url, mime: wantedMime };
  }
  return null;
}

export const clampInt = (v: unknown, dflt: number, min: number, max: number): number => {
  const n = typeof v === "number" ? Math.trunc(v) : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : dflt;
};

export const asObject = (body: unknown): Record<string, unknown> => {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw invalid("Body phải là JSON object");
  return body as Record<string, unknown>;
};

export const str = (v: unknown, max = 4000): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
