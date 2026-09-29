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
