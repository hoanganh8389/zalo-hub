// Xoay khoá mã hoá (PHASE-0.80 · 1c-1): mã hoá lại credentials.enc của mọi
// account + cột bí mật trong `agents`/`runtime_settings` từ khoá CŨ sang khoá MỚI.
//
// Các bước:
//   1. Tạo khoá mới:  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
//   2. Trong .env: CREDENTIALS_ENCRYPTION_KEY_PREVIOUS=<khoá đang dùng>, CREDENTIALS_ENCRYPTION_KEY=<khoá mới>
//   3. Dừng cell (hoặc chấp nhận cell tự xoay dần khi đọc - `decryptForTenant` đã thử khoá cũ).
//   4. pnpm rotate-keys              # dry-run: chỉ đếm
//      pnpm rotate-keys -- --apply   # ghi thật
//   5. Khởi động cell với .env mới; khi báo cáo "xoay = 0" ở lần chạy sau thì bỏ
//      CREDENTIALS_ENCRYPTION_KEY_PREVIOUS khỏi .env.
//
// Chạy lại an toàn (idempotent). Không in khoá/bí mật ra màn hình.
// MySQL: chạy với STORE_DRIVER=mysql + MYSQL_* trong .env (script tự initDatabase).

import { closeDatabase, initDatabase } from "../src/db/index.js";
import { formatRotateReport, rotateKeys } from "../src/config/key-rotation.js";

const apply = process.argv.includes("--apply");
if (process.argv.some((a) => a.startsWith("-") && a !== "--apply" && a !== "--dry-run")) {
  console.error("Dùng: pnpm rotate-keys [--apply]   (mặc định dry-run)");
  process.exit(2);
}

try {
  await initDatabase();
  const report = await rotateKeys({ apply, log: (l) => console.log(`  ${l}`) });
  console.log("");
  console.log(formatRotateReport(report));
  if (!apply && report.agents.rotated + report.settings.rotated + report.credentials.rotated > 0) {
    console.log("\nChạy lại với --apply để ghi.");
  }
  if (apply && report.agents.rotated + report.settings.rotated + report.credentials.rotated === 0) {
    console.log("\nKhông còn gì mã hoá bằng khoá cũ - có thể bỏ CREDENTIALS_ENCRYPTION_KEY_PREVIOUS khỏi .env.");
  }
} catch (err) {
  console.error("Xoay khoá thất bại:", err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await closeDatabase();
}
