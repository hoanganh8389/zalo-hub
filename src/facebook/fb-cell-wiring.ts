// [2026-11-26 10:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 W4b-2 — đường tin vào Facebook của CELL ĐẦY ĐỦ (fb-inbound ⇒ hub-sink ⇒ Hub / Cake). Tách khỏi fb-account-manager để máy kết nối gọn
// dùng manager mà không kéo hub-sink / agent. Gọi một lần lúc Cell khởi động, TRƯỚC startAllFbAccounts. Hành vi giữ nguyên như bản import động trước đây.
import { dem, setFbInboundHandler } from "./fb-account-manager.js";
import { handleFbInbound } from "./fb-inbound.js";
import { createLogger } from "../shared/logger.js";

const log = createLogger("fb-account");

export function wireCellFbInbound(): void {
  setFbInboundHandler((id, e) => {
    void handleFbInbound(id, e)
      .then((kq) => dem(id, `inbound.${kq}`))
      .catch((err) => { dem(id, "inbound.error"); log.warn({ accountId: id }, `tin vào lỗi: ${(err as Error).message}`); });
  });
}
