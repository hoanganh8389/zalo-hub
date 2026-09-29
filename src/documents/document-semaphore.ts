import { getTuning } from "../config/runtime-tuning-settings.js";

/**
 * Semaphore + timeout cho việc dựng tài liệu docx/xlsx/pptx (1a-8, D-L19 = b):
 * việc nặng CPU chạy TRONG tiến trình (đã bỏ tạo PDF/Chrome - D-L22) nên N
 * tenant cùng "xuất file" không được ghim event loop. Vượt trần thì xếp hàng;
 * quá `DOCUMENT_RENDER_TIMEOUT_MS` thì ném lỗi để tool trả kết quả lỗi cho model
 * thay vì giữ suất mãi.
 */

let active = 0;
const queue: (() => void)[] = [];

export class DocumentRenderTimeoutError extends Error {
  constructor(ms: number) {
    super(`dựng tài liệu quá ${ms} ms`);
    this.name = "DocumentRenderTimeoutError";
  }
}

async function acquire(): Promise<() => void> {
  if (active >= getTuning("DOCUMENT_RENDER_CONCURRENCY")) {
    await new Promise<void>((r) => queue.push(r));
  }
  active++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    active--;
    queue.shift()?.();
  };
}

export async function withDocumentSemaphore<T>(work: () => Promise<T>): Promise<T> {
  const release = await acquire();
  const ms = getTuning("DOCUMENT_RENDER_TIMEOUT_MS");
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DocumentRenderTimeoutError(ms)), ms);
  });
  try {
    return await Promise.race([work(), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
    release();
  }
}

/** Cho /wp/metrics và test */
export function documentSemaphoreSnapshot(): { active: number; queued: number } {
  return { active, queued: queue.length };
}
