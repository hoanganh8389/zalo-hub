import { createLogger } from "../shared/logger.js";
import { backfillContactsFromDirectMessages } from "./contact-store.js";
import { backfillThreadsFromMessages } from "./thread-store.js";

const log = createLogger("startup-backfill");

/**
 * Nâng cấp DB từ bản chưa có dashboard: dựng threads + contacts từ messages
 * sẵn có. Từng backfill tự bỏ qua nếu bảng đích đã có dữ liệu nên gọi mỗi lần
 * khởi động đều an toàn.
 */
export async function runStartupBackfill(): Promise<void> {
  const threads = await backfillThreadsFromMessages();
  const contacts = await backfillContactsFromDirectMessages();
  if (threads > 0 || contacts > 0) {
    log.info({ threads, contacts }, "Backfill threads/contacts từ messages cũ");
  }
}
