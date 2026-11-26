// [2026-11-26 09:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-12 (K4) — máy kết nối gọn `zalo-hub-connector`: gửi bizcity_touch@1 THẲNG tới Open CRM (Tự cài, không Hub).
// Dùng lại outbox của cell (bảng outbox, backoff, dead) nhưng KHÔNG dùng hub-sink (hub-sink chạy kèm việc AI định kỳ ⇒ kéo agent vào image).
// POST {CAKE_URL}/ingress/v1/touch · Authorization: Bearer CAKE_CONNECTOR_KEY · X-Bizcity-Signature: t=<unix>,v1=hmac-sha256(CAKE_CONNECTOR_SECRET, t.thân)
// · Idempotency-Key = docKey|version · traceparent. 5xx / 429 / mạng ⇒ thử lại theo backoff; 4xx khác ⇒ dead (Cake từ chối hợp đồng).
import { createHash, createHmac } from "node:crypto";
import type { BizcityTouchWire } from "../hub-sink/bizcity-touch.js";
import { enqueueOutbox, listDueOutbox, markOutboxFailed, markOutboxSent, NON_RETRYABLE_ATTEMPTS } from "../hub-sink/outbox-store.js";
import { createLogger } from "../shared/logger.js";

const log = createLogger("connector-cake");

export type CakeTarget = { url: string; key: string; secret: string; fetchImpl?: typeof fetch };
export const CONNECTOR_TENANT = 1;

export function cakeTarget(): CakeTarget {
  const url = (process.env.CAKE_URL ?? "").replace(/\/+$/, ""), key = process.env.CAKE_CONNECTOR_KEY ?? "", secret = process.env.CAKE_CONNECTOR_SECRET ?? "";
  if (!url || key.length < 16 || secret.length < 32) throw new Error("Thiếu CAKE_URL / CAKE_CONNECTOR_KEY (≥16) / CAKE_CONNECTOR_SECRET (≥32) — open-setup sinh sẵn khi cài");
  return { url, key, secret };
}

export const signBody = (secret: string, body: string, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;

/** Xếp một touch vào outbox (cùng giao dịch / thứ tự với dòng khác); worker gửi sau. */
export function queueTouch(accountId: string, touch: BizcityTouchWire): Promise<number> {
  return enqueueOutbox(CONNECTOR_TENANT, accountId, { event: "bizcity_touch", ...touch });
}

/** Gửi một touch. Ném lỗi kèm `retryable`. */
export async function postTouch(t: CakeTarget, touch: BizcityTouchWire): Promise<void> {
  const body = JSON.stringify(touch);
  const h = createHash("sha256").update(touch.eventId).digest("hex");
  let res: Response;
  try {
    res = await (t.fetchImpl ?? fetch)(`${t.url}/ingress/v1/touch`, {
      method: "POST", body, signal: AbortSignal.timeout(15_000),
      headers: {
        "content-type": "application/json", authorization: `Bearer ${t.key}`, "x-bizcity-contract": "bizcity_touch@1",
        "x-bizcity-signature": signBody(t.secret, body), "idempotency-key": `${touch.docKey}|${touch.version}`, traceparent: `00-${h.slice(0, 32)}-${h.slice(32, 48)}-01`,
      },
    });
  } catch (err) {
    throw Object.assign(new Error(`không tới được Cake: ${err instanceof Error ? err.message : String(err)}`), { retryable: true });
  }
  if (res.ok) return;
  throw Object.assign(new Error(`Cake trả ${res.status}`), { retryable: res.status >= 500 || res.status === 429 || res.status === 408 });
}

let busy = false;
/** Một lượt: gửi mọi touch đến hạn. Trả số đã gửi. */
export async function drainToCake(t: CakeTarget, nowUtc = new Date().toISOString()): Promise<number> {
  if (busy) return 0;
  busy = true;
  let sent = 0;
  try {
    for (const row of await listDueOutbox(nowUtc, 50, ["bizcity_touch"])) {
      const { event: _e, ...touch } = row.payload as { event: string } & BizcityTouchWire;
      try {
        await postTouch(t, touch as BizcityTouchWire);
        await markOutboxSent(row.id);
        sent++;
      } catch (err) {
        const retry = (err as { retryable?: boolean }).retryable !== false;
        const st = await markOutboxFailed(row.id, retry ? row.attempts + 1 : NON_RETRYABLE_ATTEMPTS, (err as Error).message);
        if (st === "dead") log.error({ outboxId: row.id, attempts: row.attempts + 1 }, "Touch tới Cake chết sau nhiều lần thử");
      }
    }
  } finally { busy = false; }
  return sent;
}

let timer: NodeJS.Timeout | null = null;
export function startCakeWorker(t: CakeTarget, everyMs = 2000): void {
  if (timer) return;
  timer = setInterval(() => void drainToCake(t).catch((err) => log.warn({ err: String(err) }, "Lượt gửi Cake lỗi")), everyMs);
  timer.unref?.();
}
export function stopCakeWorker(): void { if (timer) clearInterval(timer); timer = null; }
