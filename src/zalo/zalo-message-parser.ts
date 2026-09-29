import { ThreadType } from "zca-js";
import { pickImageVariant, type ImageQuality } from "./zalo-image-variant.js";

export type IncomingImage = {
  url: string;
  /** Đường dẫn file đã lưu trong data/media (tương đối với DATA_DIR) - có sau khi persist */
  localPath?: string;
};

export type ParsedMessage = {
  accountId: string;
  threadId: string;
  threadType: ThreadType;
  isGroup: boolean;
  senderId: string;
  senderName: string;
  text: string;
  images: IncomingImage[];
  /**
   * URL file âm thanh nếu đây là tin nhắn THOẠI (msgType "chat.voice") - có
   * nghĩa cho tới khi `transcribeBatchVoice` (media-store.ts) chạy và gộp
   * transcript vào `text`. Giữ nguyên field này SAU khi phiên âm xong (không
   * xóa) để `describeForHistory` biết mà gắn note `[tin nhắn thoại]`.
   */
  voiceUrl?: string;
  /**
   * URL file đính kèm nếu đây là tin CHIA SẺ FILE (msgType "share.file" - xác
   * nhận từ `getClientMessageType` thật của zca-js). Cùng vòng đời với
   * `voiceUrl`: có nghĩa cho tới khi `readBatchDocuments` (media-store.ts)
   * chạy và gộp nội dung trích được vào `text`.
   */
  documentUrl?: string;
  /** Tên file gốc (nếu Zalo trả về) - dùng đặt tên khi tải tạm + hiện trong note history */
  documentFileName?: string;
  /**
   * Tham chiếu STICKER nếu đây là tin NHÃN DÁN (msgType "chat.sticker") - có
   * nghĩa cho tới khi `resolveBatchStickers` (sticker-resolver.ts) tra chi
   * tiết qua Zalo rồi gộp nhãn chữ vào `text` + ảnh tĩnh vào `images`. Content
   * của tin sticker CHỈ có 3 số này, không chữ không ảnh - phải tra thêm mới
   * "đọc" được, cùng vai trò tiền xử lý với `voiceUrl`/`documentUrl`.
   */
  stickerRef?: { id: number; cateId: number; type: number };
  msgId: string;
  cliMsgId: string;
  isSelf: boolean;
  mentionsMe: boolean;
  /** data gốc của zca-js - dùng cho quote khi trả lời */
  rawData: Record<string, unknown>;
};

/**
 * Nội dung ghi vào history cho 1 tin đến. Ảnh không vào được cột text nên để
 * lại dấu vết đếm được; tin chỉ có ảnh vẫn phải có chữ, nếu không lượt sau
 * model đọc history thấy một dòng trống không hiểu chuyện gì đã xảy ra.
 */
export function describeForHistory(msg: ParsedMessage): string {
  const imageNote = msg.images.length > 0 ? ` [gửi kèm ${msg.images.length} ảnh]` : "";
  const voiceNote = msg.voiceUrl ? ` [tin nhắn thoại]` : "";
  const documentNote = msg.documentUrl ? ` [gửi kèm file ${msg.documentFileName ?? ""}]`.trimEnd() : "";
  const gopLai = `${msg.text}${imageNote}${voiceNote}${documentNote}`.trim();
  if (gopLai) return gopLai;
  // Sticker CHƯA qua resolveBatchStickers (msg.text vẫn rỗng, ảnh tĩnh chưa
  // gắn vào images) thì rơi vào nhánh này - trả nhãn riêng thay vì "[ảnh]"
  // chung chung, để dòng ghi passive đầu tiên (trước khi async cập nhật) vẫn
  // nói đúng đây là sticker chứ không phải ảnh thường.
  return msg.stickerRef ? "[nhãn dán]" : "[ảnh]";
}

/**
 * Đuôi file (không dấu chấm, chữ thường) từ tên file - "" nếu không nhận ra
 * được. Export để `media-store.ts` dùng LẠI đúng logic này khi tách đuôi từ
 * `documentFileName` - tránh viết trùng regex ở 2 nơi rồi lệch nhau.
 */
export function extensionFromFileName(fileName: string): string {
  const match = /\.([a-z0-9]+)$/i.exec(fileName.trim());
  return match ? match[1]!.toLowerCase() : "";
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * @param imageQuality cỡ ảnh lấy từ payload Zalo - caller truyền
 * env.ZALO_IMAGE_QUALITY vào để module này thuần, test khỏi cần setupTestEnv
 * (cùng lý do với `botEnabledForThread` của allowlist-filter).
 */
export function parseIncomingMessage(
  accountId: string,
  selfId: string,
  message: any,
  imageQuality: ImageQuality = "normal",
): ParsedMessage {
  const data = message?.data ?? {};
  const content = data.content;
  const msgType = String(data.msgType ?? "");

  let text = "";
  const images: IncomingImage[] = [];
  let voiceUrl: string | undefined;
  let documentUrl: string | undefined;
  let documentFileName: string | undefined;
  let stickerRef: { id: number; cateId: number; type: number } | undefined;

  if (msgType === "chat.sticker" && content && typeof content === "object") {
    // Content của tin sticker CHỈ có {id, catId|cateId, type} - không có field
    // text/href như mọi loại đính kèm khác, nên tách nhánh riêng NGOÀI khối
    // if/else content bên dưới (khối đó giả định content luôn có title/href).
    const c = content as Record<string, unknown>;
    const id = Number(c.id);
    if (Number.isFinite(id) && id > 0) {
      stickerRef = { id, cateId: Number(c.catId ?? c.cateId) || 0, type: Number(c.type) || 0 };
    }
  } else if (typeof content === "string") {
    text = content;
  } else if (content && typeof content === "object") {
    // Tin nhắn media: content là object có href/thumb + title (caption)
    text = String(content.title ?? content.description ?? "");
    // Zalo gửi kèm nhiều cỡ của cùng 1 ảnh. Lấy `hd` (bản to nhất) là tốn
    // token vô ích: ảnh HD 977x2128 ~2500 token mỗi lần vào context.
    const picked = msgType.includes("photo")
      ? pickImageVariant(content as Record<string, unknown>, imageQuality)
      : null;
    if (picked) {
      images.push({ url: picked.url });
    }
    // Tin nhắn THOẠI (msgType "chat.voice" - xác nhận từ getClientMessageType
    // của chính zca-js): content dùng chung field `href` với mọi loại đính
    // kèm khác (video test cũng chỉ có href, không có field voiceUrl riêng).
    if (msgType.includes("voice")) {
      const href = String((content as Record<string, unknown>).href ?? "").trim();
      if (href.startsWith("http")) voiceUrl = href;
    }
    // Tin CHIA SẺ FILE (msgType "share.file" - xác nhận từ getClientMessageType
    // thật của zca-js, KHÁC "chat.photo"/"chat.voice"). Đuôi file ưu tiên đọc
    // từ `propertyExt.ext` (field riêng của TMessage, không nằm trong content -
    // đáng tin hơn suy ra từ tên hiển thị), fallback đuôi có sẵn trong title.
    // Ép documentFileName LUÔN có đúng đuôi đã xác định để tầng đọc file sau
    // này (`readBatchDocuments`) chỉ cần tách đuôi từ 1 chỗ duy nhất.
    if (msgType === "share.file") {
      const href = String((content as Record<string, unknown>).href ?? "").trim();
      if (href.startsWith("http")) {
        documentUrl = href;
        const title = String((content as Record<string, unknown>).title ?? "").trim();
        const extFromProperty = String((data.propertyExt as { ext?: unknown } | undefined)?.ext ?? "")
          .trim()
          .toLowerCase();
        const ten = title || "tai-lieu";
        documentFileName =
          extFromProperty && extensionFromFileName(ten) !== extFromProperty ? `${ten}.${extFromProperty}` : ten;
      }
    }
  }

  const mentions = Array.isArray(data.mentions) ? data.mentions : [];
  const mentionsMe = mentions.some((m: any) => String(m?.uid) === selfId);

  return {
    accountId,
    threadId: String(message?.threadId ?? ""),
    threadType: message?.type ?? ThreadType.User,
    isGroup: message?.type === ThreadType.Group,
    senderId: String(data.uidFrom ?? ""),
    senderName: String(data.dName ?? "Người dùng"),
    text,
    images,
    voiceUrl,
    documentUrl,
    documentFileName,
    stickerRef,
    msgId: String(data.msgId ?? ""),
    cliMsgId: String(data.cliMsgId ?? ""),
    isSelf: Boolean(message?.isSelf),
    mentionsMe,
    rawData: data,
  };
}
