import { createLogger } from "./logger.js";
import { downloadFromPublicUrl } from "./safe-remote-download.js";

const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;

const log = createLogger("download-document");

export type DownloadedDocument = { data: Buffer; fileName: string };

/**
 * Tải file đính kèm (PDF/Word/Excel/PowerPoint) về buffer - mirror
 * `download-audio.ts`. Lỗi gì cũng trả null - file hỏng không được chặn cả
 * lượt xử lý (`readBatchDocuments` tự quyết định thông báo gì), chỉ log debug
 * để không mất dấu hoàn toàn.
 */
export async function downloadDocument(url: string): Promise<DownloadedDocument | null> {
  try {
    const file = await downloadFromPublicUrl(url, { maxBytes: MAX_DOCUMENT_BYTES });
    return { data: file.data, fileName: file.fileName || "tai-lieu" };
  } catch (err) {
    log.debug({ err }, "Không tải được file đính kèm");
    return null;
  }
}

// [2026-10-18 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M1 — tệp GHI ÂM (cuộc họp 1 giờ ≈ 30-60 MB) cần trần riêng; tài liệu giữ 20 MB
export const MAX_RECORDING_BYTES = 150 * 1024 * 1024;

/** Tải tệp ghi âm (.m4a/.mp3/…) - như downloadDocument nhưng trần 150 MB. null = lỗi / quá lớn. */
export async function downloadRecording(url: string): Promise<DownloadedDocument | null> {
  try {
    const file = await downloadFromPublicUrl(url, { maxBytes: MAX_RECORDING_BYTES });
    return { data: file.data, fileName: file.fileName || "ghi-am" };
  } catch (err) {
    log.debug({ err }, "Không tải được tệp ghi âm");
    return null;
  }
}
