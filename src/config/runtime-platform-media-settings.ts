import { decryptSecret, encryptSecret, maskSecret } from "./secret-cipher.js";
import { deleteSetting, readSetting, writeSetting } from "./settings-cache.js";
import { isTtsConfigured } from "../voice/tts-client.js";
import { isSttConfigured } from "../voice/stt-client.js";
import { isMusicConfigured } from "../music/music-generation-client.js";
import { isVideoConfigured } from "../video/video-generation-client.js";

/**
 * Cấu hình nhà cung cấp NỀN TẢNG cho TTS/STT/nhạc/video/Apify khi phục vụ
 * TENANT (tenant_id > 0) - PHASE-0.85 §Z1 (D-L12(a), R-PF-9: tenant không
 * mang khoá nhà cung cấp riêng, không đọc khoá theo agent `tts*`/`music*`/
 * `video*`/`apify_token`/`stt*` của agent-store.ts).
 *
 * Lưu trong `runtime_settings` (khoá tiền tố `platform_`), cùng cơ chế mã hoá
 * AES-256-GCM + cache đọc-ghi-xuyên như `runtime-image-settings.ts`. KHÔNG có
 * fallback env - khác ảnh/search (cell-wide, đã có từ trước khi phase này bắt
 * đầu), các tool này chưa có nhà cung cấp mặc định tới khi D85-3 chốt: trống
 * ⇒ `provider_not_configured` là hành vi ĐÚNG (fail closed), không phải lỗi.
 */

export type PlatformTtsSettings = { provider: string; baseUrl: string; model: string; voice: string; format: string; apiKey: string; appId: string };
export type PlatformSttSettings = { baseUrl: string; model: string; apiKey: string };
export type PlatformMusicSettings = { provider: string; model: string; voice: string; format: string; apiKey: string };
export type PlatformVideoSettings = { model: string; apiKey: string };
export type PlatformApifySettings = {
  token: string;
  actorFacebook: string;
  actorTiktok: string;
  actorYoutube: string;
  actorShopee: string;
};

function read(key: string): string {
  return readSetting(key) ?? "";
}

function readSecret(key: string): string {
  const stored = readSetting(key);
  if (!stored) return "";
  try {
    return decryptSecret(stored);
  } catch {
    // Key hỏng (đổi CREDENTIALS_ENCRYPTION_KEY) - rơi về "chưa cấu hình", không chết tool
    return "";
  }
}

async function apply(key: string, value: string | undefined, encrypt = false): Promise<void> {
  if (value === undefined) return;
  if (value === "") await deleteSetting(key);
  else await writeSetting(key, encrypt ? encryptSecret(value) : value);
}

// ===== TTS =====
const TTS_PROVIDER = "platform_tts_provider";
const TTS_BASE_URL = "platform_tts_base_url";
const TTS_MODEL = "platform_tts_model";
const TTS_VOICE = "platform_tts_voice";
const TTS_FORMAT = "platform_tts_format";
const TTS_API_KEY = "platform_tts_api_key";
const TTS_APP_ID = "platform_tts_app_id";

export function getPlatformTtsSettings(): PlatformTtsSettings {
  return {
    provider: read(TTS_PROVIDER),
    baseUrl: read(TTS_BASE_URL),
    model: read(TTS_MODEL),
    voice: read(TTS_VOICE),
    format: read(TTS_FORMAT),
    apiKey: readSecret(TTS_API_KEY),
    appId: read(TTS_APP_ID),
  };
}

/** Dùng lại đúng luật `isTtsConfigured` (tts-client.ts): khác nhau theo provider (elevenlabs/vbee/google-ai-studio/openai-compatible) */
export function isPlatformTtsConfigured(s = getPlatformTtsSettings()): boolean {
  return isTtsConfigured(s);
}

export async function updatePlatformTtsSettings(
  update: Partial<PlatformTtsSettings>,
): Promise<PlatformTtsSettings> {
  await apply(TTS_PROVIDER, update.provider);
  await apply(TTS_BASE_URL, update.baseUrl);
  await apply(TTS_MODEL, update.model);
  await apply(TTS_VOICE, update.voice);
  await apply(TTS_FORMAT, update.format);
  await apply(TTS_API_KEY, update.apiKey, true);
  await apply(TTS_APP_ID, update.appId);
  return getPlatformTtsSettings();
}

/** Xoá sạch (kể cả key) - PATCH quy ước "key trống = giữ key cũ" nên cần hành động riêng để gỡ key */
export async function clearPlatformTtsSettings(): Promise<PlatformTtsSettings> {
  for (const k of [TTS_PROVIDER, TTS_BASE_URL, TTS_MODEL, TTS_VOICE, TTS_FORMAT, TTS_API_KEY, TTS_APP_ID]) await deleteSetting(k);
  return getPlatformTtsSettings();
}

// ===== STT =====
const STT_BASE_URL = "platform_stt_base_url";
const STT_MODEL = "platform_stt_model";
const STT_API_KEY = "platform_stt_api_key";

export function getPlatformSttSettings(): PlatformSttSettings {
  return { baseUrl: read(STT_BASE_URL), model: read(STT_MODEL), apiKey: readSecret(STT_API_KEY) };
}

export function isPlatformSttConfigured(s = getPlatformSttSettings()): boolean {
  return isSttConfigured(s);
}

export async function updatePlatformSttSettings(update: Partial<PlatformSttSettings>): Promise<PlatformSttSettings> {
  await apply(STT_BASE_URL, update.baseUrl);
  await apply(STT_MODEL, update.model);
  await apply(STT_API_KEY, update.apiKey, true);
  return getPlatformSttSettings();
}

export async function clearPlatformSttSettings(): Promise<PlatformSttSettings> {
  for (const k of [STT_BASE_URL, STT_MODEL, STT_API_KEY]) await deleteSetting(k);
  return getPlatformSttSettings();
}

// ===== Nhạc =====
const MUSIC_PROVIDER = "platform_music_provider";
const MUSIC_MODEL = "platform_music_model";
const MUSIC_VOICE = "platform_music_voice";
const MUSIC_FORMAT = "platform_music_format";
const MUSIC_API_KEY = "platform_music_api_key";

export function getPlatformMusicSettings(): PlatformMusicSettings {
  return {
    provider: read(MUSIC_PROVIDER),
    model: read(MUSIC_MODEL),
    voice: read(MUSIC_VOICE),
    format: read(MUSIC_FORMAT),
    apiKey: readSecret(MUSIC_API_KEY),
  };
}

/** Dùng lại đúng luật `isMusicConfigured` (music-generation-client.ts): google-ai-studio có model mặc định "lyria-3.5", không bắt buộc model */
export function isPlatformMusicConfigured(s = getPlatformMusicSettings()): boolean {
  return isMusicConfigured(s);
}

export async function updatePlatformMusicSettings(
  update: Partial<PlatformMusicSettings>,
): Promise<PlatformMusicSettings> {
  await apply(MUSIC_PROVIDER, update.provider);
  await apply(MUSIC_MODEL, update.model);
  await apply(MUSIC_VOICE, update.voice);
  await apply(MUSIC_FORMAT, update.format);
  await apply(MUSIC_API_KEY, update.apiKey, true);
  return getPlatformMusicSettings();
}

export async function clearPlatformMusicSettings(): Promise<PlatformMusicSettings> {
  for (const k of [MUSIC_PROVIDER, MUSIC_MODEL, MUSIC_VOICE, MUSIC_FORMAT, MUSIC_API_KEY]) await deleteSetting(k);
  return getPlatformMusicSettings();
}

// ===== Video =====
const VIDEO_MODEL = "platform_video_model";
const VIDEO_API_KEY = "platform_video_api_key";

export function getPlatformVideoSettings(): PlatformVideoSettings {
  return { model: read(VIDEO_MODEL), apiKey: readSecret(VIDEO_API_KEY) };
}

export function isPlatformVideoConfigured(s = getPlatformVideoSettings()): boolean {
  return isVideoConfigured(s);
}

export async function updatePlatformVideoSettings(
  update: Partial<PlatformVideoSettings>,
): Promise<PlatformVideoSettings> {
  await apply(VIDEO_MODEL, update.model);
  await apply(VIDEO_API_KEY, update.apiKey, true);
  return getPlatformVideoSettings();
}

export async function clearPlatformVideoSettings(): Promise<PlatformVideoSettings> {
  for (const k of [VIDEO_MODEL, VIDEO_API_KEY]) await deleteSetting(k);
  return getPlatformVideoSettings();
}

// ===== Apify =====
const APIFY_TOKEN = "platform_apify_token";
const APIFY_ACTOR_FACEBOOK = "platform_apify_actor_facebook";
const APIFY_ACTOR_TIKTOK = "platform_apify_actor_tiktok";
const APIFY_ACTOR_YOUTUBE = "platform_apify_actor_youtube";
const APIFY_ACTOR_SHOPEE = "platform_apify_actor_shopee";

export function getPlatformApifySettings(): PlatformApifySettings {
  return {
    token: readSecret(APIFY_TOKEN),
    actorFacebook: read(APIFY_ACTOR_FACEBOOK),
    actorTiktok: read(APIFY_ACTOR_TIKTOK),
    actorYoutube: read(APIFY_ACTOR_YOUTUBE),
    actorShopee: read(APIFY_ACTOR_SHOPEE),
  };
}

/** Cùng luật `agentCoApify` (scrape-social-tool.ts): cần token VÀ ít nhất 1 actor */
export function isPlatformApifyConfigured(s = getPlatformApifySettings()): boolean {
  return Boolean(s.token) && Boolean(s.actorFacebook || s.actorTiktok || s.actorYoutube || s.actorShopee);
}

export async function updatePlatformApifySettings(
  update: Partial<PlatformApifySettings>,
): Promise<PlatformApifySettings> {
  await apply(APIFY_TOKEN, update.token, true);
  await apply(APIFY_ACTOR_FACEBOOK, update.actorFacebook);
  await apply(APIFY_ACTOR_TIKTOK, update.actorTiktok);
  await apply(APIFY_ACTOR_YOUTUBE, update.actorYoutube);
  await apply(APIFY_ACTOR_SHOPEE, update.actorShopee);
  return getPlatformApifySettings();
}

export async function clearPlatformApifySettings(): Promise<PlatformApifySettings> {
  for (const k of [APIFY_TOKEN, APIFY_ACTOR_FACEBOOK, APIFY_ACTOR_TIKTOK, APIFY_ACTOR_YOUTUBE, APIFY_ACTOR_SHOPEE]) await deleteSetting(k);
  return getPlatformApifySettings();
}

/** Dạng an toàn trả về dashboard (Z1.7) - không bao giờ lộ key đầy đủ */
export function getPlatformMediaSettingsForApi() {
  const tts = getPlatformTtsSettings();
  const stt = getPlatformSttSettings();
  const music = getPlatformMusicSettings();
  const video = getPlatformVideoSettings();
  const apify = getPlatformApifySettings();
  return {
    tts: { provider: tts.provider, baseUrl: tts.baseUrl, model: tts.model, voice: tts.voice, format: tts.format, apiKeyMasked: maskSecret(tts.apiKey), hasApiKey: Boolean(tts.apiKey), configured: isPlatformTtsConfigured(tts) },
    stt: { baseUrl: stt.baseUrl, model: stt.model, apiKeyMasked: maskSecret(stt.apiKey), hasApiKey: Boolean(stt.apiKey), configured: isPlatformSttConfigured(stt) },
    music: { provider: music.provider, model: music.model, voice: music.voice, format: music.format, apiKeyMasked: maskSecret(music.apiKey), hasApiKey: Boolean(music.apiKey), configured: isPlatformMusicConfigured(music) },
    video: { model: video.model, apiKeyMasked: maskSecret(video.apiKey), hasApiKey: Boolean(video.apiKey), configured: isPlatformVideoConfigured(video) },
    apify: { tokenMasked: maskSecret(apify.token), hasToken: Boolean(apify.token), actorFacebook: apify.actorFacebook, actorTiktok: apify.actorTiktok, actorYoutube: apify.actorYoutube, actorShopee: apify.actorShopee, configured: isPlatformApifyConfigured(apify) },
  };
}
