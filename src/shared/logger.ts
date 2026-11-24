import path from "node:path";
import pino from "pino";
import { dataDir, env } from "../config/env.js";
import { ensureUtf8Console } from "./console-encoding.js";
import { serializeErrorSafely } from "./safe-error-serializer.js";
import { currentTurnLogContext } from "./turn-log-context.js";

// Phải chạy trước khi có output đầu tiên, nếu không log tiếng Việt bị vỡ trên Windows
ensureUtf8Console();

/**
 * Log đi ra HAI nơi với hai mức khác nhau:
 *
 * - Terminal: theo LOG_LEVEL, mặc định `info`. Terminal cần GỌN để đọc lướt.
 * - File `data/logs/bot.<ngày>.log`: ghi MỌI mức kể cả debug. File cần ĐỦ, vì
 *   lúc cần tới nó là lúc sự cố đã xảy ra rồi, không quay ngược lại bật debug được.
 *
 * Không có file thì log chỉ tồn tại trong terminal đang chạy bot - đóng terminal
 * là mất sạch, và trên VPS thì không còn gì để lần lại khi có sự cố.
 *
 * `env` import được ở đây mà không sợ vòng phụ thuộc: env.ts chỉ kéo theo
 * current-datetime.ts, mà file đó không import gì cả.
 */

const isDev = process.env.NODE_ENV !== "production";

/** Terminal: dev thì tô màu cho dễ đọc, prod thì JSON thô ra stdout */
const consoleTarget = isDev
  ? {
      target: "pino-pretty",
      level: env.LOG_LEVEL,
      options: { translateTime: "SYS:HH:MM:ss", ignore: "pid,hostname" },
    }
  : { target: "pino/file", level: env.LOG_LEVEL, options: { destination: 1 } };

/** Thư mục chứa file log - dashboard đọc lại từ đây */
export const logDir = path.join(dataDir, "logs");

/**
 * File xoay vòng mỗi ngày, giữ LOG_FILE_KEEP_DAYS file gần nhất.
 * `mkdir: true` vì data/logs chưa tồn tại ở lần chạy đầu.
 */
const fileTarget = {
  target: "pino-roll",
  // trace = thấp nhất, tức là nhận hết. Cố ý khác LOG_LEVEL của terminal.
  level: "trace",
  options: {
    file: path.join(logDir, "bot"),
    extension: ".log",
    frequency: "daily",
    dateFormat: "yyyy-MM-dd",
    mkdir: true,
    // [2026-10-21 08:45 AM Johnny Chu - Chu Hoàng Anh] ca 2026-10-21: ổ đĩa VPS đầy ⇒ cell chết 38 lần. File log ghi mức trace không trần dung lượng;
    // nay mỗi file tối đa LOG_FILE_MAX_SIZE rồi xoay (bot.<ngày>.<n>.log); vẫn giữ LOG_FILE_KEEP_DAYS FILE gần nhất ⇒ trần cứng = MAX_SIZE × KEEP_DAYS (mặc định 50m × 7).
    size: env.LOG_FILE_MAX_SIZE,
    limit: { count: env.LOG_FILE_KEEP_DAYS },
  },
};

/**
 * [2026-10-21 08:45 AM Johnny Chu - Chu Hoàng Anh] ca 2026-10-21 08:35: `Error: ENOSPC: no space left on device, write` — "Unhandled 'error' event on ThreadStream"
 * làm cả process thoát (exit 1, 38 lần khởi động lại). Log KHÔNG được giết cell: lỗi ghi log được nuốt, báo MỘT lần ra stderr mỗi loại lỗi.
 */
const reported = new Set<string>();
function logTransport(): ReturnType<typeof pino.transport> {
  const targets: pino.TransportTargetOptions[] = env.LOG_FILE_ENABLED ? [consoleTarget, fileTarget] : [consoleTarget];
  const t = pino.transport({ targets });
  t.on("error", (err: unknown) => {
    const code = (err as { code?: unknown } | null)?.code;
    const key = typeof code === "string" ? code : "unknown";
    if (reported.has(key)) return;
    reported.add(key);
    try {
      process.stderr.write(`[logger] ghi log lỗi (${key}) — bỏ qua, cell vẫn chạy: ${err instanceof Error ? err.message : String(err)}\n`);
    } catch {
      /* stderr cũng hỏng: không còn gì để làm */
    }
  });
  return t;
}

export const logger = pino({
  // Mức GỐC phải thấp bằng target thấp nhất, không thì dòng debug bị chặn ngay
  // từ đây và target file không bao giờ nhận được
  level: env.LOG_FILE_ENABLED ? "trace" : env.LOG_LEVEL,
  // Ghép accountId/threadId/turnId vào MỌI dòng sinh ra trong một lượt, kể cả
  // dòng của module tự tạo logger riêng (các tool). Xem turn-log-context.ts để
  // biết vì sao không dùng child logger hay luồn tham số qua chữ ký hàm.
  // Ngoài lượt (khởi động, dashboard, cron dọn) không ghép gì.
  //
  // PHẢI trả BẢN SAO mới mỗi lần. `defaultMixinMergeStrategy` của pino
  // (`lib/proto.js`) làm `Object.assign(mixinObject, mergeObject)` - nó GHI ĐÈ
  // vào chính object mình trả về. Trả thẳng object trong AsyncLocalStorage thì
  // mỗi dòng log lại nhét trường của nó vào đó vĩnh viễn: đo trên lượt thật,
  // một dòng `web-fetch` phình lên 28 trường, mang theo cả `text`, `reasoning`,
  // `toolResults` của những dòng trước - vừa rác vừa rò nội dung tin nhắn sang
  // dòng chẳng liên quan, mà `readRecentLogs` chỉ đọc 4MB cuối nên dòng phình
  // ăn mất cửa sổ đọc.
  mixin: () => ({ ...currentTurnLogContext() }),
  // Đè bộ serialize `err` mặc định: bản gốc chép mọi thuộc tính của error, kéo
  // theo `requestBodyValues` của APICallError = system prompt + hội thoại + ảnh
  // base64 ra thẳng file log. Xem safe-error-serializer.ts để biết chi tiết.
  serializers: { err: serializeErrorSafely },
}, logTransport());

export const createLogger = (scope: string) => logger.child({ scope });
