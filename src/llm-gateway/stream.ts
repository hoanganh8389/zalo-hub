/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 07:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B41 — chat/completions dạng SSE của cổng LLM (cell-llm.chat.stream.json)
//
// Thứ tự khung cuối là một phần hợp đồng: (1) chunk usage của nhà cung cấp (số THẬT), (2) MỘT khung `{"x_bizcity":…}`, (3) `[DONE]`.
// Hàng sổ ghi TRƯỚC khung x_bizcity; stream bị cắt sau khi đã đốt token vẫn có hàng sổ (is_error) nhờ `finish()` chạy ở mọi nhánh kết thúc.
// Lỗi TRƯỚC byte nội dung đầu tiên = JSON thường (kèm chuỗi dự phòng); lỗi SAU = khung `{"error":…}` rồi `[DONE]`.
// Không bao giờ log nội dung chunk. Nhịp `: keep-alive` mỗi 15 s khi nhà cung cấp im lặng.
import { brainLogger } from "../brain-core/log.js";
import { readRawUsage, type UsageReading } from "../brain-core/usage/read-usage.js";
import {
  GatewayError, acquireSlot, accountFor, chatPayload, failOf, firstEventTimeoutMs, gate, heartbeatInterval, ledgerOne, netFail, plan,
  providerConf, providerFetch, providerHeaders, replayHit, replayPut, requestIdOf, sanitizeProviderMessage, xBizcity,
  type CallCtx, type Ledgered, type Stored,
} from "./gateway.js";

const log = brainLogger("llm-gateway");
const HARD_CAP_MS = 10 * 60_000;
const REPLAY_MAX_BYTES = 512 * 1024;
const enc = new TextEncoder();

const SSE_HEADERS = { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", "x-accel-buffering": "no", connection: "keep-alive" };

export function errorResponse(err: unknown, ctx: CallCtx): Response {
  if (err instanceof GatewayError) return Response.json(err.body(), { status: err.status, headers: err.headers() });
  log.error({ tenantId: ctx.keyId, err: err instanceof Error ? err.message : String(err) }, "Cổng LLM (stream): lỗi nội bộ");
  return Response.json({ error: { code: "internal", message: "Lỗi nội bộ của cell" } }, { status: 500 });
}

/** Đọc từng payload `data:` của một luồng SSE (bỏ comment, bỏ dòng trống); null khi hết luồng */
class SseReader {
  private buf = "";
  private readonly dec = new TextDecoder();
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>;
  private done = false;
  constructor(body: ReadableStream<Uint8Array>) {
    this.reader = body.getReader();
  }
  async next(): Promise<string | null> {
    for (;;) {
      const nl = this.buf.indexOf("\n");
      if (nl >= 0) {
        const line = this.buf.slice(0, nl).replace(/\r$/, "");
        this.buf = this.buf.slice(nl + 1);
        if (line.startsWith("data:")) return line.slice(5).trim();
        continue;
      }
      if (this.done) {
        const rest = this.buf.trim();
        this.buf = "";
        return rest.startsWith("data:") ? rest.slice(5).trim() : null;
      }
      const { value, done } = await this.reader.read();
      if (done) this.done = true;
      else this.buf += this.dec.decode(value, { stream: true });
    }
  }
  cancel(): void {
    void this.reader.cancel().catch(() => undefined);
  }
}

const framesResponse = (frames: string[]): Response => new Response(enc.encode(frames.map((f) => `${f}\n\n`).join("")), { status: 200, headers: SSE_HEADERS });

type Opened = { reader: SseReader; first: string; model: string; attempt: number; startedAt: number; ac: AbortController };

/** Chat SSE. Trả `Response` (JSON lỗi trước byte đầu, hoặc luồng SSE). Không ném. */
export async function runStream(body: Record<string, unknown>, ctx: CallCtx): Promise<Response> {
  const hit = replayHit(ctx);
  if (hit) {
    const v = await hit.value.catch(() => null);
    if (v?.kind === "sse") return framesResponse(v.frames);
  }
  let settle: (s: Stored | null) => void = () => undefined;
  const forget = ctx.idempotencyKey ? replayPut(ctx, new Promise<Stored | null>((r) => (settle = r))) : null;
  let release: (() => void) | null = null;
  try {
    await gate(ctx.keyId);
    const p = providerConf();
    if (!p) throw new GatewayError(503, "llm_not_ready", "Cell chưa cấu hình khoá LLM");
    const pl = plan(ctx.keyId, "chat", body.model, body.purpose, p, ctx.strict);
    const account = await accountFor(ctx.keyId);
    const requestId = requestIdOf(ctx.keyId, ctx.idempotencyKey);
    const callerOrPurpose = ctx.caller || pl.purpose;
    release = acquireSlot(ctx.keyId);

    // ── mở luồng nhà cung cấp tới khi có sự kiện đầu tiên (lỗi tới đây = JSON thường, có dự phòng) ──
    let opened: Opened | null = null;
    let last = new GatewayError(502, "provider_error", "provider: không có model để gọi");
    for (let n = 1; n <= pl.chain.length && !opened; n++) {
      const model = pl.chain[n - 1]!;
      const startedAt = Date.now();
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), firstEventTimeoutMs());
      try {
        const res = await providerFetch()(`${p.baseUrl}/chat/completions`, {
          method: "POST",
          headers: providerHeaders(p, ctx, "text/event-stream"),
          body: JSON.stringify(chatPayload(body, model, pl, p, true)),
          signal: ac.signal,
        });
        if (!res.ok || !res.body) {
          const f = failOf(p, res.status || 502, await res.text().catch(() => ""));
          last = f.error;
          if (f.retry && n < pl.chain.length) continue;
          throw last;
        }
        const reader = new SseReader(res.body);
        const first = await reader.next();
        if (first === null || first === "[DONE]") {
          reader.cancel();
          last = new GatewayError(502, "provider_error", "provider: luồng rỗng");
          if (n < pl.chain.length) continue;
          throw last;
        }
        const fj = safeJson(first);
        if (fj && typeof fj.error === "object" && fj.error) {
          reader.cancel();
          const code = Number((fj.error as { code?: unknown }).code) || 502;
          const f = failOf(p, code, JSON.stringify(fj));
          last = f.error;
          if (f.retry && n < pl.chain.length) continue;
          throw last;
        }
        opened = { reader, first, model, attempt: n, startedAt, ac };
      } catch (err) {
        if (err instanceof GatewayError) throw err;
        last = netFail(p, err).error;
        if (n >= pl.chain.length) throw last;
      } finally {
        clearTimeout(timer);
      }
    }
    if (!opened) throw last;
    const o = opened;
    const rel = release;
    release = null;
    const hard = setTimeout(() => o.ac.abort(), HARD_CAP_MS);

    // ── luồng trả về ──
    let usage: UsageReading | null = null;
    let served = o.model;
    let finished: Promise<Ledgered> | null = null;
    let cancelled = false;
    let hb: ReturnType<typeof setInterval> | undefined;
    let lastSent = Date.now();
    const kept: string[] = [];
    let keptBytes = 0;
    let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;

    const send = (frame: string, keep = true): void => {
      lastSent = Date.now();
      if (keep && keptBytes < REPLAY_MAX_BYTES) {
        kept.push(frame);
        keptBytes += frame.length;
      }
      try {
        controllerRef?.enqueue(enc.encode(`${frame}\n\n`));
      } catch {
        /* client đã ngắt */
      }
    };
    /** MỘT hàng sổ cho lần gọi này, ở mọi nhánh kết thúc (idempotent) */
    const finish = (isError: boolean, errorCode?: string): Promise<Ledgered> => {
      finished ??= (async () => {
        clearInterval(hb);
        clearTimeout(hard);
        try {
          return await ledgerOne({
            keyId: ctx.keyId, account, requestId, attempt: o.attempt, callerOrPurpose, purpose: "chat_web", p, model: served,
            usage, startedAt: o.startedAt, isError, errorCode, stream: true,
          });
        } finally {
          rel();
        }
      })();
      return finished;
    };

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controllerRef = controller;
        hb = setInterval(() => {
          if (Date.now() - lastSent >= heartbeatInterval()) send(": keep-alive", false);
        }, Math.max(5, Math.floor(heartbeatInterval() / 2)));
        void (async () => {
          let payload: string | null = o.first;
          try {
            while (payload !== null) {
              if (payload === "[DONE]") break;
              const j = safeJson(payload);
              if (j && typeof j.error === "object" && j.error) throw new Error(sanitizeProviderMessage((j.error as { message?: unknown }).message ?? "stream error"));
              if (j) {
                if (typeof j.model === "string" && j.model) served = j.model;
                const u = readRawUsage(j.usage);
                if (u) usage = u;
              }
              send(`data: ${payload}`);
              payload = await o.reader.next();
            }
            const l = await finish(false);
            send(`data: ${JSON.stringify({ x_bizcity: xBizcity(requestId, l, served) })}`);
            send("data: [DONE]");
            settle({ kind: "sse", frames: kept });
          } catch (err) {
            // sau byte nội dung: hàng sổ is_error giữ token đã thấy, rồi khung lỗi + [DONE]
            await finish(true, cancelled ? "client_cancel" : "stream_error").catch(() => undefined);
            if (!cancelled) {
              const name = p.openrouter ? "openrouter" : "provider";
              send(`data: ${JSON.stringify({ error: { code: "provider_error", message: `${name}: ${sanitizeProviderMessage(err instanceof Error ? err.message : err)}` } })}`, false);
              send("data: [DONE]", false);
            }
            settle(null);
            forget?.();
          } finally {
            o.reader.cancel();
            try {
              controller.close();
            } catch {
              /* đã đóng */
            }
          }
        })();
      },
      cancel() {
        cancelled = true;
        o.ac.abort();
        o.reader.cancel();
        void finish(true, "client_cancel").catch(() => undefined);
        settle(null);
        forget?.();
      },
    });
    return new Response(stream, { status: 200, headers: SSE_HEADERS });
  } catch (err) {
    release?.();
    settle(null);
    forget?.();
    return errorResponse(err, ctx);
  }
}

function safeJson(s: string): Record<string, unknown> | null {
  try {
    const j = JSON.parse(s) as unknown;
    return j && typeof j === "object" ? (j as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
