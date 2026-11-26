import type { API } from "zca-js";
import {
  getAccount,
  listEnabledAccounts,
  runAccountsSeedMigration,
  setAccountStatus,
  type AccountConfig,
} from "../config/account-store.js";
import { runStartupBackfill } from "../conversation/startup-backfill.js";
import { clearJournal, loadJournal, MAX_REPLAY_AGE_MS } from "../middleware/batch-journal.js";
import { clearPendingBatches, enqueueMessage } from "../middleware/message-batcher.js";
import { createLogger } from "../shared/logger.js";
import { routeIncomingMessage } from "./incoming-message-router.js";
import { processBatch } from "./message-turn-processor.js";
import { loginWithStoredCredentials } from "./zalo-client.js";
import { startListener } from "./zalo-listener.js";
import { claimZaloUid } from "./zalo-uid-claim.js";
import { appendMessage } from "../conversation/history-store.js";
import { handleGroupEvent, type JoinEvent } from "../agent/group-secretary/group-join.js"; // [2026-10-20 10:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124
import { describeForHistory } from "./zalo-message-parser.js";

/**
 * Vòng đời của các account đang chạy. Đường đi của tin nhắn nằm ở
 * `incoming-message-router.ts` (lọc + ghi) và `message-turn-processor.ts`
 * (lượt agent + trả lời).
 *
 * PHASE-0.80: gắn account xong thì ghi `status=connected` + `zalo_uid` (Hub đọc
 * qua `qr-status`), và kiểm "một Zalo uid không sống ở hai account/tenant"
 * (10 §2, parity `sessionManager.getOwnId` của zca): uid đã thuộc account khác
 * ⇒ account cũ bị ĐÁ (logged_out) và Hub nhận `supersede_notify`.
 */

type RunningAccount = {
  config: AccountConfig;
  api: API;
  selfId: string;
  stopListener: () => void;
};

const running = new Map<string, RunningAccount>();
const log = createLogger("account-manager");

/** Trạng thái account đang chạy - cho dashboard */
export function getRunningAccounts(): { id: string; label: string; selfId: string }[] {
  return [...running.values()].map((a) => ({
    id: a.config.id,
    label: a.config.label,
    selfId: a.selfId,
  }));
}

export function isAccountRunning(accountId: string): boolean {
  return running.has(accountId);
}

/**
 * `api` của account đang chạy - scheduler cần để gọi zca-js đúng account khi
 * gửi tin chủ động. `undefined` khi account chưa login hoặc đã dừng.
 */
export function getRunningAccountApi(accountId: string): API | undefined {
  return running.get(accountId)?.api;
}

/**
 * Gắn 1 account đã có API instance vào hệ thống (login QR web xong gọi thẳng
 * vào đây để không phải login lần 2). Account đang chạy thì thay thế.
 */
export async function attachAccount(config: AccountConfig, api: API): Promise<void> {
  stopAccount(config.id);
  const selfId = String(api.getOwnId());

  // Một uid không sống ở hai account, kể cả khác tenant (xem zalo-uid-claim.ts):
  // đá account cũ, thông báo cho chủ cũ, đặt chỗ uid ở DB TRƯỚC khi bật listener.
  await claimZaloUid(config, selfId, stopAccount);

  const stopListener = startListener(
    config.id,
    api,
    (raw) => routeIncomingMessage(config.id, api, selfId, raw),
    // [2026-10-20 10:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 — chủ thêm trợ lý vào nhóm ⇒ tự bật theo dõi + chào nhận nhiệm vụ thư ký
    (ev) => void handleGroupEvent(config.id, api, selfId, ev as JoinEvent),
  );
  running.set(config.id, { config, api, selfId, stopListener });
  await setAccountStatus(config.id, "connected", selfId);
  log.info({ accountId: config.id, label: config.label }, "Account sẵn sàng");
}

/** Start bằng credentials đã lưu - dùng lúc boot và khi bật lại từ dashboard */
export async function startAccount(accountId: string): Promise<void> {
  const config = await getAccount(accountId);
  if (!config) throw new Error(`Account "${accountId}" không tồn tại`);
  if (!config.enabled) throw new Error(`Account "${accountId}" đang tắt`);
  if (config.draining) throw new Error(`Account "${accountId}" đang chuyển cell (draining)`);
  // [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z4 — nick Facebook không bao giờ đi đường đăng nhập Zalo (cookie zca)
  if (config.platform === "facebook_personal") throw new Error(`Account "${accountId}" là Facebook cá nhân - không khởi động bằng Zalo`);

  let api: API;
  try {
    api = await loginWithStoredCredentials(accountId);
  } catch (err) {
    // Cookie hỏng/hết hạn ⇒ Hub thấy `expired`, WP mời quét lại QR
    await setAccountStatus(accountId, "expired").catch(() => {});
    throw err;
  }
  await attachAccount(config, api);
}

export function stopAccount(accountId: string): void {
  const account = running.get(accountId);
  if (!account) return;
  account.stopListener();
  running.delete(accountId);
  log.info({ accountId }, "Đã dừng listener");
}

export async function startAllAccounts(): Promise<void> {
  await runStartupBackfill();
  await runAccountsSeedMigration();

  // PHASE-017 Z4: nick Facebook do fb-account-manager khởi động riêng; lỗi bên đó không chặn Zalo
  const accounts = (await listEnabledAccounts()).filter((a) => a.platform !== "facebook_personal");
  for (const config of accounts) {
    try {
      await startAccount(config.id);
    } catch (err) {
      log.error({ accountId: config.id, err }, "Không khởi động được account - bỏ qua");
    }
  }

  // Không account nào chạy vẫn KHÔNG chết: dashboard cần sống để user thêm
  // account + quét QR ngay trên web (khác bản cũ vốn throw ở đây)
  log.info(
    { total: running.size, configured: accounts.length },
    running.size > 0 ? "Account đã khởi động" : "Chưa account nào chạy - thêm/login qua dashboard",
  );

  await replayBatchJournal();
}

/**
 * S3 (15 §3.3): nạp lại tin đang đỗ trong hàng gộp lúc tiến trình cũ dừng.
 * Tin còn mới ⇒ vào lại hàng gộp (lượt chạy như thường); tin quá
 * `MAX_REPLAY_AGE_MS` ⇒ chỉ ghi history (trả lời một câu hỏi từ 15 phút trước
 * như vừa nhận là sai với người nhắn). Account chưa chạy ⇒ giữ journal, lần
 * khởi động sau xử lý.
 */
export async function replayBatchJournal(): Promise<{ replayed: number; historyOnly: number; kept: number }> {
  const rows = await loadJournal();
  const ketQua = { replayed: 0, historyOnly: 0, kept: 0 };
  if (rows.length === 0) return ketQua;
  const now = Date.now();
  for (const row of rows) {
    const acc = running.get(row.accountId);
    if (!acc) {
      ketQua.kept++;
      continue;
    }
    const tuoi = now - Date.parse(row.createdAt);
    if (tuoi > MAX_REPLAY_AGE_MS) {
      await appendMessage(row.accountId, row.threadId, {
        role: "user",
        content: describeForHistory(row.message),
        senderName: row.message.senderName,
        senderId: row.message.senderId,
      });
      await clearJournal([row.id]);
      ketQua.historyOnly++;
      continue;
    }
    const config = acc.config;
    // enqueue ghi journal MỚI cho tin này - xoá dòng cũ ngay để không nhân đôi
    await clearJournal([row.id]);
    enqueueMessage(`${row.accountId}:${row.threadId}`, row.message, (batch) => processBatch(config, acc.api, batch));
    ketQua.replayed++;
  }
  log.info(ketQua, "Đã nạp lại journal batch sau khởi động");
  return ketQua;
}

export function stopAllAccounts(): void {
  clearPendingBatches();
  for (const id of [...running.keys()]) {
    stopAccount(id);
  }
  log.info("Đã dừng toàn bộ listener");
}
