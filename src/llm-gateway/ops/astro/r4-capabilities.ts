/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 09:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B60 — phần W-R4 của GET /wp/llm/v1/capabilities (cộng thêm): vùng astrology + sẵn sàng + danh sách op
import { astrologyReady } from "./config.js";
import { ASTRO_OPS, ASTRO_TOOLS } from "./gateway.js";

export function r4Capabilities() {
  return {
    areas: { astrology: true },
    /** ready.astrology = ít nhất một nhà cung cấp (FAA2 / FAA) vừa BẬT vừa có khoá - không gọi nhà cung cấp, không lộ khoá */
    ready: { astrology: astrologyReady() },
    /** đường dẫn op sau POST|GET /wp/llm/v1/astrology/<op> (cùng đường dẫn Hub sau /bizcity/v1/astrology/) */
    ops: { astrology: ASTRO_OPS.map((o) => o.path) },
    /** tên tool trong sổ (unit `call`) */
    astrology_tools: [...ASTRO_TOOLS],
  };
}

/** Gộp phần W-R4 vào thân capabilities (khoá cũ giữ nguyên; `ops` được MỞ RỘNG thêm khoá `astrology`; thêm `astrology_tools`) */
export function withR4Capabilities<T extends { areas: object; ready: object }>(base: T): T & { ops: Record<string, string[]>; astrology_tools: string[] } {
  const r = r4Capabilities();
  const prev = (base as { ops?: Record<string, string[]> }).ops ?? {};
  return { ...base, areas: { ...base.areas, ...r.areas }, ready: { ...base.ready, ...r.ready }, ops: { ...prev, ...r.ops }, astrology_tools: r.astrology_tools };
}
