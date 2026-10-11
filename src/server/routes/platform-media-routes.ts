import { Hono } from "hono";
import { z } from "zod";
import {
  clearPlatformApifySettings,
  clearPlatformMusicSettings,
  clearPlatformSttSettings,
  clearPlatformTtsSettings,
  clearPlatformVideoSettings,
  getPlatformMediaSettingsForApi,
  updatePlatformApifySettings,
  updatePlatformMusicSettings,
  updatePlatformSttSettings,
  updatePlatformTtsSettings,
  updatePlatformVideoSettings,
} from "../../config/runtime-platform-media-settings.js";
import { createLogger } from "../../shared/logger.js";

const log = createLogger("platform-media-routes");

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

  .patch("/apify", async (c) => {
    const parsed = apifySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Dữ liệu không hợp lệ", issues: parsed.error.issues }, 400);
    await updatePlatformApifySettings(parsed.data);
    log.info({ changedFields: Object.keys(parsed.data) }, "Đổi cấu hình Apify nền tảng (tenant)");
    return c.json({ ok: true, ...getPlatformMediaSettingsForApi() });
  })
  .delete("/apify", async (c) => {
    await clearPlatformApifySettings();
    log.info("Xoá cấu hình Apify nền tảng (tenant)");
    return c.json({ ok: true, ...getPlatformMediaSettingsForApi() });
  });
