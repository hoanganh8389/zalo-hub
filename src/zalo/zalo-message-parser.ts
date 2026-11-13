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
  // [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B19 — tin VIDEO (msgType "chat.video.msg") giữ URL + thời lượng/dung lượng/ảnh bìa
  // (trước đây chỉ giữ caption ⇒ video "mù", F7). `content.params` là JSON chuỗi kiểu zca-js sendVideo: `duration` tính bằng MILI giây, `fileSize` byte.
  /** URL tệp video (http/https) nếu đây là tin video - tầng đọc video (`src/video/video-read.ts`) tải về rồi đọc */
  videoUrl?: string;
  /** ảnh bìa video (Zalo `content.thumb`) nếu có */
  videoThumbUrl?: string;
  /** thời lượng video (giây) nếu Zalo gửi kèm trong `content.params.duration` (ms) */
  videoDurationSec?: number;
  /** dung lượng video (byte) nếu Zalo gửi kèm (`params.fileSize`) */
  videoBytes?: number;
  msgId: string;
  cliMsgId: string;
  isSelf: boolean;
  mentionsMe: boolean;
  // [2026-11-12 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-5 — người được @ trong tin (trừ chính nick, trừ @all); chỉ cho danh bạ nhóm, KHÔNG vào prompt
  /** người được @ trong tin: uid + tên cắt từ chữ theo `pos/len` của Zalo */
  mentions?: { uid: string; name: string }[];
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

// [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B19 — đọc thông tin phụ của tin video (pure, không throw)
/**
 * `content.params` của tin video là JSON (chuỗi, đôi khi đã là object): `duration` (ms, theo zca-js sendVideo), `fileSize` / `file_size` (byte).
 * Thiếu / rác ⇒ bỏ trường đó (undefined), không đoán.
 */
export function bizcityVideoMetaOf(content: Record<string, unknown>): { thumbUrl?: string; durationSec?: number; bytes?: number } {
  let params: Record<string, unknown> = {};
  const raw = content.params;
  if (typeof raw === "string" && raw.trim().startsWith("{")) {
    try {
      const v = JSON.parse(raw) as unknown;
      if (v && typeof v === "object" && !Array.isArray(v)) params = v as Record<string, unknown>;
    } catch {
      /* params rác ⇒ coi như không có */
    }
  } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    params = raw as Record<string, unknown>;
  }
  const num = (v: unknown): number | undefined => {
    const n = typeof v === "string" && v.trim() !== "" ? Number(v) : typeof v === "number" ? v : NaN;
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };
  const ms = num(params.duration ?? params.videoDuration ?? params.video_duration);
  const bytes = num(params.fileSize ?? params.file_size ?? params.size);
  const thumb = String(content.thumb ?? "").trim();
  return {
    ...(thumb.startsWith("http") ? { thumbUrl: thumb } : {}),
    ...(ms !== undefined ? { durationSec: Math.round(ms / 100) / 10 } : {}),
    ...(bytes !== undefined ? { bytes: Math.round(bytes) } : {}),
  };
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
  let video: ({ url: string } & ReturnType<typeof bizcityVideoMetaOf>) | undefined; // [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B19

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
        // [2026-10-18 02:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 — ca thật 2026-10-18 14:06: `propertyExt.ext` có thể là rác ({"shouldParseLinkOrContact":0}) thay vì đuôi ⇒ tên thành
        // "x.docx. {…}" và file Word bị coi là "định dạng chưa hỗ trợ". Chỉ nhận đuôi a-z0-9 ≤ 8 ký tự có ít nhất một chữ cái (7z, mp3 được; "0" thì không); không thì dùng đuôi có sẵn trong tên.
        const rawExt = String((data.propertyExt as { ext?: unknown } | undefined)?.ext ?? "")
          .trim()
          .toLowerCase();
        const extFromProperty = /^(?=.*[a-z])[a-z0-9]{1,8}$/.test(rawExt) ? rawExt : "";
        const ten = title || "tai-lieu";
        documentFileName =
          extFromProperty && extensionFromFileName(ten) !== extFromProperty ? `${ten}.${extFromProperty}` : ten;
      }
    }
    // [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B19 — tin video: href ⇒ videoUrl (KHÔNG vào images/documentUrl), params ⇒ thời lượng/dung lượng
    if (msgType === "chat.video.msg") {
      const c = content as Record<string, unknown>;
      const href = String(c.href ?? "").trim();
      if (href.startsWith("http")) {
        video = { url: href, ...bizcityVideoMetaOf(c) };
      }
    }
  }

  const mentions = Array.isArray(data.mentions) ? data.mentions : [];
  const mentionsMe = mentions.some((m: any) => String(m?.uid) === selfId);
  // [2026-11-12 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-5 — trước đây uid người được @ bị bỏ ⇒ model chỉ có chữ "@Tên" rồi hỏi người dùng userId
  const nguoiDuocTag: { uid: string; name: string }[] = [];
  for (const m of mentions as any[]) {
    const uid = String(m?.uid ?? "");
    const pos = Number(m?.pos);
    const len = Number(m?.len);
    if (!/^\d{5,}$/.test(uid) || uid === selfId || !Number.isInteger(pos) || !Number.isInteger(len) || pos < 0 || len <= 1) continue;
    const name = text.slice(pos, pos + len).replace(/^@+/, "").trim();
    if (name) nguoiDuocTag.push({ uid, name });
  }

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
    ...(video ? { videoUrl: video.url, videoThumbUrl: video.thumbUrl, videoDurationSec: video.durationSec, videoBytes: video.bytes } : {}), // [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B19
    msgId: String(data.msgId ?? ""),
    cliMsgId: String(data.cliMsgId ?? ""),
    isSelf: Boolean(message?.isSelf),
    mentionsMe,
    ...(nguoiDuocTag.length > 0 ? { mentions: nguoiDuocTag } : {}), // [2026-11-12 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-5
    rawData: data,
  };
}
