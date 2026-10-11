import { useState } from "react";
import type { PlatformMediaSection, PlatformMediaView } from "../dashboard-api-client";
import { api, ApiError } from "../dashboard-api-client";
import { useConfirmDialog } from "../shared/confirm-dialog";
import { SecretInput } from "../shared/secret-input";
import { ModalField, modalButton, ToolModalShell } from "./tool-settings-modal-shell";

/**
 * Modal cấu hình nhà cung cấp NỀN TẢNG cho TTS/STT/nhạc/video/Apify
 * (PHASE-0.85 §Z1.7). Mở từ nút riêng trên trang Tools, KHÔNG gắn với một
 * dòng tool cụ thể như `ImageSettingsModal` - đây là MỘT bộ khoá dùng chung
 * cho MỌI tenant (D-L12(a), R-PF-9: tenant không mang khoá nhà cung cấp
 * riêng), khác hẳn mục Agents (khoá theo từng "nhân sự" của chủ cell).
 *
 * 5 mục độc lập (tab), mỗi mục PATCH/DELETE đúng route con của nó
 * (`/api/platform-media/<mục>`) - lưu một mục không đụng 4 mục còn lại.
 */

const TABS: { key: PlatformMediaSection; label: string }[] = [
  { key: "tts", label: "Giọng nói" },
  { key: "stt", label: "Phiên âm" },
  { key: "music", label: "Nhạc" },
  { key: "video", label: "Video" },
  { key: "apify", label: "Cào dữ liệu" },
];

type FormState = {
  provider: string;
  baseUrl: string;
  model: string;
  voice: string;
  format: string;
  apiKey: string;
  appId: string;
  token: string;
  actorFacebook: string;
  actorTiktok: string;
  actorYoutube: string;
  actorShopee: string;
};

function emptyForm(): FormState {
  return {
    provider: "",
    baseUrl: "",
    model: "",
    voice: "",
    format: "",
    apiKey: "",
    appId: "",
    token: "",
    actorFacebook: "",
    actorTiktok: "",
    actorYoutube: "",
    actorShopee: "",
  };
}

/** Field không đổi (rỗng) = KHÔNG gửi lên PATCH - giữ nguyên quy ước "bỏ trống apiKey = giữ key cũ" cho mọi field text khác */
function toUpdate(form: FormState, keys: (keyof FormState)[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of keys) if (form[k]) out[k] = form[k];
  return out;
}

export function PlatformMediaSettingsModal({
  view,
  onClose,
  onSaved,
}: {
  view: PlatformMediaView;
  onClose: () => void;
  onSaved: (next: PlatformMediaView) => void;
}) {
  const [tab, setTab] = useState<PlatformMediaSection>("tts");
  const [form, setForm] = useState<FormState>(emptyForm());
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ tone: "green" | "red"; text: string } | null>(null);
  const { confirm, confirmDialog } = useConfirmDialog();

  function switchTab(next: PlatformMediaSection) {
    setTab(next);
    setForm(emptyForm());
    setStatus(null);
  }

  const set = <K extends keyof FormState>(key: K) => (value: FormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  async function save() {
    setBusy(true);
    setStatus(null);
    try {
      const keys: (keyof FormState)[] =
        tab === "tts"
          ? ["provider", "baseUrl", "model", "voice", "format", "apiKey", "appId"]
          : tab === "stt"
            ? ["baseUrl", "model", "apiKey"]
            : tab === "music"
              ? ["provider", "model", "voice", "format", "apiKey"]
              : tab === "video"
                ? ["model", "apiKey"]
                : ["token", "actorFacebook", "actorTiktok", "actorYoutube", "actorShopee"];
      const res = await api.updatePlatformMedia(tab, toUpdate(form, keys));
      onSaved(res);
      setForm(emptyForm());
      setStatus({ tone: "green", text: "Đã lưu." });
    } catch (err) {
      setStatus({ tone: "red", text: err instanceof ApiError ? err.message : "Lưu thất bại" });
    } finally {
      setBusy(false);
    }
  }

  async function clearSection() {
    const ok = await confirm({
      title: "Xóa cấu hình mục này?",
      message: "Cả API key cũng bị xóa. Mọi tenant sẽ không dùng được công cụ này tới khi cấu hình lại.",
    });
    if (!ok) return;
    setBusy(true);
    setStatus(null);
    try {
      const res = await api.clearPlatformMedia(tab);
      onSaved(res);
      setForm(emptyForm());
    } catch (err) {
      setStatus({ tone: "red", text: err instanceof ApiError ? err.message : "Xóa thất bại" });
    } finally {
      setBusy(false);
    }
  }

  const current = view[tab];
  const hasSomethingToClear =
    tab === "apify"
      ? Boolean(view.apify.hasToken || view.apify.actorFacebook || view.apify.actorTiktok || view.apify.actorYoutube || view.apify.actorShopee)
      : "hasApiKey" in current && (current.hasApiKey || ("baseUrl" in current && current.baseUrl) || ("model" in current && current.model));

  return (
    <>
      <ToolModalShell
        title="Dịch vụ nền tảng cho tenant"
        subtitle="Khoá NHÀ CUNG CẤP dùng chung cho mọi tenant (tenant không mang khoá riêng). Tenant chỉ được DÙNG hay KHÔNG theo gói - xem trang Chi phí AI bên site tenant."
        onClose={onClose}
        footer={
          <>
            {hasSomethingToClear && (
              <button type="button" onClick={clearSection} disabled={busy} className={`mr-auto ${modalButton.danger}`}>
                Xóa cấu hình mục này
              </button>
            )}
            <button type="button" onClick={onClose} className={modalButton.cancel}>
              Đóng
            </button>
            <button type="button" onClick={save} disabled={busy} className={modalButton.primary}>
              {busy ? "Đang lưu..." : "Lưu mục này"}
            </button>
          </>
        }
      >
        <div className="flex flex-wrap gap-1.5 border-b border-line pb-3">
          {TABS.map((t) => {
            const configured = view[t.key].configured;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => switchTab(t.key)}
                className={`rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors ${
                  tab === t.key ? "bg-zalo-500 text-white" : "bg-tile text-ink-soft hover:text-ink"
                }`}
              >
                {t.label}
                {configured && <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-emerald-500 align-middle" />}
              </button>
            );
          })}
        </div>

        <div className="space-y-3 pt-1">
          {tab === "tts" && (
            <>
              <ModalField id="pm-tts-provider" label="Nhà cung cấp" hint='vd "openai-compatible", "elevenlabs", "vbee", "google-ai-studio"'>
                <input id="pm-tts-provider" className="gc-input w-full" value={form.provider} onChange={(e) => set("provider")(e.target.value)} placeholder={view.tts.provider || "openai-compatible"} />
              </ModalField>
              <ModalField id="pm-tts-baseurl" label="Base URL" hint="Chỉ cần cho openai-compatible - các hãng khác cố định domain riêng">
                <input id="pm-tts-baseurl" className="gc-input w-full" value={form.baseUrl} onChange={(e) => set("baseUrl")(e.target.value)} placeholder={view.tts.baseUrl || "http://localhost:20128"} />
              </ModalField>
              <ModalField id="pm-tts-model" label="Model">
                <input id="pm-tts-model" className="gc-input w-full" value={form.model} onChange={(e) => set("model")(e.target.value)} placeholder={view.tts.model || "tts-1"} />
              </ModalField>
              <ModalField id="pm-tts-voice" label="Giọng mặc định" hint="elevenlabs: voice_id bắt buộc. vbee: voiceCode bắt buộc. google-ai-studio: bỏ trống = Kore">
                <input id="pm-tts-voice" className="gc-input w-full" value={form.voice} onChange={(e) => set("voice")(e.target.value)} placeholder={view.tts.voice || ""} />
              </ModalField>
              {view.tts.provider === "vbee" && (
                <ModalField id="pm-tts-appid" label="App-Id (chỉ vbee)">
                  <input id="pm-tts-appid" className="gc-input w-full" value={form.appId} onChange={(e) => set("appId")(e.target.value)} />
                </ModalField>
              )}
              <ModalField id="pm-tts-key" label="API key">
                <SecretInput id="pm-tts-key" value={form.apiKey} onChange={set("apiKey")} placeholder={view.tts.hasApiKey ? `Hiện tại ${view.tts.apiKeyMasked} - bỏ trống để giữ` : "Dán API key vào đây"} />
              </ModalField>
            </>
          )}

          {tab === "stt" && (
            <>
              <ModalField id="pm-stt-baseurl" label="Base URL">
                <input id="pm-stt-baseurl" className="gc-input w-full" value={form.baseUrl} onChange={(e) => set("baseUrl")(e.target.value)} placeholder={view.stt.baseUrl || "http://localhost:20128"} />
              </ModalField>
              <ModalField id="pm-stt-model" label="Model">
                <input id="pm-stt-model" className="gc-input w-full" value={form.model} onChange={(e) => set("model")(e.target.value)} placeholder={view.stt.model || "whisper-1"} />
              </ModalField>
              <ModalField id="pm-stt-key" label="API key">
                <SecretInput id="pm-stt-key" value={form.apiKey} onChange={set("apiKey")} placeholder={view.stt.hasApiKey ? `Hiện tại ${view.stt.apiKeyMasked} - bỏ trống để giữ` : "Dán API key vào đây"} />
              </ModalField>
            </>
          )}

          {tab === "music" && (
            <>
              <ModalField id="pm-music-provider" label="Nhà cung cấp" hint='"openrouter" (mặc định) hoặc "google-ai-studio"'>
                <input id="pm-music-provider" className="gc-input w-full" value={form.provider} onChange={(e) => set("provider")(e.target.value)} placeholder={view.music.provider || "openrouter"} />
              </ModalField>
              <ModalField id="pm-music-model" label="Model" hint='google-ai-studio bỏ trống = "lyria-3.5"'>
                <input id="pm-music-model" className="gc-input w-full" value={form.model} onChange={(e) => set("model")(e.target.value)} placeholder={view.music.model || "google/lyria-3-pro-preview"} />
              </ModalField>
              <ModalField id="pm-music-key" label="API key">
                <SecretInput id="pm-music-key" value={form.apiKey} onChange={set("apiKey")} placeholder={view.music.hasApiKey ? `Hiện tại ${view.music.apiKeyMasked} - bỏ trống để giữ` : "Dán API key vào đây"} />
              </ModalField>
            </>
          )}

          {tab === "video" && (
            <>
              <ModalField id="pm-video-model" label="Model">
                <input id="pm-video-model" className="gc-input w-full" value={form.model} onChange={(e) => set("model")(e.target.value)} placeholder={view.video.model || "bytedance/seedance-2.0-mini"} />
              </ModalField>
              <ModalField id="pm-video-key" label="API key">
                <SecretInput id="pm-video-key" value={form.apiKey} onChange={set("apiKey")} placeholder={view.video.hasApiKey ? `Hiện tại ${view.video.apiKeyMasked} - bỏ trống để giữ` : "Dán API key vào đây"} />
              </ModalField>
            </>
          )}

          {tab === "apify" && (
            <>
              <ModalField id="pm-apify-token" label="API token">
                <SecretInput id="pm-apify-token" value={form.token} onChange={set("token")} placeholder={view.apify.hasToken ? `Hiện tại ${view.apify.tokenMasked} - bỏ trống để giữ` : "Dán token vào đây"} />
              </ModalField>
              <ModalField id="pm-apify-fb" label="Actor Facebook">
                <input id="pm-apify-fb" className="gc-input w-full" value={form.actorFacebook} onChange={(e) => set("actorFacebook")(e.target.value)} placeholder={view.apify.actorFacebook || "username/actor-id"} />
              </ModalField>
              <ModalField id="pm-apify-tt" label="Actor TikTok">
                <input id="pm-apify-tt" className="gc-input w-full" value={form.actorTiktok} onChange={(e) => set("actorTiktok")(e.target.value)} placeholder={view.apify.actorTiktok} />
              </ModalField>
              <ModalField id="pm-apify-yt" label="Actor YouTube">
                <input id="pm-apify-yt" className="gc-input w-full" value={form.actorYoutube} onChange={(e) => set("actorYoutube")(e.target.value)} placeholder={view.apify.actorYoutube} />
              </ModalField>
              <ModalField id="pm-apify-sp" label="Actor Shopee">
                <input id="pm-apify-sp" className="gc-input w-full" value={form.actorShopee} onChange={(e) => set("actorShopee")(e.target.value)} placeholder={view.apify.actorShopee} />
              </ModalField>
              <p className="text-[12px] leading-[1.6] text-ink-soft">Cần token VÀ ít nhất 1 actor mới coi là đã cấu hình.</p>
            </>
          )}
        </div>

        {status && (
          <div
            className={`rounded-xl border px-4 py-2.5 text-[13px] ${
              status.tone === "green"
                ? "border-emerald-100 dark:border-emerald-900/50 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
                : "border-red-100 dark:border-red-900/50 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300"
            }`}
          >
            {status.text}
          </div>
        )}
      </ToolModalShell>
      {confirmDialog}
    </>
  );
}
