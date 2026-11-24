import { Hono } from "hono";
import { listAccounts } from "../../config/account-store.js";
import { botTimeZone } from "../../config/runtime-tuning-settings.js";
import { getDb, storeDriver } from "../../db/index.js";
import { getDailyUsage } from "../../conversation/usage-store.js";
import { startOfDayUtc, todayKey } from "../../shared/zone-time.js";
import { getRunningAccounts } from "../../zalo/account-manager.js";
import { bizcityOverviewClients, getAccountStats, getSystemInfo } from "../overview-stats.js";
import { treeCached } from "../tree-cache.js";
import { ledgerSummary } from "../../brain-core/ledger/ledger-read.js"; // [2026-10-13 02:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C1

const MOT_NGAY_MS = 24 * 60 * 60 * 1000;

/**
 * Cửa sổ ngày cho biểu đồ mức dùng. Chỉ nhận vài giá trị định sẵn thay vì số
 * tùy ý: `?days=100000` sẽ quét toàn bộ bảng `agent_turns` rồi gộp trong JS,
 * biến một tham số URL thành cách làm nghẽn cả tiến trình.
 */
const SO_NGAY_CHO_PHEP = [7, 14, 30] as const;
const SO_NGAY_MAC_DINH = 7;

function soNgayTu(raw: string | undefined): number {
  const n = Number(raw);
  return (SO_NGAY_CHO_PHEP as readonly number[]).includes(n) ? n : SO_NGAY_MAC_DINH;
}

/**
 * /api/overview - trang tổng quan: account (DB + trạng thái online) + usage 7
 * ngày. Mọi mốc "hôm nay" tính theo BOT_TIMEZONE (không phải ngày UTC hay giờ
 * trình duyệt) - trả kèm `todayKey` + `timezone` để frontend dùng nguyên thay
 * vì tự suy ra ngày từ `new Date()` của trình duyệt, dễ lệch với giờ VN của bot.
 */
export const overviewRoutes = new Hono().get("/", async (c) => {
  const runningById = new Map(getRunningAccounts().map((a) => [a.id, a]));

  const accounts = (await listAccounts()).map((a) => ({
    id: a.id,
    label: a.label,
    enabled: a.enabled,
    online: runningById.has(a.id),
  }));

  const soNgay = soNgayTu(c.req.query("days"));
  const startOfToday = startOfDayUtc(botTimeZone());
  // Đầu ngày VN, lùi N ngày - không phải "N*24 giờ trước" (mốc đó cắt ngang một
  // ngày VN, làm ngày xa nhất trong biểu đồ hụt vài tiếng dữ liệu).
  const since = startOfDayUtc(botTimeZone(), new Date(Date.now() - soNgay * MOT_NGAY_MS));

  const usageByAccount = await Promise.all(
    accounts.map(async (a) => ({
      accountId: a.id,
      daily: await getDailyUsage(a.id, since, botTimeZone()),
    })),
  );
  const statsByAccount = await Promise.all(
    accounts.map(async (a) => ({
      accountId: a.id,
      stats: await getAccountStats(a.id, startOfToday),
    })),
  );

  return c.json({
    accounts,
    usageByAccount,
    statsByAccount,
    // `store` = driver THẬT đang chạy + ping sống (không phải nhãn cố định) - R-ZH-MYSQL: cell sản xuất phải là mysql
    system: { ...getSystemInfo(), store: { driver: storeDriver(), ok: await getDb().ping().catch(() => false) } },
    todayKey: todayKey(botTimeZone()),
    timezone: botTimeZone(),
    // [2026-10-13 02:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C1 — hôm nay theo sổ cái (token thật + tính phí, giá vốn, doanh thu), không tính lại từ agent_turns
    ledgerToday: await ledgerSummary(startOfToday, new Date().toISOString()),
    // Trả lại số ngày ĐANG hiệu lực (đã kẹp về giá trị hợp lệ), không phải số
    // client gửi lên - gửi `days=999` mà UI vẫn ghi "999 ngày" là nói dối
    days: soNgay,
  });
  })

  // [2026-10-07 01:38 PM Johnny Chu - Chu Hoàng Anh] CELL-CLIENT-DOMAIN — "Theo client": per-client today numbers, same BOT_TIMEZONE day as the tiles; cached 30 s like the Sessions totals
  .get("/clients", async (c) => {
    const tz = botTimeZone();
    const startOfToday = startOfDayUtc(tz);
    const items = await treeCached("overview", `clients?${startOfToday}`, 30_000, () =>
      bizcityOverviewClients(
        startOfToday,
        new Date(Date.now() - MOT_NGAY_MS).toISOString(),
        new Date(Date.now() - 30 * MOT_NGAY_MS).toISOString(),
        new Set(getRunningAccounts().map((a) => a.id)),
      ),
    );
    return c.json({ items, todayKey: todayKey(tz), timezone: tz });
  });
