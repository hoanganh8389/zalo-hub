/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-14 12:13 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-X3 — phần W-R5 của GET /wp/llm/v1/capabilities (cộng thêm): vùng tts · music + sẵn sàng + đường dẫn op
import { musicReady, ttsReady } from "./speech-music.js";

export function r5Capabilities() {
  return {
    areas: { tts: true, music: true },
    /** ready.tts / ready.music = cell đã điền "Dịch vụ nền tảng" tương ứng (không gọi nhà cung cấp, không lộ khoá) */
    ready: { tts: ttsReady(), music: musicReady() },
    /** đường dẫn op: tts ⇒ POST /wp/llm/v1/audio/speech · music ⇒ POST /wp/llm/v1/music (đồng bộ, trả audio_b64) */
    ops: { tts: ["audio/speech"], music: ["music"] },
  };
}

/** Gộp phần W-R5 vào thân capabilities (khoá cũ giữ nguyên; `ops` được MỞ RỘNG thêm khoá `tts`, `music`) */
export function withR5Capabilities<T extends { areas: object; ready: object }>(base: T): T & { ops: Record<string, string[]> } {
  const r = r5Capabilities();
  const prev = (base as { ops?: Record<string, string[]> }).ops ?? {};
  return { ...base, areas: { ...base.areas, ...r.areas }, ready: { ...base.ready, ...r.ready }, ops: { ...prev, ...r.ops } };
}
