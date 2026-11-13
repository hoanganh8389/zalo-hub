/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 07:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B54/B55/B56 — phần W-R3 của GET /wp/llm/v1/capabilities (cộng thêm): vùng search · video · piapi + sẵn sàng + thao tác
import { PIAPI_OPS, piapiAreaReady } from "./piapi.js";
import { SEARCH_OPS, searchReady } from "./search.js";
import { VIDEO_OPS, openrouterVideoReady, videoReady } from "./video.js";
import { piapiReady } from "./piapi-client.js";

export function r3Capabilities() {
  return {
    areas: { search: true, video: true, piapi: true },
    ready: { search: searchReady(), video: videoReady(), piapi: piapiAreaReady() },
    /** thao tác của từng vùng để Hub định tuyến (tạo → 202 + task_id; hỏi trạng thái → GET .../status/:task_id) */
    ops: { search: [...SEARCH_OPS], video: [...VIDEO_OPS], piapi: [...PIAPI_OPS] },
    /** nhà cung cấp nào của cell sẵn sàng cho video (chỉ cờ, không khoá / URL) */
    video_providers: { piapi: piapiReady(), openrouter: openrouterVideoReady() },
  };
}

/** Gộp phần W-R3 vào thân capabilities (khoá cũ giữ nguyên; thêm khoá `ops` và `video_providers`) */
export function withR3Capabilities<T extends { areas: object; ready: object }>(base: T): T & { ops: ReturnType<typeof r3Capabilities>["ops"]; video_providers: ReturnType<typeof r3Capabilities>["video_providers"] } {
  const r = r3Capabilities();
  return { ...base, areas: { ...base.areas, ...r.areas }, ready: { ...base.ready, ...r.ready }, ops: r.ops, video_providers: r.video_providers };
}
