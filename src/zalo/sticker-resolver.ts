import type { API } from "zca-js";
import { createLogger } from "../shared/logger.js";

/**
 * Tra chi tiết tin STICKER (nhãn dán) của cả batch: gộp nhãn chữ vào `text` +
 * đẩy ảnh tĩnh vào `images` để `persistBatchImages` (chạy NGAY SAU bước này ở
 * mọi call site) tự tải về - không cần viết lại logic tải/lưu ảnh, chỉ cần
 * TÁI DÙNG đúng field `images` sẵn có.
 *
 * Cùng vai trò tiền xử lý INPUT với `transcribeBatchVoice`/`readBatchDocuments`
 * (media-store.ts): content của tin sticker CHỈ có `{id, catId, type}`, không
 * chữ không ảnh, nên phải tra thêm mới "đọc" được. Khác 2 hàm kia ở chỗ cần
 * `api` (gọi thẳng Zalo, không phải provider ngoài) nên không đặt trong
 * media-store.ts.
 *
 * Lỗi từng tin không làm hỏng cả batch (đúng nguyên tắc persistBatchImages/
 * transcribeBatchVoice/readBatchDocuments).
 */

const log = createLogger("sticker");

/**
 * Chuỗi mã nội bộ dạng `[^10751.27703^]` - đo thật trên sticker thật
 * (2anh-zalo-bot, 13/9/2026): trường `text` của Zalo đôi khi chỉ là mã này
 * chứ không phải nhãn đọc được. In mã đó ra thì vô nghĩa với cả model lẫn
 * người xem lịch sử.
 */
const MA_NOI_BO_RE = /^\[\^[\d.]+\^\]$/;

function nhanChoSticker(text: unknown): string {
  const nhan = String(text ?? "").trim();
  return nhan && !MA_NOI_BO_RE.test(nhan) ? `[Nhãn dán: ${nhan}]` : "[Nhãn dán]";
}

export type StickerableMessage = {
  stickerRef?: { id: number; cateId: number; type: number };
  text: string;
  images: { url: string; localPath?: string }[];
};

export async function resolveBatchStickers(api: API, messages: StickerableMessage[]): Promise<void> {
  for (const msg of messages) {
    if (!msg.stickerRef) continue;
    try {
      const [detail] = await api.getStickersDetail(msg.stickerRef.id);
      msg.text = nhanChoSticker(detail?.text);
      const url = String(detail?.stickerUrl ?? "").trim();
      if (url) msg.images.push({ url });
      log.info({ id: msg.stickerRef.id, coAnh: Boolean(url) }, "Đã tra chi tiết sticker");
    } catch (err) {
      log.debug({ err, id: msg.stickerRef.id }, "Không tra được chi tiết sticker - báo chữ thường");
      msg.text = "[Nhãn dán - không tra được chi tiết]";
    }
  }
}
