import type { API } from "zca-js";
import { createLogger } from "../shared/logger.js";

export type RawMessageHandler = (rawMessage: unknown) => Promise<void> | void;

const MAX_RECONNECT_DELAY_MS = 60_000;

/** zca-js `CloseReason`: 3000 = nick này đã có phiên listener khác, 3003 = bị đá */
const CLOSE_DUPLICATE = 3000;
const CLOSE_KICKED = 3003;
/** Phiên khác đang giữ nick: kết nối lại dồn dập chỉ đá qua đá lại - lùi dài hơn hẳn */
const CONFLICT_BASE_DELAY_MS = 30_000;
const MAX_CONFLICT_DELAY_MS = 300_000;
/** Kết nối sống ít nhất chừng này mới coi là ổn định và đặt lại bộ đếm lùi */
const STABLE_AFTER_MS = 30_000;

export function isSessionConflictClose(code: number): boolean {
  return code === CLOSE_DUPLICATE || code === CLOSE_KICKED;
}

export function reconnectDelayMs(attempt: number, code: number): number {
  return isSessionConflictClose(code)
    ? Math.min(MAX_CONFLICT_DELAY_MS, CONFLICT_BASE_DELAY_MS * 2 ** attempt)
    : Math.min(MAX_RECONNECT_DELAY_MS, 2 ** attempt * 1000);
}

/**
 * Start listener cho 1 account, tự reconnect với backoff khi bị đóng.
 * Lưu ý: Zalo chỉ cho 1 web listener/account - mở Zalo Web trên trình duyệt
 * sẽ đá listener này ra (bot sẽ tự reconnect và đá ngược lại phiên web).
 * Trả về hàm stop() để shutdown sạch.
 */
export function startListener(
  accountId: string,
  api: API,
  onMessage: RawMessageHandler,
  /** [2026-10-20 10:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 — sự kiện nhóm (chủ thêm trợ lý vào nhóm ⇒ tự bật theo dõi) */
  onGroupEvent?: (ev: unknown) => void | Promise<void>,
): () => void {
  const log = createLogger(`listener:${accountId}`);
  let stopped = false;
  let reconnectAttempts = 0;
  let connectedAt = 0;

  api.listener.on("message", (message) => {
    Promise.resolve(onMessage(message)).catch((err) =>
      log.error({ err }, "Lỗi xử lý tin nhắn"),
    );
  });

  if (onGroupEvent) {
    api.listener.on("group_event", (ev) => {
      Promise.resolve(onGroupEvent(ev)).catch((err) => log.warn({ err: String(err) }, "Lỗi xử lý sự kiện nhóm"));
    });
  }

  api.listener.onConnected(() => {
    // Không đặt lại bộ đếm ngay: kết nối bị đóng sau vài ms (phiên khác giữ nick)
    // từng khiến `attempt` luôn = 1 và vòng kết nối lại chạy mỗi ~2 giây mãi mãi
    connectedAt = Date.now();
    log.info("Listener đã kết nối");
  });

  // `.on("error", ...)` chứ KHÔNG phải `.onError(cb)` (deprecated callback setter
  // của zca-js): `Listener` kế thừa `EventEmitter` của Node, mà Node có luật RIÊNG
  // cho tên event "error" - `.emit("error", ...)` mà không ai `.on("error", ...)`
  // sẽ bị Node NÉM LỖI RA NGOÀI thay vì im lặng bỏ qua như mọi tên event khác.
  // `.onError(cb)` chỉ gán một property callback thường, KHÔNG chặn được luật đó -
  // zca-js gọi cả hai (`onErrorCallback` rồi `emit("error", ...)`) trong cùng một
  // nhánh lỗi WebSocket. Thiếu dòng `.on("error", ...)` này thì một lần mất mạng
  // bình thường lúc kết nối (vd DNS/route chưa thông) làm SẬP CẢ PROCESS - đã đo
  // thật: `connect ETIMEDOUT` khi mạng chập chờn kéo sập luôn account đang chạy
  // tốt, và scheduled task không tự khởi động lại được vì tsx watch không thoát.
  api.listener.on("error", (error: unknown) => {
    log.error({ error }, "Listener báo lỗi");
  });

  api.listener.onClosed((code: number, reason: string) => {
    if (stopped) return;
    if (connectedAt > 0 && Date.now() - connectedAt >= STABLE_AFTER_MS) reconnectAttempts = 0;
    connectedAt = 0;
    const conflict = isSessionConflictClose(code);
    const delay = reconnectDelayMs(reconnectAttempts, code) + Math.floor(Math.random() * 1000);
    reconnectAttempts += 1;
    if (conflict) {
      log.error(
        { code, reason, attempt: reconnectAttempts, delayMs: delay },
        "Listener bị đóng vì nick đang có phiên khác (Zalo Web / cell khác / zca cũ) - tin khách sẽ không về cho tới khi phiên kia dừng",
      );
    } else {
      log.warn({ code, reason, attempt: reconnectAttempts, delayMs: delay }, "Listener bị đóng - sẽ kết nối lại");
    }

    setTimeout(() => {
      if (stopped) return;
      try {
        api.listener.stop(); // đảm bảo state sạch trước khi start lại
        api.listener.start();
      } catch (err) {
        log.error({ err }, "Reconnect thất bại - chờ lần onClosed kế tiếp");
      }
    }, delay);
  });

  api.listener.start();

  return () => {
    stopped = true;
    try {
      api.listener.stop();
    } catch {
      /* đã đóng sẵn */
    }
  };
}
