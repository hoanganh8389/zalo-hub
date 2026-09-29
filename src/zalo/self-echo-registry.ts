import { createLogger } from "../shared/logger.js";

/**
 * Khớp `msgId` (chỉ có trong response `sendMessage`) với `cliMsgId` (chỉ có
 * trong tiếng vọng "isSelf" mà listener nhận lại sau khi bot tự gửi tin) -
 * `api.undo()` cần CẢ HAI, mà không nơi nào có sẵn cả hai cùng lúc.
 *
 * Đã ĐO THẬT trên VPS 2026-09-14: response `sendMessage` CHỈ có `msgId`
 * (`{"msgId":"..."}`), giả định ban đầu (cliMsgId nằm trong cùng response)
 * SAI hoàn toàn - `undo_message` không tìm được id nào dù tin vừa gửi xong.
 * Doc chính thức của zca-js (`Message.d.ts`) ghi rõ: mọi tin qua listener,
 * kể cả tin do CHÍNH tài khoản đang login gửi, đều echo lại với cờ
 * `isSelf: true` và ĐẦY ĐỦ `msgId` + `cliMsgId` - đây là nguồn duy nhất có
 * đủ cả hai giá trị.
 *
 * **Điều kiện ẨN dễ bỏ sót**: zca-js chỉ THẬT SỰ emit sự kiện "message" cho
 * tin isSelf khi option `selfListen: true` lúc khởi tạo `Zalo(...)` - mặc
 * định (`false`) làm Listener `continue` bỏ qua NGAY trong vòng lặp xử lý
 * websocket, echo không bao giờ tới nơi dù code khớp echo ở đây đúng 100%.
 * Xem comment ở `zalo-client.ts` - đã ĐO THẬT đúng ca này (module này viết
 * xong, deploy, vẫn "không có tin nào thu hồi được" cho tới khi bật cờ đó).
 *
 * KHÔNG chặn đường gửi: `waitForCliMsgId` chạy fire-and-forget ở tầng gọi
 * (`deliver-chat-reply.ts`), tiếng vọng tới sau vài trăm ms tới vài giây
 * không được làm chậm câu trả lời xuống Zalo - undo_message chỉ "chưa thu
 * hồi được" trong khoảng chờ đó, không có gì khác bị ảnh hưởng.
 */

const log = createLogger("self-echo");

type NguoiCho = { resolve: (cliMsgId: string | undefined) => void };

/** Echo đã tới nhưng CHƯA có ai gọi waitForCliMsgId - tự dọn sau TTL */
const echoChuaAiCho = new Map<string, string>();
/** Đang có người chờ echo của msgId này tới */
const nguoiDangCho = new Map<string, NguoiCho[]>();

const TTL_ECHO_CHUA_AI_CHO_MS = 15_000;

function khoa(accountId: string, msgId: string): string {
  return `${accountId}:${msgId}`;
}

/** Gọi từ incoming-message-router.ts mỗi khi thấy tin isSelf - nguồn DUY NHẤT có cliMsgId thật */
export function recordSelfEcho(accountId: string, msgId: string, cliMsgId: string): void {
  const k = khoa(accountId, msgId);
  const nguoiCho = nguoiDangCho.get(k);
  if (nguoiCho && nguoiCho.length > 0) {
    nguoiDangCho.delete(k);
    for (const nc of nguoiCho) nc.resolve(cliMsgId);
    return;
  }
  // Echo tới TRƯỚC khi sendOne kịp đăng ký chờ (race hiếm nhưng có thể xảy
  // ra) - cất tạm để waitForCliMsgId gọi sau vẫn thấy được.
  echoChuaAiCho.set(k, cliMsgId);
  setTimeout(() => echoChuaAiCho.delete(k), TTL_ECHO_CHUA_AI_CHO_MS).unref();
}

/**
 * Chờ (tối đa `timeoutMs`) cliMsgId của 1 msgId vừa gửi.
 *
 * `undefined` nếu hết giờ vẫn chưa thấy echo - listener có thể chậm, mất kết
 * nối, hoặc (hiếm) Zalo không echo ca này; `undo_message` sẽ báo tin đó
 * "chưa/không thu hồi được" thay vì đoán bừa.
 */
export function waitForCliMsgId(
  accountId: string,
  msgId: string,
  timeoutMs = 10_000,
): Promise<string | undefined> {
  const k = khoa(accountId, msgId);
  const daCo = echoChuaAiCho.get(k);
  if (daCo !== undefined) {
    echoChuaAiCho.delete(k);
    return Promise.resolve(daCo);
  }

  return new Promise((resolve) => {
    const nguoiCho: NguoiCho = {
      resolve: (cliMsgId) => {
        clearTimeout(timer);
        resolve(cliMsgId);
      },
    };
    const timer = setTimeout(() => {
      const list = nguoiDangCho.get(k);
      if (list) {
        const idx = list.indexOf(nguoiCho);
        if (idx >= 0) list.splice(idx, 1);
        if (list.length === 0) nguoiDangCho.delete(k);
      }
      log.debug({ accountId, msgId }, "Hết giờ chờ self-echo - tin này sẽ chưa thu hồi được");
      resolve(undefined);
    }, timeoutMs).unref();
    const list = nguoiDangCho.get(k) ?? [];
    list.push(nguoiCho);
    nguoiDangCho.set(k, list);
  });
}

/** Xóa hết trạng thái - chỉ test dùng, để các ca không ảnh hưởng lẫn nhau */
export function resetSelfEchoRegistry(): void {
  echoChuaAiCho.clear();
  nguoiDangCho.clear();
}
