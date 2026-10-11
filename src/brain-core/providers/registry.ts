import type { AgentProfile } from "../../config/agent-store.js";
import { getImageSettings, isImageGenConfigured, type ImageGenSettings } from "../../config/runtime-image-settings.js";
import {
  getPlatformApifySettings,
  getPlatformMusicSettings,
  getPlatformSttSettings,
  getPlatformTtsSettings,
  getPlatformVideoSettings,
  isPlatformApifyConfigured,
  type PlatformApifySettings,
  type PlatformMusicSettings,
  type PlatformSttSettings,
  type PlatformTtsSettings,
  type PlatformVideoSettings,
} from "../../config/runtime-platform-media-settings.js";
import {
  getBraveApiKey,
  getExaApiKey,
  getLinkupApiKey,
  getSearchSettings,
  getTavilyApiKey,
  type SearchProvider,
} from "../../config/runtime-tool-settings.js";
import { getVisionSettings, isSidecarConfigured, type VisionSidecarSettings } from "../../config/runtime-vision-settings.js";
import { isTtsConfigured } from "../../voice/tts-client.js";
import { isSttConfigured } from "../../voice/stt-client.js";
import { isMusicConfigured } from "../../music/music-generation-client.js";
import { isVideoConfigured } from "../../video/video-generation-client.js";

/**
 * Registry nhà cung cấp (DL-1 phần media, PHASE-0.85 §Z1) - MỘT chỗ trả lời
 * "tool X cho scope này dùng nhà cung cấp nào, cấu hình gì". Tenant
 * (`tenantId > 0`) chỉ đọc cấu hình NỀN TẢNG (`runtime-platform-media-settings.ts`
 * + `runtime_settings` cell-wide), KHÔNG BAO GIỜ đọc cột khoá theo agent
 * (`tts*`, `music*`, `video*`, `apify_token`, `stt*` của agent-store.ts) -
 * D-L12(a), R-PF-9. Chủ cell (`tenantId = 0`) giữ nguyên hành vi cũ: đọc
 * khoá theo agent như trước phase này.
 *
 * Ảnh, search và sidecar đọc ảnh đã LUÔN là cấu hình cell-wide (không đổi ở
 * phase này) - registry chỉ bọc lại để mọi tool đi qua MỘT cổng như nhau.
 */

export type ProviderScope = {
  tenantId: number;
  agent: Pick<
    AgentProfile,
    | "ttsProvider"
    | "ttsBaseUrl"
    | "ttsModel"
    | "ttsVoice"
    | "ttsFormat"
    | "ttsApiKey"
    | "ttsVbeeAppId"
    | "musicProvider"
    | "musicModel"
    | "musicVoice"
    | "musicFormat"
    | "musicApiKey"
    | "videoModel"
    | "videoApiKey"
    | "sttBaseUrl"
    | "sttModel"
    | "sttApiKey"
    | "sttEnabled"
    | "apifyToken"
    | "apifyActorFacebook"
    | "apifyActorTiktok"
    | "apifyActorYoutube"
    | "apifyActorShopee"
  >;
};

export type ResolvedProvider<T> = { ok: true; providerId: string; settings: T } | { ok: false; reason: "provider_not_configured" };

export type SearchChain = {
  provider: SearchProvider;
  braveApiKey: string;
  tavilyApiKey: string;
  exaApiKey: string;
  linkupApiKey: string;
};

const isTenant = (scope: ProviderScope): boolean => scope.tenantId > 0;

/** Ảnh luôn cell-wide (đã vậy trước phase này) - registry chỉ bọc lại cổng chung */
export function resolveImage(_scope: ProviderScope): ResolvedProvider<ImageGenSettings> {
  const settings = getImageSettings();
  if (!isImageGenConfigured(settings)) return { ok: false, reason: "provider_not_configured" };
  return { ok: true, providerId: "image_gen", settings };
}

/**
 * `isTtsConfigured` (tts-client.ts) có luật RIÊNG từng nhà cung cấp (elevenlabs
 * cần voice_id không cần baseUrl/model, vbee cần voice+appId, google-ai-studio
 * chỉ cần model...) - dùng lại NGUYÊN HÀM đó cho cả 2 nhánh thay vì viết lại
 * một điều kiện đơn giản hoá sai (đã từng làm hỏng test vbee/elevenlabs).
 */
export function resolveTts(scope: ProviderScope): ResolvedProvider<PlatformTtsSettings | AgentTtsSettings> {
  if (isTenant(scope)) {
    const settings = getPlatformTtsSettings();
    if (!isTtsConfigured(settings)) return { ok: false, reason: "provider_not_configured" };
    return { ok: true, providerId: settings.provider, settings };
  }
  const a = scope.agent;
  const settings: AgentTtsSettings = {
    provider: a.ttsProvider,
    baseUrl: a.ttsBaseUrl,
    model: a.ttsModel,
    voice: a.ttsVoice,
    format: a.ttsFormat,
    apiKey: a.ttsApiKey ?? "",
    appId: a.ttsVbeeAppId,
  };
  if (!isTtsConfigured(settings)) return { ok: false, reason: "provider_not_configured" };
  return { ok: true, providerId: settings.provider, settings };
}

/**
 * Trần bật/tắt (`agent.sttEnabled`) là CHUYỆN KHÁC với "cấu hình xong chưa" -
 * `media-store.ts` cần phân biệt 2 lý do (báo câu khác nhau: "đang TẮT" vs
 * "chưa cấu hình"), nên registry CHỈ trả lời phần cấu hình, không gộp
 * `sttEnabled` vào đây. Gọi nơi cần tự kiểm `sttEnabled` trước (chỉ có nghĩa ở
 * nhánh chủ cell - tenant chưa có nút gạt riêng, chờ D85-3/Z2).
 */
export function resolveStt(scope: ProviderScope): ResolvedProvider<PlatformSttSettings> {
  if (isTenant(scope)) {
    const settings = getPlatformSttSettings();
    if (!isSttConfigured(settings)) return { ok: false, reason: "provider_not_configured" };
    return { ok: true, providerId: "openai-compatible", settings };
  }
  const settings: PlatformSttSettings = { baseUrl: scope.agent.sttBaseUrl, model: scope.agent.sttModel, apiKey: scope.agent.sttApiKey ?? "" };
  if (!isSttConfigured(settings)) return { ok: false, reason: "provider_not_configured" };
  return { ok: true, providerId: "openai-compatible", settings };
}

/**
 * Nhánh chủ cell giữ đúng quirk cũ của `create-music-tool.ts`: nhà cung cấp
 * "google-ai-studio" DÙNG CHUNG khoá với TTS (không có cột khoá riêng) - xem
 * `music-generation-client.ts`. Registry cần `agent.ttsApiKey` cho đúng nhánh
 * này (đã có sẵn trong `ProviderScope.agent` vì TTS cũng cần).
 */
export function resolveMusic(scope: ProviderScope): ResolvedProvider<PlatformMusicSettings> {
  if (isTenant(scope)) {
    const settings = getPlatformMusicSettings();
    if (!isMusicConfigured(settings)) return { ok: false, reason: "provider_not_configured" };
    return { ok: true, providerId: settings.provider, settings };
  }
  const a = scope.agent;
  const provider = a.musicProvider || "openrouter";
  const apiKey = provider === "google-ai-studio" ? (a.ttsApiKey ?? "") : (a.musicApiKey ?? "");
  const settings: PlatformMusicSettings = { provider, model: a.musicModel, voice: a.musicVoice, format: a.musicFormat, apiKey };
  if (!isMusicConfigured(settings)) return { ok: false, reason: "provider_not_configured" };
  return { ok: true, providerId: provider, settings };
}

export function resolveVideo(scope: ProviderScope): ResolvedProvider<PlatformVideoSettings> {
  if (isTenant(scope)) {
    const settings = getPlatformVideoSettings();
    if (!isVideoConfigured(settings)) return { ok: false, reason: "provider_not_configured" };
    return { ok: true, providerId: "openrouter", settings };
  }
  const settings: PlatformVideoSettings = { model: scope.agent.videoModel, apiKey: scope.agent.videoApiKey ?? "" };
  if (!isVideoConfigured(settings)) return { ok: false, reason: "provider_not_configured" };
  return { ok: true, providerId: "openrouter", settings };
}

/** Cần token VÀ ít nhất 1 actor (cùng luật `agentCoApify` cũ của scrape-social-tool.ts) */
function apifyReady(s: Pick<PlatformApifySettings, "token" | "actorFacebook" | "actorTiktok" | "actorYoutube" | "actorShopee">): boolean {
  return Boolean(s.token) && Boolean(s.actorFacebook || s.actorTiktok || s.actorYoutube || s.actorShopee);
}

export function resolveApify(scope: ProviderScope): ResolvedProvider<PlatformApifySettings> {
  if (isTenant(scope)) {
    const settings = getPlatformApifySettings();
    if (!isPlatformApifyConfigured(settings)) return { ok: false, reason: "provider_not_configured" };
    return { ok: true, providerId: "apify", settings };
  }
  const a = scope.agent;
  const settings: PlatformApifySettings = {
    token: a.apifyToken ?? "",
    actorFacebook: a.apifyActorFacebook,
    actorTiktok: a.apifyActorTiktok,
    actorYoutube: a.apifyActorYoutube,
    actorShopee: a.apifyActorShopee,
  };
  if (!apifyReady(settings)) return { ok: false, reason: "provider_not_configured" };
  return { ok: true, providerId: "apify", settings };
}

/** Search luôn cell-wide, chuỗi bậc cuối (DuckDuckGo) không tắt được ⇒ luôn `ok` */
export function resolveSearch(_scope: ProviderScope): ResolvedProvider<SearchChain> {
  const base = getSearchSettings();
  const settings: SearchChain = {
    provider: base.provider,
    braveApiKey: getBraveApiKey(),
    tavilyApiKey: getTavilyApiKey(),
    exaApiKey: getExaApiKey(),
    linkupApiKey: getLinkupApiKey(),
  };
  return { ok: true, providerId: "search_chain", settings };
}

/** Sidecar đọc ảnh luôn cell-wide (đã vậy trước phase này) */
export function resolveVisionSidecar(_scope: ProviderScope): ResolvedProvider<VisionSidecarSettings> {
  const vision = getVisionSettings();
  if (!isSidecarConfigured(vision)) return { ok: false, reason: "provider_not_configured" };
  return { ok: true, providerId: "vision_sidecar", settings: vision.sidecar };
}

export type AgentTtsSettings = { provider: string; baseUrl: string; model: string; voice: string; format: string; apiKey: string; appId: string };
