/**
 * Nguồn gốc của tin mà CHÍNH nick bot gửi ra, khớp qua `msgId` khi tiếng vọng
 * self-echo về listener (parity `mapping.direction=out` của zca `wpSink.ts`):
 *
 *   - `crm`: nhân viên gửi qua `/wp/outbound` ⇒ forward `origin=crm` + tự pause
 *     thread (1a-7).
 *   - `bot`: câu trả lời của agent (deliverChatReply) ⇒ KHÔNG forward lại như
 *     inbound (đã đi `bot_reply`).
 *   - không có ⇒ chủ nick gõ trên điện thoại ⇒ `origin=native_zalo`.
 *
 * Sống trong bộ nhớ với TTL: echo về sau vài trăm ms tới vài giây; mất echo
 * (restart giữa chừng) chỉ làm một tin bị gán `native_zalo` - chấp nhận được.
 */

/** [2026-11-26 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-7 — `cake` = nhân viên gửi từ Open CRM (bizcity_channel_command@1): vọng về WP như `crm`, không phát bizcity_touch (D018-4). */
export type OutboundOrigin = "crm" | "bot" | "cake";

const TTL_MS = 5 * 60_000;
const map = new Map<string, { origin: OutboundOrigin; at: number }>();

function key(accountId: string, msgId: string): string {
  return `${accountId}:${msgId}`;
}

export function recordOutboundOrigin(accountId: string, msgId: string, origin: OutboundOrigin): void {
  if (!msgId) return;
  map.set(key(accountId, msgId), { origin, at: Date.now() });
  if (map.size > 5_000) donDep();
}

export function takeOutboundOrigin(accountId: string, msgId: string): OutboundOrigin | undefined {
  const k = key(accountId, msgId);
  const v = map.get(k);
  if (!v) return undefined;
  map.delete(k);
  return Date.now() - v.at <= TTL_MS ? v.origin : undefined;
}

function donDep(): void {
  const now = Date.now();
  for (const [k, v] of map) if (now - v.at > TTL_MS) map.delete(k);
}

export function resetOutboundOriginRegistry(): void {
  map.clear();
  inflight.clear();
}

/*
 * [2026-09-28 Claude Opus 5.5] PHASE-0.81 P0-6 - echo tới TRƯỚC khi biết msgId của bot.
 *
 * `deliverChatReply` chỉ ghi `bot` sau khi gửi XONG mọi đoạn (và msgId chỉ có khi response
 * sendMessage về), còn tiếng vọng qua websocket có thể về sớm hơn. Khi đó echo không thấy
 * nguồn ⇒ bị forward `native_zalo` ⇒ WP lưu tin của bot như chủ nick gõ và bỏ `bot_reply`
 * cùng msgId là tin trùng (canary 2026-09-28: CRM không có dòng `agent_bot` nào).
 *
 * Cách chữa: đếm lần bot ĐANG gửi theo (account, thread). Echo không có nguồn mà thread
 * đang có bot gửi ⇒ đợi lần gửi đó xong (tối đa `ECHO_SETTLE_MAX_MS`) rồi mới quyết.
 */
export const ECHO_SETTLE_MAX_MS = 30_000;

type Inflight = { n: number; waiters: Array<() => void> };
const inflight = new Map<string, Inflight>();

/**
 * Bắt đầu một lần CHÍNH NICK gửi trên thread (bot - `deliverChatReply`, hoặc nhân viên - `/wp/outbound`);
 * gọi hàm trả về (một lần) khi đã gửi xong VÀ đã ghi nguồn (`bot`/`crm`) cho các msgId.
 */
export function beginOwnSend(accountId: string, threadId: string): () => void {
  const k = key(accountId, threadId);
  const cur = inflight.get(k) ?? { n: 0, waiters: [] };
  cur.n += 1;
  inflight.set(k, cur);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const c = inflight.get(k);
    if (!c) return;
    c.n -= 1;
    if (c.n > 0) return;
    inflight.delete(k);
    for (const w of c.waiters) w();
  };
}

export function ownSendInFlight(accountId: string, threadId: string): boolean {
  return (inflight.get(key(accountId, threadId))?.n ?? 0) > 0;
}

/** Xong khi thread không còn lần chính nick gửi nào, hoặc hết `maxMs` (đường cũ: coi như chủ nick gõ - `native_zalo`). */
export function whenOwnSendsSettle(accountId: string, threadId: string, maxMs = ECHO_SETTLE_MAX_MS): Promise<void> {
  const c = inflight.get(key(accountId, threadId));
  if (!c || c.n <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(resolve, maxMs);
    c.waiters.push(() => {
      clearTimeout(t);
      resolve();
    });
  });
}
