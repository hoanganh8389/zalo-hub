import { isValidTimezone } from "../shared/current-datetime.js";
import { currentTurnLogContext } from "../shared/turn-log-context.js";
import { env } from "./env.js";
import {
  deleteAccountSetting,
  deleteSetting,
  readAccountSetting,
  readSetting,
  writeAccountSetting,
  writeSetting,
} from "./settings-cache.js";
import { TUNING_DEFS, type TuningKey } from "./tuning-definitions.js";

/**
 * Giá trị hiệu lực của các tham số chỉnh được, theo thứ tự thắng:
 *
 *     account (1c-2, chỉ trong lượt của account đó) > DB (dashboard/cell) > .env
 *
 * ĐỌC LẠI MỖI LẦN GỌI từ cache bộ nhớ (`settings-cache.ts`), không cache riêng
 * ở đây - cache đó ghi-xuyên nên đổi trên dashboard/`PUT /wp/config` ăn ngay.
 * Đọc là ĐỒNG BỘ (hàng trăm chỗ gọi); ghi là async (đi qua cổng DB).
 *
 * Lớp account: `getTuning` tự biết lượt đang chạy của account nào qua
 * `currentTurnLogContext()` (AsyncLocalStorage) - không phải luồn accountId
 * qua chữ ký của mọi hàm chỉ để đọc một tham số. Ngoài lượt (khởi động,
 * dashboard, cron) không có lớp account.
 *
 * Ràng buộc GIỮA các tham số nằm ở `validateTuning`, không nằm ở giao diện: đặt
 * trần lượt thấp hơn trần vẽ ảnh là giết ngang lượt vẽ hợp lệ, mà nhìn hai ô
 * nhập rời nhau thì không ai nhận ra.
 */

const PREFIX = "tuning_";

function readRaw(key: TuningKey): string | undefined {
  return readSetting(PREFIX + key);
}

function readAccountRaw(key: TuningKey): string | undefined {
  const ctx = currentTurnLogContext();
  if (!ctx) return undefined;
  return readAccountSetting(ctx.accountId, PREFIX + key);
}

function epKieu<K extends TuningKey>(key: K, raw: string, fallback: (typeof env)[K]): (typeof env)[K] {
  const def = TUNING_DEFS[key]!;
  if (def.kind === "boolean") return (raw === "true") as (typeof env)[K];
  if (def.kind === "enum") {
    return (def.options.includes(raw) ? raw : fallback) as (typeof env)[K];
  }
  // Kiểm lại lúc ĐỌC chứ không chỉ lúc ghi. Một zone hỏng lọt vào DB (sửa tay,
  // hoặc bản cũ ghi trước khi có kiểm) mà cứ thế trả ra thì luxon rơi về UTC
  // âm thầm - lịch hẹn lệch 7 tiếng mà không ai thấy lỗi ở đâu.
  if (def.kind === "timezone") {
    return (isValidTimezone(raw) ? raw : fallback) as (typeof env)[K];
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num < def.min || num > def.max) return fallback;
  return num as (typeof env)[K];
}

/** Giá trị đang hiệu lực. Giá trị hỏng trong DB bị bỏ qua thay vì làm chết bot. */
export function getTuning<K extends TuningKey>(key: K): (typeof env)[K] {
  const fallback = env[key];
  const raw = readRaw(key);
  const cell = raw === undefined ? fallback : epKieu(key, raw, fallback);
  const acc = readAccountRaw(key);
  return acc === undefined ? cell : epKieu(key, acc, cell);
}

/**
 * Giá trị hiệu lực cho MỘT account cụ thể, ngoài ngữ cảnh lượt - dùng ở nơi
 * biết account nhưng không chạy trong `runInTurnLogContext` (batcher, guard
 * giờ trực, bề mặt /wp/brain).
 */
/**
 * [2026-10-09 08:10 PM Johnny Chu - Chu Hoàng Anh] Giá trị cấp CELL (trang Cấu hình), BỎ QUA dòng đè theo account. Dùng cho tham số chỉ được
 * cấu hình ở MỘT nơi: ca 0562 608 899, Bot Studio ở site đẩy max_tool_steps=3 xuống account ⇒ trang Cấu hình ghi 18 mà lượt chạy 3 bước.
 */
export function getCellTuning<K extends TuningKey>(key: K): (typeof env)[K] {
  const fallback = env[key];
  const raw = readRaw(key);
  return raw === undefined ? fallback : epKieu(key, raw, fallback);
}

export function getTuningForAccount<K extends TuningKey>(accountId: string, key: K): (typeof env)[K] {
  const fallback = env[key];
  const raw = readRaw(key);
  const cell = raw === undefined ? fallback : epKieu(key, raw, fallback);
  const acc = readAccountSetting(accountId, PREFIX + key);
  return acc === undefined ? cell : epKieu(key, acc, cell);
}

/**
 * Múi giờ đang hiệu lực. Có hàm riêng vì đây là tham số bị đọc ở nhiều chỗ
 * nhất (18 điểm gọi): để mỗi nơi tự `getTuning("BOT_TIMEZONE")` thì sớm muộn
 * có chỗ quên và tiếp tục đọc `env` - lúc đó dashboard đổi múi giờ mà một nửa
 * hệ thống vẫn chạy theo giờ cũ, kiểu lệch âm thầm rất khó truy.
 */
export function botTimeZone(): string {
  return getTuning("BOT_TIMEZONE");
}

export type TuningValue = number | boolean | string;

/**
 * Toàn bộ giá trị hiệu lực + cái nào đang lấy từ env (để giao diện nói rõ).
 *
 * `macDinh` = giá trị KHI KHÔNG CÓ dòng đè nào, tức `.env` nếu người deploy có
 * đặt, còn không thì `.default()` của schema. Trình duyệt cần nó để biết lúc
 * nào nên gửi `null` (xóa dòng đè) thay vì ghi một giá trị trùng y hệt mặc
 * định. Thiếu nó thì bật/tắt một công tắc rồi bật lại vẫn để lại dòng đè, và
 * giao diện báo "đã chỉnh" mãi dù giá trị không khác gì mặc định.
 */
export function listTuning(): {
  key: string;
  value: TuningValue;
  macDinh: TuningValue;
  fromEnv: boolean;
}[] {
  return Object.keys(TUNING_DEFS).map((key) => ({
    key,
    value: getTuning(key as TuningKey) as TuningValue,
    macDinh: env[key as TuningKey] as TuningValue,
    fromEnv: readRaw(key as TuningKey) === undefined,
  }));
}

/**
 * Ràng buộc GIỮA các tham số - thứ nhìn hai ô nhập rời nhau thì không ai nhận ra.
 *
 * Mỗi luật khai rõ nó liên quan tới những ô nào, và CHỈ áp khi người dùng đang
 * đổi một trong số đó. Nếu không: một cấu hình sẵn có đã lệch (đặt tay trong
 * `.env`, hoặc mình thêm luật mới sau này) sẽ chặn MỌI lần lưu, khóa cứng cả
 * trang Cấu hình và người dùng không còn đường nào sửa lại. Đã dính lúc test:
 * môi trường test hạ trần token xuống 2048 nên không lưu nổi ô nào khác.
 */
const LUAT_CHEO: { keys: TuningKey[]; check: (so: (k: TuningKey) => number) => string | null }[] = [
  {
    // [2026-10-24 09:12 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-2 — a job must count as stalled before it can be closed as stalled
    keys: ["QUEST_LIVE_MIN", "QUEST_STALE_CLOSE_MIN"],
    check: (so) =>
      so("QUEST_LIVE_MIN") > so("QUEST_STALE_CLOSE_MIN")
        ? `"Việc không động bao lâu thì coi là treo" (${so("QUEST_LIVE_MIN")} phút) phải ≤ "Đóng việc treo sau" (${so("QUEST_STALE_CLOSE_MIN")} phút) — nếu không, việc không động giữa hai mốc vẫn được coi là đang làm và không bao giờ bị đóng.`
        : null,
  },
  {
    // [2026-10-24 02:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B8 (TC-9/TC-12) — the preserved newest messages of a Turn Context live inside its window
    keys: ["TURN_CONTEXT_PRESERVE_LATEST", "TURN_CONTEXT_MAX_RECENT"],
    check: (so) =>
      so("TURN_CONTEXT_PRESERVE_LATEST") > so("TURN_CONTEXT_MAX_RECENT")
        ? "Số tin luôn giữ của Turn Context phải nhỏ hơn hoặc bằng số tin trong Turn Context."
        : null,
  },
  {
    keys: ["LLM_TURN_TIMEOUT_MS", "IMAGE_GEN_TIMEOUT_MS"],
    check: (so) =>
      so("LLM_TURN_TIMEOUT_MS") <= so("IMAGE_GEN_TIMEOUT_MS")
        ? "Trần thời gian mỗi lượt phải lớn hơn trần thời gian mỗi ảnh - nếu không, lượt bị cắt trước khi ảnh kịp xong."
        : null,
  },
  {
    keys: ["IMAGE_GEN_STALL_MS", "IMAGE_GEN_TIMEOUT_MS"],
    check: (so) =>
      so("IMAGE_GEN_STALL_MS") >= so("IMAGE_GEN_TIMEOUT_MS")
        ? "Thời gian im lặng phải nhỏ hơn trần thời gian mỗi ảnh, nếu không nó không bao giờ có tác dụng."
        : null,
  },
  {
    keys: ["SEND_DELAY_MIN_MS", "SEND_DELAY_MAX_MS"],
    check: (so) =>
      so("SEND_DELAY_MIN_MS") > so("SEND_DELAY_MAX_MS")
        ? "Giãn nhịp gửi tối thiểu không được lớn hơn tối đa."
        : null,
  },
  {
    // [2026-10-28 02:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 D146-05
    keys: ["BROADCAST_GAP_MIN_MS", "BROADCAST_GAP_MAX_MS"],
    check: (so) =>
      so("BROADCAST_GAP_MIN_MS") > so("BROADCAST_GAP_MAX_MS")
        ? "Giãn cách gửi thông báo hàng loạt: tối thiểu không được lớn hơn tối đa."
        : null,
  },
  {
    // Bot chỉ dùng tới 70% trần context (chừa chỗ cho phần model viết ra và cho
    // kết quả tool cộng dồn - xem `nganSachAnToan`). Trần mà không lớn hơn hẳn
    // phần model được phép viết ra thì phần chừa đó đã bị output ăn sạch trước
    // khi có chữ nào của ngữ cảnh.
    keys: ["LLM_CONTEXT_WINDOW", "LLM_MAX_OUTPUT_TOKENS"],
    check: (so) =>
      so("LLM_CONTEXT_WINDOW") * 0.3 <= so("LLM_MAX_OUTPUT_TOKENS")
        ? "Trần token mỗi lần gọi quá thấp so với trần token bot viết ra: bot chừa 30% trần cho phần viết ra và cho kết quả công cụ, nên trần này phải lớn hơn khoảng 3,4 lần trần token viết ra."
        : null,
  },
  {
    // Bot viết cả nội dung file vào lệnh gọi công cụ nên trần ký tự tài liệu
    // phải nằm gọn trong trần token. Ước lượng thô 4 ký tự/token, chừa biên cho
    // phần suy nghĩ và câu trả lời.
    keys: ["DOCUMENT_MAX_CHARS", "LLM_MAX_OUTPUT_TOKENS"],
    check: (so) =>
      so("DOCUMENT_MAX_CHARS") / 4 > so("LLM_MAX_OUTPUT_TOKENS") * 0.7
        ? "Trần ký tự tài liệu quá lớn so với trần token bot viết ra - bot sẽ bị cắt giữa lúc tạo file và mất cả lượt."
        : null,
  },
];

/**
 * @param sau giá trị người dùng vừa đổi; ô không có ở đây lấy giá trị hiện tại,
 * nhờ vậy sửa một ô trong cặp vẫn kiểm được với ô còn lại.
 */
export function validateTuning(sau: Record<string, TuningValue>): string[] {
  const so = (k: TuningKey): number => Number(sau[k] ?? getTuning(k));
  const dangDoi = new Set(Object.keys(sau));
  const loi: string[] = [];
  for (const luat of LUAT_CHEO) {
    if (!luat.keys.some((k) => dangDoi.has(k))) continue;
    const cau = luat.check(so);
    if (cau) loi.push(cau);
  }
  return loi;
}

/** Đặt giá trị mới; `null` nghĩa là xóa đè, quay về giá trị trong `.env` */
export async function setTuning(key: TuningKey, value: TuningValue | null): Promise<void> {
  if (value === null) {
    await deleteSetting(PREFIX + key);
    return;
  }
  await writeSetting(PREFIX + key, String(value));
}

/**
 * Lớp account (1c-2): tuning theo tenant/account từ `config_bundle.tuning`.
 * `null` = gỡ đè, quay về giá trị của cell. Không kiểm ràng buộc chéo ở đây -
 * caller (`PUT /wp/config`) kiểm và trả `warnings[]`.
 */
export async function setAccountTuning(
  accountId: string,
  tenantId: number,
  key: TuningKey,
  value: TuningValue | null,
): Promise<void> {
  if (value === null) {
    await deleteAccountSetting(accountId, PREFIX + key);
    return;
  }
  await writeAccountSetting(accountId, tenantId, PREFIX + key, String(value));
}
