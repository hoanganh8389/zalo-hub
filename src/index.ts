import { startConfigReconciler } from "./wp-surface/config-reconciler.js";
import { startBrainCore } from "./brain-core/index.js";
import { env } from "./config/env.js";
import { getEffectiveLlmSettings } from "./config/runtime-llm-settings.js";
import { closeDatabase, initDatabase, storeDriver } from "./db/index.js";
import { startMediaCleanupSchedule } from "./conversation/media-store.js";
import { startHubSinkWorker, stopHubSinkWorker } from "./hub-sink/hub-sink.js";
import { startScheduler, stopScheduler } from "./scheduler/scheduler-loop.js";
import { startDashboardServer, stopDashboardServer } from "./server/dashboard-server.js";
import { createLogger } from "./shared/logger.js";
import { startTempFileCleanupSchedule } from "./shared/temp-file-store.js";
import { startWpSurface, stopWpSurface } from "./wp-surface/server.js";
import { startAllAccounts, stopAllAccounts } from "./zalo/account-manager.js";

// Vòng đời tiến trình cũng cần scope: không có thì badge scope trên trang Logs
// trống trơn và KHÔNG LỌC ĐƯỢC - đúng lúc cần nhất là khi có uncaughtException
const logger = createLogger("bootstrap");

logger.info(
  {
    nodeEnv: env.NODE_ENV,
    provider: env.LLM_PROVIDER,
    model: env.LLM_MODEL,
    store: env.STORE_DRIVER,
    cellId: env.CELL_ID,
    hubMode: Boolean(env.CELL_SECRET),
  },
  "Khởi động zalo-hub",
);

// PHASE-0.80: mở cổng DB (SQLite/MySQL), chạy migration, nạp cache TRƯỚC mọi
// store. MySQL chết ở đây thì thoát ngay - không được rơi âm thầm về SQLite.
try {
  await initDatabase();
  logger.info({ driver: storeDriver() }, "Cổng DB sẵn sàng");
} catch (err) {
  logger.fatal({ err, driver: env.STORE_DRIVER }, "Không mở được DB - thoát");
  process.exit(1);
}

// Thiếu API key không chặn boot (nhập được ở dashboard) nhưng phải nói rõ, nếu
// không thì im lặng tới lúc có tin nhắn đầu tiên mới lộ ra. Cell chạy sau Hub
// (CELL_SECRET) thì tenant dùng on-behalf, không cần khoá này.
{
  const llm = getEffectiveLlmSettings();
  const thieu = [!llm.apiKey && "API key", !llm.model && "model"].filter(Boolean);
  if (thieu.length > 0 && !env.CELL_SECRET) {
    logger.warn(
      `Chưa cấu hình LLM (thiếu ${thieu.join(" và ")}) - bot sẽ không trả lời được. Nhập ở trang Providers trên dashboard.`,
    );
  }
}

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "Đang tắt zalo-hub...");
  stopScheduler();
  stopWpSurface();
  stopHubSinkWorker();
  stopDashboardServer();
  stopAllAccounts();
  void closeDatabase().finally(() => process.exit(0));
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("unhandledRejection", (err) => logger.error({ err }, "unhandledRejection"));
process.on("uncaughtException", (err) => {
  logger.fatal({ err }, "uncaughtException - thoát để process manager restart");
  process.exit(1);
});

/**
 * Heartbeat: xác nhận process còn sống trong log, cho những khoảng bot rảnh
 * hàng giờ không có tin nhắn nào. Nhịp 15 phút với scope riêng để lọc.
 */
const heartbeatLog = createLogger("heartbeat");
setInterval(() => heartbeatLog.debug("còn sống"), 15 * 60_000).unref();

// Dọn ảnh nhận được đã quá MEDIA_RETENTION_DAYS (chạy ngay + mỗi 24h)
startMediaCleanupSchedule();
// Dọn file tạm mồ côi của tool send_file (process bị kill giữa lượt gửi)
startTempFileCleanupSchedule();

startDashboardServer();
// Bề mặt /wp/* cho Hub (chỉ khi có CELL_SECRET) + worker outbox cell → Hub
await startWpSurface();
startHubSinkWorker();
// D-ZA-2: đối soát cấu hình tenant qua Hub (khởi động + mỗi 10 phút; no-op khi không có CELL_SECRET)
startConfigReconciler();
// PHASE-0.81: brain-core - kéo platform config (C-2) + đồng bộ notebook của Guru (C-4) mỗi 10 phút
startBrainCore();

startAllAccounts()
  // Scheduler cần account đã sẵn sàng để lấy api lúc dispatch - khởi động SAU,
  // không phải song song. SCHEDULER_ENABLED=false thì hàm này tự no-op.
  .then(() => startScheduler())
  .catch((err) => {
    logger.fatal({ err }, "Khởi động thất bại");
    process.exit(1);
  });
