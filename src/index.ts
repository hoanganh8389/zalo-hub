import { startConfigReconciler } from "./wp-surface/config-reconciler.js";
import { startBrainCore } from "./brain-core/index.js";
import { bootHarnessRunner } from "./harness/harness-client.js";
import { BIZ_CENTRAL_BRAIN } from "./brain-core/authorship.js";
import { startAlertEvaluator, stopAlertEvaluator } from "./brain-core/alerts/evaluator.js";
import { closeGapOnBoot, recordPresenceHeartbeat } from "./brain-core/presence/presence-store.js";
import { env } from "./config/env.js";
import { getEffectiveLlmSettings } from "./config/runtime-llm-settings.js";
import { closeDatabase, initDatabase, storeDriver } from "./db/index.js";
import { startMediaCleanupSchedule } from "./conversation/media-store.js";
import { startUsageRetentionSchedule } from "./brain-core/usage/usage-retention.js";
import { startHubSinkWorker, stopHubSinkWorker } from "./hub-sink/hub-sink.js";
import { startTokenLedgerWorker, stopTokenLedgerWorker } from "./brain-core/ledger/ledger-worker.js"; // [2026-10-13 02:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107
import { startScheduler, stopScheduler } from "./scheduler/scheduler-loop.js";
import { startScheduledJobMirror, stopScheduledJobMirror } from "./scheduler/scheduled-job-mirror.js";
import { stopLateWrites } from "./agent/tools/mcp-late-write.js";
import { startDashboardServer, stopDashboardServer } from "./server/dashboard-server.js";
import { bootCatalogSelfCheck } from "./contracts/catalog-selfcheck-boot.js";
import { createLogger } from "./shared/logger.js";
import { startTempFileCleanupSchedule } from "./shared/temp-file-store.js";
import { startWpSurface, stopWpSurface } from "./wp-surface/server.js";
import { startComposioReport, stopComposioReport } from "./composio/composio-report.js"; // [2026-10-16 10:57 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-R2
import { startGroupBriefSweep } from "./agent/group-secretary/group-brief-job.js";
import { setEntryMetaBackfillSource, startEntryMetaSweep } from "./brain-api/entry-meta-sweep.js"; // [2026-10-24 09:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-Mb // [2026-10-19 10:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W3
import { setEntryMetaDailyMaxSource } from "./brain-api/entry-meta-queue.js"; // [2026-10-25 Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-Mb — read-at-save limits from the dashboard tuning
import { getTuning as getEntryMetaTuning } from "./config/runtime-tuning-settings.js";
import { startComposioPoller, stopComposioPoller } from "./composio/composio-poller.js"; // [2026-10-15 07:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B7
import { startFbHook, stopFbHook } from "./channel-hook/server.js"; // [2026-10-14 07:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-O1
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
    brain: `${BIZ_CENTRAL_BRAIN.name} - ${BIZ_CENTRAL_BRAIN.author} - QTG ${BIZ_CENTRAL_BRAIN.registration.certificate_no}`,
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
  stopScheduledJobMirror();
  stopLateWrites();
  stopAlertEvaluator();
  stopWpSurface();
  stopFbHook(); // PHASE-0.109 S109-O1
  stopComposioPoller(); // [2026-10-15 07:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B7
  stopComposioReport(); // [2026-10-16 10:57 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-R2
  stopHubSinkWorker();
  stopTokenLedgerWorker(); // [2026-10-13 02:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B8
  stopDashboardServer();
  stopAllAccounts();
  // [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z4 — đóng bridge Facebook (tiến trình con) trước khi đóng DB
  void import("./facebook/fb-account-manager.js").then((m) => m.stopAllFbAccounts()).catch(() => undefined);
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

// PHASE-0.85 §Z5: đóng khoảng account_presence còn mở từ lần chạy trước
// (process cũ bị kill/crash) TRƯỚC KHI bất kỳ listener nào ghi trạng thái mới -
// nếu không, khoảng cũ sẽ bị coi là "up"/"down" liên tục xuyên suốt thời gian
// cell tắt hẳn thay vì "unknown". Rồi ghi mốc heartbeat mỗi 60 s để lần khởi
// động SAU biết "cell tắt từ lúc nào".
await closeGapOnBoot();
setInterval(() => {
  void recordPresenceHeartbeat();
}, 60_000).unref();

// Dọn ảnh nhận được đã quá MEDIA_RETENTION_DAYS (chạy ngay + mỗi 24h)
startMediaCleanupSchedule();
// PHASE-0.85 §Z7: dọn tool_usage/account_presence/tenant_alerts đã đóng + tenant_usage_counters cũ hơn 400 ngày
startUsageRetentionSchedule();
// Dọn file tạm mồ côi của tool send_file (process bị kill giữa lượt gửi)
startTempFileCleanupSchedule();

startDashboardServer();
// Bề mặt /wp/* cho Hub (chỉ khi có CELL_SECRET) + worker outbox cell → Hub
await startWpSurface();
// [2026-10-14 07:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-O1/B8 — cổng webhook kênh chăm sóc (Meta gọi thẳng cell qua ProxyPass bizcity.vn/fb-hook/) + nạp lại journal kênh sau restart
await startFbHook();
// [2026-10-15 07:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B7 — plan B: the cell polls the Composio-only Messenger pages that were switched to "tự soạn nháp" / "tự gửi"; no-op without a key or when COMPOSIO_POLL=off
startComposioPoller();
// [2026-10-16 10:57 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-R2 — báo cáo Fanpage hằng ngày gửi Zalo chủ (20h mặc định, chủ đổi / hủy được); no-op khi COMPOSIO_REPORT=off hoặc chưa có khoá
startComposioReport();
// [2026-10-19 10:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W3 — quét nhóm đang theo dõi im ≥ 2 giờ ⇒ ghi sổ ghi chép nhóm
startGroupBriefSweep();
// [2026-10-24 09:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-Mb — quét 10 phút: tệp chờ đọc / "Đọc lại" (+ tệp cũ khi ENTRY_META_BACKFILL > 0) vào hàng đợi đọc lúc lưu
setEntryMetaDailyMaxSource(() => getEntryMetaTuning("ENTRY_META_DAILY_MAX"));
setEntryMetaBackfillSource(() => getEntryMetaTuning("ENTRY_META_BACKFILL"));
startEntryMetaSweep();
// [2026-10-25 10:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B21 — 20:00 VN note to the owner when book offers are still unanswered today (doc 35 §5)
void import("./scheduler/doc-digest.js").then((m) => m.startDocDigest()).catch(() => undefined);
// Owner decision 2026-10-05: the cell checks its own tool catalog against the contract at boot (a failure is logged, never fatal)
bootCatalogSelfCheck(logger);
startHubSinkWorker();
// [2026-10-13 02:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B8/B13/B15 — sổ cái token: chốt ngày, gửi bản chiếu cho site, giữ 400 ngày
startTokenLedgerWorker();
// D-ZA-2: đối soát cấu hình tenant qua Hub (khởi động + mỗi 10 phút; no-op khi không có CELL_SECRET)
startConfigReconciler();
// PHASE-0.81: brain-core - kéo platform config (C-2) + đồng bộ notebook của Guru (C-4) mỗi 10 phút
startBrainCore();
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B2 — runner harness (OpenClaw loopback) khi HARNESS_BASE_URL có; không có ⇒ harness off, không chặn boot
bootHarnessRunner();
// [2026-10-14 10:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B4 — bộ chạy nền video từ ảnh Zalo (MoneyPrinter loopback); PHOTO_VIDEO_ENABLED=auto bật khi có MONEYPRINTER_API_KEY, không có ⇒ không làm gì
void import("./photo-video/photo-video-deliver.js").then((m) => m.startPhotoVideoRunner()).catch((err) => logger.warn({ err: String(err?.message ?? err).slice(0, 120) }, "không khởi động được bộ chạy video từ ảnh"));
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B5 — việc harness dở dang của tiến trình trước ⇒ capped/restart (hàng chờ chỉ ở RAM, 0 thử lại)
void import("./harness/harness-breaker.js").then((m) => m.reapStaleHarnessJobs()).then((n) => { if (n > 0) logger.warn({ n }, "đóng việc harness dở dang sau khởi động lại"); }).catch(() => {});
// [2026-10-20 02:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1 — việc nền dở dang của tiến trình trước: lease hết hạn ⇒ bước đang chạy thành `unknown` (đối soát từ checkpoint), rồi chạy tiếp việc theo kế hoạch
void Promise.all([import("./jobs/job-store.js"), import("./jobs/quest-runner.js"), import("./jobs/quest-live.js")])
  .then(async ([store, quest, live]) => {
    const n = await store.recoverLeases();
    const m = await quest.resumeQuestJobs(live.liveQuestDeps());
    if (n > 0 || m > 0) logger.warn({ leases: n, quests: m }, "chạy tiếp việc nền dở dang sau khởi động lại");
    // [2026-10-21 09:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B6 (G127-1) — không chỉ lúc boot: mỗi 5 phút gỡ lease đã hết hạn và chạy tiếp việc dở (idempotent: lease + attempt)
    setInterval(() => {
      void store
        .recoverLeases()
        .then(() => quest.resumeQuestJobs(live.liveQuestDeps()))
        .then((k) => { if (k > 0) logger.warn({ quests: k }, "chạy tiếp việc nền dở dang (nhịp 5 phút)"); })
        .catch(() => undefined);
    }, 5 * 60_000).unref();
  })
  .catch((err) => logger.warn({ err: String(err?.message ?? err).slice(0, 120) }, "không chạy tiếp được việc nền dở dang"));
// PHASE-0.85 §Z6 (S85-A10): đánh giá cảnh báo vận hành mỗi 5 phút - no-op êm khi chưa có tenant nào
startAlertEvaluator();

// [2026-11-26 10:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 W4b-2 — đường tin vào Facebook của Cell (trước đây fb-account-manager tự import động; giờ đăng ký ở đây, sớm hơn mọi lượt nối nick)
void import("./facebook/fb-cell-wiring.js").then((m) => m.wireCellFbInbound()).catch((err) => logger.warn({ err }, "Facebook cá nhân: không đăng ký được đường tin vào"));
startAllAccounts()
  // Scheduler cần account đã sẵn sàng để lấy api lúc dispatch - khởi động SAU,
  // không phải song song. SCHEDULER_ENABLED=false thì hàm này tự no-op.
  .then(async () => {
    await startScheduler();
    // [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z4 — nick Facebook SAU Zalo, nền; FB_PERSONAL_ENABLED=false thì no-op, lỗi không chặn Zalo
    void import("./facebook/fb-account-manager.js").then((m) => m.startAllFbAccounts()).catch((err) => logger.warn({ err }, "Facebook cá nhân: không khởi động được"));
    // [2026-10-28 06:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B8 — thông báo nhóm đang gửi dở lúc tắt: chạy tiếp (bước đã gửi không gửi lại); cần số đã chạy ⇒ SAU startAllAccounts
    void import("./broadcast/broadcast-runner.js").then((m) => m.resumeBroadcastRuns()).catch(() => undefined);
    // D-SCH-CELL-1: job lịch hẹn của chủ/nhân sự hiện lên Lịch/CRM website qua MCP booking.sync_job (no-op khi chưa nối Hub)
    startScheduledJobMirror();
  })
  .catch((err) => {
    logger.fatal({ err }, "Khởi động thất bại");
    process.exit(1);
  });
