/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-18 09:53 PM Johnny Chu - Chu Hoàng Anh] TOOL-ROUTER v1 — khi nào bộ chọn tool của cell chạy.
// [2026-10-18 11:00 PM Johnny Chu - Chu Hoàng Anh] TOOL-ROUTER v1.2 — SỬA: `auto` KHÔNG còn tự tắt khi thấy model gọi tool một lần.

/**
 * Ca thật 22:56: model `openai/gpt-5.6-luna` gọi tool LÚC ĐƯỢC LÚC KHÔNG (số của khách khác thì gọi, số của chủ thì chỉ kể). Bản v1 tắt bộ chọn 24 giờ cho TẤT CẢ
 * ngay khi một lượt bất kỳ thấy model gọi tool ⇒ lệnh "tạo file excel…" của chủ không qua bộ chọn, và tắt IM LẶNG (không log).
 * Nay: bộ chọn luôn chạy khi có ứng viên (chi phí: xếp hạng < 1 ms; không ứng viên ⇒ không gọi model). Model chính vẫn được gọi sau đó với khối "[CELL ĐÃ CHẠY CÔNG CỤ THẬT]",
 * nên việc cell đã làm không bị làm lại.
 *
 * `TOOL_ROUTER` (env, đường lùi): `on` (mặc định, cả khi để trống hoặc `auto`) · `off`.
 * `noteModelToolCalls` chỉ còn GHI SỐ ĐẾM để quan sát (log), không quyết định gì.
 */
const callsByModel = new Map<string, { turns: number; calls: number }>();

export function noteModelToolCalls(model: string, calls: number): void {
  if (!model) return;
  const s = callsByModel.get(model) ?? { turns: 0, calls: 0 };
  s.turns++;
  s.calls += calls;
  callsByModel.set(model, s);
}

export function modelToolStats(model: string): { turns: number; calls: number } {
  return callsByModel.get(model) ?? { turns: 0, calls: 0 };
}

/** [2026-10-19 03:19 PM Johnny Chu - Chu Hoàng Anh] doc 122 W2 — `TOOLSET` (env, đường lùi): `on` (mặc định) = lớp ý định + bộ tool theo vòng cho chủ / nhân sự · `off` = bộ tool đầy đủ như trước W2 */
export function toolsetMode(): "on" | "off" {
  return (process.env.TOOLSET ?? "on").trim().toLowerCase() === "off" ? "off" : "on";
}

/** [2026-10-19 03:41 PM Johnny Chu - Chu Hoàng Anh] doc 122 W3 — `CLARIFY` (env, đường lùi): `on` (mặc định) = thẻ chọn làm rõ khi ý định mơ hồ · `off` = không hỏi thẻ */
export function clarifyMode(): "on" | "off" {
  return (process.env.CLARIFY ?? "on").trim().toLowerCase() === "off" ? "off" : "on";
}

/** [2026-10-20 02:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1 — `QUEST` (env, đường lùi): `on` (mặc định) = việc nhiều bước của chủ chạy nền theo kế hoạch đã kiểm · `off` = lượt chat như trước */
export function questMode(): "on" | "off" {
  return (process.env.QUEST ?? "on").trim().toLowerCase() === "off" ? "off" : "on";
}

export function routerMode(): "on" | "off" {
  return (process.env.TOOL_ROUTER ?? "on").trim().toLowerCase() === "off" ? "off" : "on";
}

export function routerEnabledFor(_model: string): boolean {
  return routerMode() === "on";
}

export function resetToolCapabilityForTest(): void {
  callsByModel.clear();
}
