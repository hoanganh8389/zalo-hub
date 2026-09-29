import { getTuning } from "../config/runtime-tuning-settings.js";

/**
 * Đếm nhịp gửi tin của TỪNG NGƯỜI trong TỪNG NHÓM để phát hiện "dồn dập" (bot
 * rác/spam trả lời liên tục). Thuần logic, sống trong bộ nhớ - KHÔNG cần bền
 * qua restart (cửa sổ chỉ vài giây/phút, restart tự xoá là hành vi chấp nhận
 * được, khác `proactive_send_counters` vốn đếm theo cả NGÀY nên phải bền).
 *
 * Chỉ dùng NHỊP GỬI (số tin/giây) để quyết CẢNH BÁO - không đọc hiểu nội
 * dung, nên không thể bị "lừa" bằng lời lẽ khéo léo. Muốn đủ tin cậy để cân
 * nhắc KICK thì cần thêm tín hiệu chặt hơn: nội dung các tin LẶP GẦN GIỐNG
 * nhau (bot rác điển hình lặp nguyên văn phần đầu mẫu câu, chỉ đổi đuôi theo
 * nội dung trích dẫn - xem ảnh minh hoạ "Bot Rác" trong cuộc trao đổi).
 */

export type FloodCheck = {
  /** Vượt ngưỡng nhịp gửi trong cửa sổ - đủ để CẢNH BÁO */
  isFlood: boolean;
  /** Các tin trong cửa sổ còn lặp nội dung gần giống nhau - đủ để cân nhắc KICK */
  isRepeatingContent: boolean;
  /** Số tin còn nằm trong cửa sổ hiện tại (sau khi ghi tin này) */
  count: number;
  /** Đang trong thời gian im lặng (đã cảnh báo/kick gần đây cho đúng cặp nhóm+người này) */
  onCooldown: boolean;
};

type Key = { accountId: string; threadId: string; senderId: string };

const keyOf = (k: Key): string => `${k.accountId}:${k.threadId}:${k.senderId}`;

/** Tỉ lệ tiền tố chung tối thiểu để coi 2 tin là "lặp gần giống" - chi tiết
 *  thuật toán, không đưa lên tuning (không phải tham số vận hành cần chỉnh tay) */
const REPEAT_PREFIX_RATIO = 0.6;
/** Tỉ lệ cặp tin liên tiếp phải "lặp" để coi cả đợt là isRepeatingContent */
const REPEAT_PAIR_MAJORITY = 0.5;

const windows = new Map<string, { ts: number; textChuan: string }[]>();
const cooldownUntil = new Map<string, number>();

function chuanHoa(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Tỉ lệ tiền tố chung dài nhất / độ dài chuỗi ngắn hơn - 2 chuỗi rỗng coi là giống nhau */
function tyLeTienToChung(a: string, b: string): number {
  const minLen = Math.min(a.length, b.length);
  if (minLen === 0) return a === b ? 1 : 0;
  let i = 0;
  while (i < minLen && a[i] === b[i]) i++;
  return i / minLen;
}

export function recordAndCheckFlood(key: Key, text: string, now: number): FloodCheck {
  const k = keyOf(key);
  const windowMs = getTuning("GROUP_FLOOD_WINDOW_SECONDS") * 1000;

  const truoc = windows.get(k) ?? [];
  const conTrongCuaSo = truoc.filter((e) => now - e.ts < windowMs);
  conTrongCuaSo.push({ ts: now, textChuan: chuanHoa(text) });
  windows.set(k, conTrongCuaSo);

  const count = conTrongCuaSo.length;
  const isFlood = count >= getTuning("GROUP_FLOOD_MSG_THRESHOLD");

  let repeatPairs = 0;
  for (let i = 1; i < conTrongCuaSo.length; i++) {
    if (tyLeTienToChung(conTrongCuaSo[i - 1]!.textChuan, conTrongCuaSo[i]!.textChuan) >= REPEAT_PREFIX_RATIO) {
      repeatPairs++;
    }
  }
  const isRepeatingContent =
    conTrongCuaSo.length >= 2 && repeatPairs / (conTrongCuaSo.length - 1) >= REPEAT_PAIR_MAJORITY;

  const han = cooldownUntil.get(k);
  const onCooldown = han !== undefined && now < han;

  return { isFlood, isRepeatingContent, count, onCooldown };
}

/** Đánh dấu đã xử lý (cảnh báo hoặc lên lịch kick) cho (thread, sender) này - bắt đầu cooldown */
export function markHandled(key: Key, now: number): void {
  cooldownUntil.set(keyOf(key), now + getTuning("GROUP_FLOOD_ALERT_COOLDOWN_MINUTES") * 60_000);
}

/** Chỉ dùng cho test - xoá sạch state trong bộ nhớ để mỗi ca test bắt đầu từ 0 */
export function _resetGroupFloodState(): void {
  windows.clear();
  cooldownUntil.clear();
}
