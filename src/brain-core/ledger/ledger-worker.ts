/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 02:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B8/B13/B15 — nhịp nền của sổ cái token
//
//   mỗi 30 s   : gửi bản chiếu sổ cho site (usage-ledger@1, client-ledger-sender.ts) - chỉ khi có CELL_SECRET
//   mỗi 10 phút: chốt ngày còn thiếu (sau 00:10 BOT_TIMEZONE, ledger-close.ts) - kể cả cell không có Hub (tenant 0)
//   02:00–05:00 : giữ sổ 400 ngày (ledger-retention.ts), một lần mỗi ngày, ngoài giờ cao điểm
// Mọi nhịp `unref()`, lỗi bị nuốt + log: sổ cái nền hỏng không được làm chết tiến trình bot.
import { botTimeZone } from "../../config/runtime-tuning-settings.js";
import { createLogger } from "../../shared/logger.js";
import { todayKey } from "../../shared/zone-time.js";
import { drainClientLedger } from "./client-ledger-sender.js";
import { runDailyCloses } from "./ledger-close.js";
import { pruneLedger } from "./ledger-retention.js";
import { pushGlobalPolicy } from "./policy-push.js"; // [2026-10-14 Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-H35 — tỷ giá cell là nguồn duy nhất
import { pushPlanFloor } from "./plan-floor.js"; // [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.108 S108-B2 — giá sàn gói số Zalo (cùng nhịp với mốc token)
import { standingTick } from "./brain-standing.js"; // [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.108 S108-B3 — số đo thành tích theo domain, mỗi ngày một lần
import { activityRollupTick } from "../activity/activity-rollup.js"; // [2026-10-15 04:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B5 — activity-day@1 mỗi 10 phút
import { repTick } from "../reputation/rep-ledger.js"; // [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL2 — sổ uy tín rep.point, chấm theo giờ
import { opsDayTick } from "../../ops/ops-day-sync.js"; // [2026-10-21 09:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B4
import { startProviderReconcileWorker, stopProviderReconcileWorker } from "./provider-reconcile.js"; // [2026-10-13 07:22 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B33

const log = createLogger("ledger-worker");

const CLIENT_POLL_MS = 30_000;
const CLOSE_POLL_MS = 10 * 60_000;
/** Mốc chung gửi Hub mỗi 30 phút (và ngay khi tạo mốc): Hub lên sau cell, hay một mốc đặt cho tương lai tới giờ, đều tự bắt kịp */
const POLICY_PUSH_MS = 30 * 60_000;
/** Số đo domain: kiểm mỗi giờ, gửi MỘT lần mỗi ngày (sau 01:00 giờ bot); thất bại thì giờ sau thử lại (brain-standing.ts standingTick) */
const STANDING_TICK_MS = 60 * 60_000;

let timers: NodeJS.Timeout[] = [];
let lastPruneDay = "";

function localHour(tz: string, now: Date): number {
  return Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: tz }).format(now)) % 24;
}

/** Một nhịp chốt + giữ sổ (export cho test) */
export async function ledgerHousekeepingTick(now: Date = new Date()): Promise<void> {
  const tz = botTimeZone();
  await runDailyCloses(tz, now);
  const h = localHour(tz, now);
  const day = todayKey(tz, now);
  if (h >= 2 && h < 5 && lastPruneDay !== day) {
    lastPruneDay = day;
    await pruneLedger(tz, now).catch((err) => log.warn({ err }, "Giữ sổ cái 400 ngày lỗi - thử lại đêm sau"));
  }
}

export function startTokenLedgerWorker(): void {
  if (timers.length) return;
  const housekeeping = () => void ledgerHousekeepingTick().catch((err) => log.warn({ err }, "Nhịp sổ cái lỗi - bỏ qua lượt này"));
  const client = () => void drainClientLedger().catch(() => undefined);
  const policy = () => void pushGlobalPolicy().catch(() => undefined);
  const planFloor = () => void pushPlanFloor().catch(() => undefined);
  // [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL2 (doc 35 C-BM3) — chấm sổ uy tín TRƯỚC (rep.point theo giờ, idempotent) rồi mới đo / gửi brain-standing@2 (đọc sổ đó)
  const standing = () => void repTick().then(() => standingTick()).catch(() => undefined);
  // [2026-10-21 09:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B4 — bản tin ngày ops-day@1 (bản chủ số, chỉ đếm) đi CÙNG nhịp activity-day, sau nó
  const activity = () => void activityRollupTick().then(() => opsDayTick()).catch(() => undefined); // PHASE-0.112 S112-B5 — Hub/site chưa có route ⇒ lùi dần, không ảnh hưởng gì khác
  timers = [setInterval(housekeeping, CLOSE_POLL_MS), setInterval(client, CLIENT_POLL_MS), setInterval(policy, POLICY_PUSH_MS), setInterval(planFloor, POLICY_PUSH_MS), setInterval(standing, STANDING_TICK_MS), setInterval(activity, CLOSE_POLL_MS)];
  for (const t of timers) t.unref();
  housekeeping();
  client();
  policy();
  planFloor();
  standing();
  activity();
  startProviderReconcileWorker(); // [2026-10-13 07:22 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B33 — đối soát nhà cung cấp mỗi giờ (tự tắt khi không phải OpenRouter)
  log.info({ closeEveryMs: CLOSE_POLL_MS, clientEveryMs: CLIENT_POLL_MS }, "Sổ cái token: worker chốt ngày + gửi site đã khởi động");
}

export function stopTokenLedgerWorker(): void {
  for (const t of timers) clearInterval(t);
  timers = [];
  stopProviderReconcileWorker(); // [2026-10-13 07:22 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B33
}
