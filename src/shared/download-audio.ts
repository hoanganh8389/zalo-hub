import { createLogger } from "./logger.js";
import { downloadFromPublicUrl } from "./safe-remote-download.js";

const MAX_AUDIO_BYTES = 15 * 1024 * 1024;

const log = createLogger("download-audio");

export type DownloadedAudio = { data: Buffer; mediaType: string; fileName: string };

/**
 * Tải file âm thanh (tin nhắn thoại) về buffer - mirror `download-image.ts`.
 * Voice note Zalo thường nhỏ (vài trăm KB tới vài MB), 15MB đủ dư biên. Lỗi gì
 * cũng trả null - audio hỏng không được chặn cả lượt xử lý (`transcribeBatchVoice`
 * tự quyết định thông báo gì), chỉ log debug để không mất dấu hoàn toàn.
 */
export async function downloadAudio(url: string): Promise<DownloadedAudio | null> {
  try {
    const file = await downloadFromPublicUrl(url, { maxBytes: MAX_AUDIO_BYTES });
    // Zalo CDN có thể không trả đúng content-type audio - m4a là định dạng gốc
    // Zalo dùng cho voice note nên fallback về đó thay vì audio/mpeg chung chung.
    const mediaType = file.mediaType.startsWith("audio/") ? file.mediaType : "audio/mp4";
    return { data: file.data, mediaType, fileName: file.fileName || "voice.m4a" };
  } catch (err) {
    log.debug({ err }, "Không tải được audio");
    return null;
  }
}
