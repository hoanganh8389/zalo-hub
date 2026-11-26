/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-11-26 Johnny Chu - Chu Hoàng Anh] Khoá API + Base URL + model mặc định của HAI chế độ (OpenRouter | OpenAI) giữ SONG SONG: đổi chế độ không phải nhập lại khoá.
//
// Cấu hình LLM đang chạy vẫn là các khoá `llm_*` của runtime_settings (trang Providers, `getEffectiveLlmSettings` không đổi). Mỗi chế độ thêm một hồ sơ
// `llm_profile_<mode>` = JSON { provider, baseUrl, model, apiKeyEnc } (khoá đã mã hoá AES-GCM như `llm_api_key`):
//   · chế độ ĐANG CHẠY: nguồn thật là `llm_*` (sửa ở trang Providers hay ở thẻ khoá của trang mục đích đều ghi vào đó)
//   · chế độ KHÔNG chạy: nguồn là hồ sơ; thẻ khoá của trang mục đích ghi thẳng vào hồ sơ
//   · ĐỔI chế độ (switchMode): chụp `llm_*` hiện tại vào hồ sơ chế độ cũ, rồi nạp hồ sơ chế độ mới vào `llm_*`. Chế độ mới CHƯA có khoá ⇒ từ chối (409), không bao giờ
//     để khoá của hãng này chạy sang địa chỉ của hãng kia (lộ khoá cho bên thứ ba).
import { decryptSecret, encryptSecret } from "../config/secret-cipher.js";
import { deleteSetting, readSetting, writeSetting } from "../config/settings-cache.js";
import { getEffectiveLlmSettings, maskApiKey, updateLlmSettings } from "../config/runtime-llm-settings.js";
import { isOpenAiDirect } from "../brain-core/llm/openai-direct.js";
import type { ProviderMode } from "./cell-llm-config.js";

export const MODE_DEFAULTS: Readonly<Record<ProviderMode, { baseUrl: string; model: string }>> = {
  openrouter: { baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-6-luna" },
  openai: { baseUrl: "https://api.openai.com/v1", model: "gpt-6-luna" },
};

/**
 * Chế độ THỰC SỰ đang chạy theo Base URL của `llm_*` (api.openai.com ⇒ openai, openrouter.ai ⇒ openrouter); lạ / chưa đặt ⇒ dùng `fallback` (provider_mode đã lưu).
 * Cần vì `provider_mode` mặc định "openrouter" cả khi Cell đã trỏ OpenAI trực tiếp: không để thẻ khoá hiện nhầm hoặc đòi nhập lại khoá đang chạy.
 */
export function activeModeOf(fallback: ProviderMode): ProviderMode {
  const base = getEffectiveLlmSettings().baseUrl ?? "";
  if (isOpenAiDirect(base)) return "openai";
  if (/openrouter.ai/i.test(base)) return "openrouter";
  return fallback;
}

type Stored = { provider: string; baseUrl: string; model: string; apiKeyEnc: string };
const profileKey = (mode: ProviderMode): string => `llm_profile_${mode}`;

function readStored(mode: ProviderMode): Stored | null {
  const raw = readSetting(profileKey(mode));
  if (!raw) return null;
  try {
    const j = JSON.parse(raw) as Partial<Stored>;
    if (!j || typeof j !== "object") return null;
    return { provider: String(j.provider ?? "openai-compatible"), baseUrl: String(j.baseUrl ?? ""), model: String(j.model ?? ""), apiKeyEnc: String(j.apiKeyEnc ?? "") };
  } catch {
    return null;
  }
}

async function writeStored(mode: ProviderMode, s: Stored): Promise<void> {
  await writeSetting(profileKey(mode), JSON.stringify(s));
}

function tryDecrypt(enc: string): { key: string; broken: boolean } {
  if (!enc) return { key: "", broken: false };
  try {
    return { key: decryptSecret(enc), broken: false };
  } catch {
    return { key: "", broken: true };
  }
}

export type CredentialsView = {
  mode: ProviderMode;
  /** chế độ đang chạy (nguồn là `llm_*`) */
  active: boolean;
  base_url: string;
  model: string;
  has_key: boolean;
  key_masked: string;
  /** DB có khoá nhưng giải mã hỏng (CREDENTIALS_ENCRYPTION_KEY đổi) */
  key_broken: boolean;
  defaults: { base_url: string; model: string };
};

export function credentialsView(mode: ProviderMode, activeMode: ProviderMode): CredentialsView {
  const defaults = { base_url: MODE_DEFAULTS[mode].baseUrl, model: MODE_DEFAULTS[mode].model };
  if (mode === activeMode) {
    const s = getEffectiveLlmSettings();
    return { mode, active: true, base_url: s.baseUrl ?? "", model: s.model, has_key: Boolean(s.apiKey) || s.apiKeyHong, key_masked: s.apiKey ? maskApiKey(s.apiKey) : "", key_broken: s.apiKeyHong, defaults };
  }
  const st = readStored(mode);
  if (!st) return { mode, active: false, base_url: defaults.base_url, model: defaults.model, has_key: false, key_masked: "", key_broken: false, defaults };
  const k = tryDecrypt(st.apiKeyEnc);
  return { mode, active: false, base_url: st.baseUrl || defaults.base_url, model: st.model || defaults.model, has_key: Boolean(st.apiKeyEnc), key_masked: k.key ? maskApiKey(k.key) : "", key_broken: k.broken, defaults };
}

export type ResolvedCredentials = { baseUrl: string; model: string; apiKey: string };

/** Khoá + địa chỉ + model dùng được của một chế độ (để thử từng mục đích); null = chưa có khoá dùng được */
export function resolveCredentials(mode: ProviderMode, activeMode: ProviderMode): ResolvedCredentials | null {
  if (mode === activeMode) {
    const s = getEffectiveLlmSettings();
    return s.apiKey ? { baseUrl: s.baseUrl ?? MODE_DEFAULTS[mode].baseUrl, model: s.model, apiKey: s.apiKey } : null;
  }
  const st = readStored(mode);
  if (!st) return null;
  const k = tryDecrypt(st.apiKeyEnc);
  return k.key ? { baseUrl: st.baseUrl || MODE_DEFAULTS[mode].baseUrl, model: st.model || MODE_DEFAULTS[mode].model, apiKey: k.key } : null;
}

export type CredentialsUpdate = { baseUrl?: string; model?: string; apiKey?: string };

/** Ghi khoá / địa chỉ / model của MỘT chế độ. Chế độ đang chạy ⇒ ghi `llm_*` (có hiệu lực ngay); chế độ kia ⇒ ghi hồ sơ. `apiKey` rỗng/vắng = giữ khoá hiện có. */
export async function saveCredentials(mode: ProviderMode, activeMode: ProviderMode, upd: CredentialsUpdate): Promise<void> {
  const baseUrl = upd.baseUrl?.trim();
  const model = upd.model?.trim();
  const apiKey = upd.apiKey?.trim();
  if (mode === activeMode) {
    await updateLlmSettings({
      provider: "openai-compatible",
      ...(baseUrl ? { baseUrl } : {}),
      ...(model ? { model } : {}),
      ...(apiKey ? { apiKey } : {}),
    });
    return;
  }
  const cur = readStored(mode) ?? { provider: "openai-compatible", baseUrl: MODE_DEFAULTS[mode].baseUrl, model: MODE_DEFAULTS[mode].model, apiKeyEnc: "" };
  await writeStored(mode, {
    provider: "openai-compatible",
    baseUrl: baseUrl || cur.baseUrl,
    model: model || cur.model,
    apiKeyEnc: apiKey ? encryptSecret(apiKey) : cur.apiKeyEnc,
  });
}

export type SwitchResult = { ok: true } | { ok: false; code: "credentials_missing" | "key_broken"; message: string };

const MODE_LABEL: Record<ProviderMode, string> = { openrouter: "OpenRouter", openai: "OpenAI" };

/**
 * Đổi chế độ chạy: chụp `llm_*` đang chạy vào hồ sơ chế độ cũ, nạp hồ sơ chế độ mới vào `llm_*`. Chưa có khoá cho chế độ mới ⇒ KHÔNG đổi gì và trả lý do.
 */
export async function switchMode(from: ProviderMode, to: ProviderMode): Promise<SwitchResult> {
  if (from === to) return { ok: true };
  const target = readStored(to);
  if (!target || !target.apiKeyEnc) return { ok: false, code: "credentials_missing", message: `Chưa có khoá API cho ${MODE_LABEL[to]}: nhập khoá ở thẻ "${MODE_LABEL[to]}" rồi lưu khoá trước khi chuyển.` };
  if (tryDecrypt(target.apiKeyEnc).broken) return { ok: false, code: "key_broken", message: `Không giải mã được khoá đã lưu cho ${MODE_LABEL[to]} (CREDENTIALS_ENCRYPTION_KEY đã đổi?): nhập lại khoá.` };

  // 1) chụp chế độ đang chạy (khoá lấy từ cấu hình HIỆU LỰC để cả khoá từ .env cũng được giữ)
  const cur = getEffectiveLlmSettings();
  const rawKey = readSetting("llm_api_key") ?? "";
  await writeStored(from, {
    provider: cur.provider,
    baseUrl: cur.baseUrl ?? MODE_DEFAULTS[from].baseUrl,
    model: cur.model,
    apiKeyEnc: cur.apiKey ? encryptSecret(cur.apiKey) : rawKey,
  });
  // 2) nạp chế độ mới
  await writeSetting("llm_provider", target.provider);
  if (target.baseUrl) await writeSetting("llm_base_url", target.baseUrl);
  else await deleteSetting("llm_base_url");
  if (target.model) await writeSetting("llm_model", target.model);
  await writeSetting("llm_api_key", target.apiKeyEnc);
  return { ok: true };
}
