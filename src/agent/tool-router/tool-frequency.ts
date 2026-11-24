/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-19 03:19 PM Johnny Chu - Chu Hoàng Anh] doc 122 §4.3 (W2) — vòng B "thường xuyên dùng": bộ đếm gọi tool THẬT theo số (account).

/**
 * Lịch sử gọi tool của agent không nằm ở bảng nào (`tool_usage` là sổ gọi nhà cung cấp, không phải tool của agent) ⇒ đếm riêng:
 * sau mỗi lượt cộng số lần mỗi tool được gọi (cả tool model gọi lẫn tool cell chạy qua bộ chọn). Lưu trong `account_settings` (khoá `tool_freq`),
 * chia đôi khi tổng > 400 để tool dùng gần đây nặng hơn. Đọc từ bộ nhớ đệm settings (không truy vấn DB trong lượt). Lỗi ghi ⇒ bỏ qua.
 */
import { readAccountSetting, writeAccountSetting } from "../../config/settings-cache.js";

const KEY = "tool_freq";
const DECAY_AT = 400;

export function parseFreq(raw: string | undefined): Record<string, number> {
  if (!raw) return {};
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(o)) if (/^[a-z][a-z0-9_]{1,63}$/.test(k) && typeof v === "number" && v > 0) out[k] = Math.floor(v);
    return out;
  } catch {
    return {};
  }
}

export function bumpFreq(cur: Record<string, number>, tools: readonly string[]): Record<string, number> {
  const next = { ...cur };
  for (const t of tools) next[t] = (next[t] ?? 0) + 1;
  let total = Object.values(next).reduce((a, b) => a + b, 0);
  if (total > DECAY_AT) {
    for (const k of Object.keys(next)) {
      next[k] = Math.floor(next[k]! / 2);
      if (next[k] === 0) delete next[k];
    }
    total = Object.values(next).reduce((a, b) => a + b, 0);
  }
  return next;
}

/** nhiều → ít, tối thiểu 2 lần mới tính là "thường xuyên" */
export function topFreq(freq: Record<string, number>, n = 12): string[] {
  return Object.entries(freq)
    .filter(([, c]) => c >= 2)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, n)
    .map(([k]) => k);
}

export function frequentTools(accountId: string): string[] {
  return topFreq(parseFreq(readAccountSetting(accountId, KEY)));
}

export async function recordToolCalls(accountId: string, tenantId: number, tools: readonly string[]): Promise<void> {
  if (tools.length === 0) return;
  try {
    const next = bumpFreq(parseFreq(readAccountSetting(accountId, KEY)), tools);
    await writeAccountSetting(accountId, tenantId, KEY, JSON.stringify(next));
  } catch {
    /* bộ đếm là phụ: không làm hỏng lượt */
  }
}
