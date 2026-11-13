import { Hono } from "hono";
import { z } from "zod";
import {
  clearPlatformApifySettings,
  clearPlatformAstroKeys, // [2026-10-13 09:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C13
  getPlatformAstroViewForApi,
  updatePlatformAstroKeys,
  clearPlatformMusicSettings,
  clearPlatformPiapiKey,
  getPlatformPiapiKey,
  getPlatformPiapiViewForApi,
  updatePlatformPiapiKey,
  clearPlatformSttSettings,
  clearPlatformTtsSettings,
  clearPlatformVideoSettings,
  getPlatformApifySettings,
  getPlatformMediaSettingsForApi,
  getPlatformMusicSettings,
  getPlatformSttSettings,
  getPlatformTtsSettings,
  getPlatformVideoSettings,
  isPlatformApifyConfigured,
  isPlatformMusicConfigured,
  isPlatformSttConfigured,
  isPlatformTtsConfigured,
  isPlatformVideoConfigured,
  updatePlatformApifySettings,
  updatePlatformMusicSettings,
  updatePlatformSttSettings,
  updatePlatformTtsSettings,
  updatePlatformVideoSettings,
} from "../../config/runtime-platform-media-settings.js";
import { createLogger } from "../../shared/logger.js";

const log = createLogger("platform-media-routes");

/**
 * WAV im lặng 1 giây (16 kHz, mono, PCM 16-bit) sinh tại chỗ - mẫu AN TOÀN cho
 * nút Test STT nền tảng (D85-10 Z8-5): không chứa giọng ai, không cần file
 * kèm theo. Đi ĐÚNG endpoint thật `/v1/audio/transcriptions` nên kiểm được
 * base URL + key + tên model; phí = 1 giây audio (gần như 0). Transcript rỗng
 * là KẾT QUẢ HỢP LỆ (stt-client không ném khi rỗng).
 */
export function silentWav(seconds = 1, sampleRate = 16_000): Buffer {
  const dataBytes = seconds * sampleRate * 2;
  const b = Buffer.alloc(44 + dataBytes);
  b.write("RIFF", 0, "ascii");
  b.writeUInt32LE(36 + dataBytes, 4);
  b.write("WAVE", 8, "ascii");
  b.write("fmt ", 12, "ascii");
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); // PCM
  b.writeUInt16LE(1, 22); // mono
  b.writeUInt32LE(sampleRate, 24);
  b.writeUInt32LE(sampleRate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36, "ascii");
  b.writeUInt32LE(dataBytes, 40);
  return b;
}

const APIFY_API = "https://api.apify.com/v2";

/** Apify nhận id actor dạng `username~actor-name` trong path (docs v2) */
function apifyActorPath(actorId: string): string {
  return encodeURIComponent(actorId.trim().replace("/", "~"));
}

/** Không bao giờ để token lọt ra câu lỗi trả dashboard */
function anToken(text: string, token: string): string {
  return token ? text.split(token).join("***") : text;
}

const optionalStr = z.string().optional();

const ttsSchema = z.object({
  provider: optionalStr,
  baseUrl: z.union([z.string().startsWith("http"), z.literal("")]).optional(),
  model: optionalStr,
  voice: optionalStr,
  format: optionalStr,
  apiKey: optionalStr,
  appId: optionalStr,
});
const sttSchema = z.object({
  baseUrl: z.union([z.string().startsWith("http"), z.literal("")]).optional(),
  model: optionalStr,
  apiKey: optionalStr,
});
const musicSchema = z.object({
  provider: optionalStr,
  model: optionalStr,
  voice: optionalStr,
  format: optionalStr,
  apiKey: optionalStr,
});
const videoSchema = z.object({ model: optionalStr, apiKey: optionalStr });
const piapiSchema = z.object({ apiKey: optionalStr }); // S107-C11
const astroSchema = z.object({ faa2ApiKey: optionalStr, faaApiKey: optionalStr }); // [2026-10-13 09:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C13
const apifySchema = z.object({
  token: optionalStr,
  actorFacebook: optionalStr,
  actorTiktok: optionalStr,
  actorYoutube: optionalStr,
  actorShopee: optionalStr,
});

/**
 * `/api/platform-media` - cấu hình nhà cung cấp NỀN TẢNG cho TTS/STT/nhạc/
 * video/Apify khi phục vụ TENANT (PHASE-0.85 §Z1.7). Chỉ chủ cell thấy trang
 * này (dashboard không phân quyền theo tenant - toàn bộ dashboard là của chủ
 * cell). Key KHÔNG BAO GIỜ trả về plaintext, cùng luật `image-routes.ts`.
 */
export const platformMediaRoutes = new Hono()

  .get("/", (c) => c.json(getPlatformMediaSettingsForApi()))

  .patch("/tts", async (c) => {
    const parsed = ttsSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Dữ liệu không hợp lệ", issues: parsed.error.issues }, 400);
    await updatePlatformTtsSettings(parsed.data);
    log.info({ changedFields: Object.keys(parsed.data) }, "Đổi cấu hình TTS nền tảng (tenant)");
    return c.json({ ok: true, ...getPlatformMediaSettingsForApi() });
  })
  .delete("/tts", async (c) => {
    await clearPlatformTtsSettings();
    log.info("Xoá cấu hình TTS nền tảng (tenant)");
    return c.json({ ok: true, ...getPlatformMediaSettingsForApi() });
  })
  // D85-10 Z8-4 - đọc THẬT 1 câu tiếng Việt ngắn bằng TTS nền tảng ĐÃ LƯU (bộ
  // agent tenant dùng qua registry.resolveTts). Thân giống `/api/agents/test-tts`.
  // Tính phí nhỏ theo ký tự (~30 ký tự).
  .post("/tts/test", async (c) => {
    const s = getPlatformTtsSettings();
    if (!isPlatformTtsConfigured(s)) {
      return c.json({ ok: false, error: "Chưa cấu hình đủ giọng nói nền tảng - lưu trước rồi test." }, 400);
    }
    try {
      const { generateSpeech } = await import("../../voice/tts-client.js");
      const { meterDashboardTest } = await import("./dashboard-test-usage.js"); // [2026-10-13 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B36 (G8) — nút thử tiêu tiền thật ⇒ ghi sổ tenant 0, purpose dashboard_test
      const voice = await meterDashboardTest("tts", { provider: s.provider || "openai-compatible", model: s.model, unit: "char", units: 30 }, () => generateSpeech("Xin chào, đây là giọng nói thử.", {
        provider: s.provider || "openai-compatible",
        baseUrl: s.baseUrl,
        model: s.model,
        voice: s.voice,
        format: s.format || "mp3",
        apiKey: s.apiKey,
        appId: s.appId,
      }));
      return c.json({ ok: true, kb: Math.round(voice.data.length / 1024), ext: voice.ext });
    } catch (err) {
      return c.json({ ok: false, error: anToken(err instanceof Error ? err.message : String(err), s.apiKey) }, 424);
    }
  })

  .patch("/stt", async (c) => {
    const parsed = sttSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Dữ liệu không hợp lệ", issues: parsed.error.issues }, 400);
    await updatePlatformSttSettings(parsed.data);
    log.info({ changedFields: Object.keys(parsed.data) }, "Đổi cấu hình STT nền tảng (tenant)");
    return c.json({ ok: true, ...getPlatformMediaSettingsForApi() });
  })
  .delete("/stt", async (c) => {
    await clearPlatformSttSettings();
    log.info("Xoá cấu hình STT nền tảng (tenant)");
    return c.json({ ok: true, ...getPlatformMediaSettingsForApi() });
  })
  // D85-10 Z8-5 - phiên âm 1 giây im lặng (`silentWav`) bằng STT nền tảng ĐÃ
  // LƯU. Không cần micro, không gửi giọng thật; phí = 1 giây audio.
  .post("/stt/test", async (c) => {
    const s = getPlatformSttSettings();
    if (!isPlatformSttConfigured(s)) {
      return c.json({ ok: false, error: "Chưa cấu hình đủ phiên âm nền tảng (Base URL + Model + API key) - lưu trước rồi test." }, 400);
    }
    try {
      const { transcribeAudio } = await import("../../voice/stt-client.js");
      const { meterDashboardTest } = await import("./dashboard-test-usage.js"); // [2026-10-13 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B36 (G8) — nút thử tiêu tiền thật ⇒ ghi sổ tenant 0, purpose dashboard_test
      const text = await meterDashboardTest("stt", { provider: "stt", model: s.model, unit: "second", units: 1 }, () => transcribeAudio(silentWav(), "test-stt-silence.wav", s));
      return c.json({ ok: true, text });
    } catch (err) {
      return c.json({ ok: false, error: anToken(err instanceof Error ? err.message : String(err), s.apiKey) }, 424);
    }
  })

  .patch("/music", async (c) => {
    const parsed = musicSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Dữ liệu không hợp lệ", issues: parsed.error.issues }, 400);
    await updatePlatformMusicSettings(parsed.data);
    log.info({ changedFields: Object.keys(parsed.data) }, "Đổi cấu hình nhạc nền tảng (tenant)");
    return c.json({ ok: true, ...getPlatformMediaSettingsForApi() });
  })
  .delete("/music", async (c) => {
    await clearPlatformMusicSettings();
    log.info("Xoá cấu hình nhạc nền tảng (tenant)");
    return c.json({ ok: true, ...getPlatformMediaSettingsForApi() });
  })
  // D85-10 Z8-2 - tạo THẬT 1 đoạn nhạc bằng cấu hình NỀN TẢNG ĐÃ LƯU (đúng bộ
  // mà agent tenant dùng qua registry.resolveMusic). Cùng thân với
  // `/api/agents/test-music` nhưng không nhận key từ form: lưu trước rồi test,
  // như "Vẽ thử 1 ảnh". TỐN TIỀN (~$0,08 openrouter) + 40-60 giây.
  .post("/music/test", async (c) => {
    const s = getPlatformMusicSettings();
    if (!isPlatformMusicConfigured(s)) {
      return c.json({ ok: false, error: "Chưa cấu hình đủ nhạc nền tảng (cần API key, và Model nếu nhà cung cấp là openrouter) - lưu trước rồi test." }, 400);
    }
    try {
      const { generateMusic } = await import("../../music/music-generation-client.js");
      const { meterDashboardTest } = await import("./dashboard-test-usage.js"); // [2026-10-13 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B36 (G8) — nút thử tiêu tiền thật ⇒ ghi sổ tenant 0, purpose dashboard_test
      const music = await meterDashboardTest("music", { provider: s.provider || "openrouter", model: s.model, unit: "track", units: 1 }, () => generateMusic("một đoạn nhạc lo-fi thư giãn ngắn", {
        provider: s.provider || "openrouter",
        model: s.model,
        voice: s.voice,
        format: s.format || "wav",
        apiKey: s.apiKey,
      }));
      return c.json({ ok: true, kb: Math.round(music.data.length / 1024), ext: music.ext });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 502);
    }
  })

  .patch("/video", async (c) => {
    const parsed = videoSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Dữ liệu không hợp lệ", issues: parsed.error.issues }, 400);
    await updatePlatformVideoSettings(parsed.data);
    log.info({ changedFields: Object.keys(parsed.data) }, "Đổi cấu hình video nền tảng (tenant)");
    return c.json({ ok: true, ...getPlatformMediaSettingsForApi() });
  })
  .delete("/video", async (c) => {
    await clearPlatformVideoSettings();
    log.info("Xoá cấu hình video nền tảng (tenant)");
    return c.json({ ok: true, ...getPlatformMediaSettingsForApi() });
  })
  // D85-10 Z8-3 - cùng nếp /music/test, thân giống `/api/agents/test-video`.
  // Bất đồng bộ (submit + poll) - có thể mất vài phút và tính phí thật.
  .post("/video/test", async (c) => {
    const s = getPlatformVideoSettings();
    if (!isPlatformVideoConfigured(s)) {
      return c.json({ ok: false, error: "Chưa cấu hình đủ video nền tảng (cần Model + API key) - lưu trước rồi test." }, 400);
    }
    try {
      const { generateVideo } = await import("../../video/video-generation-client.js");
      const { meterDashboardTest } = await import("./dashboard-test-usage.js"); // [2026-10-13 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B36 (G8) — nút thử tiêu tiền thật ⇒ ghi sổ tenant 0, purpose dashboard_test
      const video = await meterDashboardTest("video", { provider: "openrouter", model: s.model, unit: "run", units: 1 }, () => generateVideo(
        { prompt: "một đoạn video ngắn quay cảnh biển lúc hoàng hôn", duration: 4 },
        { model: s.model, apiKey: s.apiKey },
      ));
      return c.json({ ok: true, kb: Math.round(video.data.length / 1024), ext: video.ext });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 502);
    }
  })

  // [2026-10-13 07:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C11 — khoá PiAPI của cổng cell (R3 video/piapi): lưu mã hoá, GET không trả khoá, Xoá, Test miễn phí
  .get("/piapi", (c) => c.json({ piapi: getPlatformPiapiViewForApi() }))
  .patch("/piapi", async (c) => {
    const parsed = piapiSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Dữ liệu không hợp lệ", issues: parsed.error.issues }, 400);
    await updatePlatformPiapiKey(parsed.data.apiKey); // trống = giữ khoá cũ (apply() nhận "" là xoá nên chỉ gọi khi có chữ)
    log.info({ changedFields: Object.keys(parsed.data) }, "Đổi khoá PiAPI của cổng cell");
    return c.json({ ok: true, ...getPlatformMediaSettingsForApi(), piapi: getPlatformPiapiViewForApi() });
  })
  .delete("/piapi", async (c) => {
    await clearPlatformPiapiKey();
    log.info("Xoá khoá PiAPI của cổng cell");
    return c.json({ ok: true, ...getPlatformMediaSettingsForApi(), piapi: getPlatformPiapiViewForApi() });
  })
  // Kiểm MIỄN PHÍ: GET /task/<id không tồn tại> kèm khoá. 401/403 = khoá bị từ chối; mã khác (404/400...) = khoá được nhận. Không tạo tác vụ nào.
  .post("/piapi/test", async (c) => {
    const key = getPlatformPiapiKey();
    if (!key) return c.json({ ok: false, error: "Chưa có khoá PiAPI - lưu trước rồi test." }, 400);
    try {
      const { PIAPI_BASE } = await import("../../llm-gateway/ops/piapi-client.js");
      const r = await fetch(PIAPI_BASE + "/task/00000000-0000-0000-0000-000000000000", { headers: { "x-api-key": key }, signal: AbortSignal.timeout(15_000) });
      if (r.status === 401 || r.status === 403) return c.json({ ok: false, error: "Khoá PiAPI bị từ chối (HTTP " + r.status + ")" }, 502);
      return c.json({ ok: true, status: r.status });
    } catch (err) {
      return c.json({ ok: false, error: anToken(err instanceof Error ? err.message : String(err), key) }, 502);
    }
  })
  // [2026-10-13 09:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C13 — khoá FreeAstrology (FAA2 + FAA): GET che, PATCH đặt (trống = giữ), DELETE xoá, Test = chỉ kiểm sẵn sàng
  .get("/astrology", (c) => c.json({ astrology: getPlatformAstroViewForApi() }))
  .patch("/astrology", async (c) => {
    const parsed = astroSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Dữ liệu không hợp lệ", issues: parsed.error.issues }, 400);
    await updatePlatformAstroKeys(parsed.data);
    log.info({ changedFields: Object.keys(parsed.data) }, "Đổi khoá FreeAstrology");
    return c.json({ ok: true, ...getPlatformMediaSettingsForApi(), astrology: getPlatformAstroViewForApi() });
  })
  .delete("/astrology", async (c) => {
    await clearPlatformAstroKeys();
    log.info("Xoá khoá FreeAstrology");
    return c.json({ ok: true, ...getPlatformMediaSettingsForApi(), astrology: getPlatformAstroViewForApi() });
  })
  // Cell chưa có vùng astrology và chưa xác minh được lời gọi miễn phí của nhà cung cấp ⇒ nút Test CHỈ kiểm khoá đã lưu (không gọi mạng, không tốn quota)
  .post("/astrology/test", (c) => {
    const v = getPlatformAstroViewForApi();
    if (!v.configured) return c.json({ ok: false, error: "Chưa có khoá FreeAstrology - lưu trước rồi kiểm." }, 400);
    return c.json({ ok: true, readinessOnly: true, faa2: v.hasFaa2ApiKey, faa: v.hasFaaApiKey });
  })
  // Bảng chỉ đọc "Cổng cell: trạng thái các công cụ" - cùng hàm với GET /wp/llm/v1/capabilities, không bí mật
  .get("/gateway-status", async (c) => {
    const { gatewayStatus } = await import("../../llm-gateway/ops/gateway-status.js");
    return c.json({ areas: gatewayStatus() });
  })

  .patch("/apify", async (c) => {
    const parsed = apifySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Dữ liệu không hợp lệ", issues: parsed.error.issues }, 400);
    await updatePlatformApifySettings(parsed.data);
    log.info({ changedFields: Object.keys(parsed.data) }, "Đổi cấu hình Apify nền tảng (tenant)");
    return c.json({ ok: true, ...getPlatformMediaSettingsForApi() });
  })
  // D85-10 Z8-6 - kiểm MIỄN PHÍ: `GET /v2/users/me` (token hợp lệ) + `GET
  // /v2/acts/<actor>` cho từng actor đã điền (actor có tồn tại/truy cập được).
  // KHÔNG chạy actor nào (chạy actor = tốn credit Apify).
  .post("/apify/test", async (c) => {
    const s = getPlatformApifySettings();
    if (!isPlatformApifyConfigured(s)) {
      return c.json({ ok: false, error: "Chưa cấu hình đủ Apify nền tảng (token + ít nhất 1 actor) - lưu trước rồi test." }, 400);
    }
    const q = `token=${encodeURIComponent(s.token)}`;
    try {
      const me = await fetch(`${APIFY_API}/users/me?${q}`, { signal: AbortSignal.timeout(15_000) });
      if (!me.ok) {
        const body = anToken(await me.text().catch(() => ""), s.token);
        return c.json({ ok: false, error: `Token Apify bị từ chối (HTTP ${me.status}) ${body.slice(0, 200)}`.trim() }, 502);
      }
      const meBody = (await me.json().catch(() => null)) as { data?: { username?: string } } | null;
      const dsActor = (
        [
          ["Facebook", s.actorFacebook],
          ["TikTok", s.actorTiktok],
          ["YouTube", s.actorYoutube],
          ["Shopee", s.actorShopee],
        ] as const
      ).filter(([, id]) => Boolean(id));
      const actors = await Promise.all(
        dsActor.map(async ([platform, actorId]) => {
          const r = await fetch(`${APIFY_API}/acts/${apifyActorPath(actorId)}?${q}`, { signal: AbortSignal.timeout(15_000) }).catch(
            () => null,
          );
          return { platform, actorId, ok: Boolean(r?.ok), status: r?.status ?? 0 };
        }),
      );
      return c.json({ ok: actors.every((a) => a.ok), username: meBody?.data?.username ?? "", actors });
    } catch (err) {
      return c.json({ ok: false, error: anToken(err instanceof Error ? err.message : String(err), s.token) }, 502);
    }
  })
  .delete("/apify", async (c) => {
    await clearPlatformApifySettings();
    log.info("Xoá cấu hình Apify nền tảng (tenant)");
    return c.json({ ok: true, ...getPlatformMediaSettingsForApi() });
  });
