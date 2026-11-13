import { useState, type ReactNode } from "react";
import type { PlatformMediaSection, PlatformMediaTestResult, PlatformMediaView } from "../dashboard-api-client";
import { api, ApiError } from "../dashboard-api-client";
import { useConfirmDialog } from "../shared/confirm-dialog";
import { SecretInput } from "../shared/secret-input";
import { SelectMenu } from "../shared/select-menu";
import { ModalField, modalButton, ToolModalShell } from "./tool-settings-modal-shell";

/**
 * D85-10 (2026-10-02) Z8-2…Z8-6 - modal Settings mở từ dòng tool trên trang
 * Tools cho nhạc (`create_music`), video (`create_video`), giọng nói
 * (`create_voice`), phiên âm tin thoại đến (dòng STT riêng - không phải tool)
 * và cào dữ liệu (`scrape_social_data`). Cùng UX với "Vẽ ảnh AI"
 * (`image-settings-modal.tsx`).
 *
 * Dữ liệu là cấu hình NỀN TẢNG (`/api/platform-media/<mục>`, khoá
 * `platform_*`) - CÙNG một kho với modal "Dịch vụ nền tảng cho tenant",
 * KHÔNG phải kho thứ hai. Đây là nguồn DUY NHẤT agent của tenant (tenantId > 0)
 * dùng (registry.ts resolve*) - tenant không mang khoá nhà cung cấp riêng
 * (R-PF-9, "cách 1"), vận hành chủ động chi phí tool. Agent của cell (tenant 0)
 * vẫn đọc mục riêng ở trang Agents.
 *
 * Nút Test chạy bằng cấu hình ĐÃ LƯU (như "Vẽ thử 1 ảnh") - lưu trước rồi test.
 */

type Status = { tone: "green" | "red" | "blue"; text: string } | null;

const MUSIC_FORMATS: { value: string; label: string }[] = [
  { value: "wav", label: "wav (mặc định, gần voice Zalo nhất)" },
  { value: "mp3", label: "mp3" },
  { value: "flac", label: "flac" },
  { value: "opus", label: "opus" },
  { value: "pcm16", label: "pcm16 (thô, ít dùng)" },
];

const GOOGLE_MUSIC_MODELS: { value: string; label: string }[] = [
  { value: "lyria-3.5", label: "Lyria 3.5 - bài hát đầy đủ, dài vài phút (mặc định)" },
  { value: "lyria-3-clip-preview", label: "Lyria 3 Clip - đoạn ngắn 30 giây (thử nhanh)" },
];

const TTS_PROVIDERS: { value: string; label: string }[] = [
  { value: "openai-compatible", label: "OpenAI-compatible (vd 9router / OpenRouter)" },
  { value: "google-ai-studio", label: "Google AI Studio" },
  { value: "elevenlabs", label: "ElevenLabs" },
  { value: "vbee", label: "Vbee" },
];

/** Model đang hiệu lực của nhạc nền tảng - google-ai-studio có mặc định "lyria-3.5" (music-generation-client.ts) */
export function platformMusicModelLabel(music: PlatformMediaView["music"]): string {
  if (music.model) return music.model;
  return music.provider === "google-ai-studio" ? "lyria-3.5" : "";
}

/** Chip trên dòng tool cho TTS: nhà cung cấp · model (vbee/elevenlabs: giọng) */
export function platformTtsLabel(tts: PlatformMediaView["tts"]): string {
  const detail = tts.provider === "vbee" || tts.provider === "elevenlabs" ? tts.voice : tts.model;
  return [tts.provider || "openai-compatible", detail].filter(Boolean).join(" · ");
}

/** Chip trên dòng tool cho Apify: những nền tảng đã có actor */
export function platformApifyLabel(apify: PlatformMediaView["apify"]): string {
  return [
    apify.actorFacebook && "FB",
    apify.actorTiktok && "TikTok",
    apify.actorYoutube && "YouTube",
    apify.actorShopee && "Shopee",
  ]
    .filter(Boolean)
    .join(", ");
}

const TENANT_NOTE =
  "Cấu hình NỀN TẢNG: mọi agent của tenant dùng chung bộ này (tenant không mang khoá riêng). Agent của cell (tenant 0) vẫn dùng mục riêng ở trang Agents.";

function StatusBox({ status }: { status: Status }) {
  if (!status) return null;
  return (
    <div
      className={`rounded-xl border px-4 py-2.5 text-[13px] ${
        status.tone === "green"
          ? "border-emerald-100 bg-emerald-50 text-emerald-700"
          : status.tone === "blue"
            ? "border-neutral-200 bg-neutral-100 text-neutral-800"
            : "border-red-100 bg-red-50 text-red-700"
      }`}
    >
      {status.text}
    </div>
  );
}

type ModalProps = {
  view: PlatformMediaView;
  onClose: () => void;
  onSaved: (next: PlatformMediaView) => void;
};

/**
 * Khung chung: Lưu (PATCH mục) / Xóa cấu hình (DELETE mục, hỏi trước) / Test
 * (POST `<mục>/test`, chỉ bấm được khi mục ĐÃ LƯU đủ). Mỗi modal con chỉ khai
 * ô nhập + cách dựng bản cập nhật + cách đọc kết quả test.
 */
function PlatformToolModal({
  section,
  onClose,
  onSaved,
  title,
  subtitle,
  configured,
  hasSomethingToClear,
  buildUpdate,
  testLabel,
  testTitle,
  testingText,
  describeOk,
  costNote,
  clearMessage,
  children,
}: Omit<ModalProps, "view"> & {
  section: PlatformMediaSection;
  title: string;
  subtitle: string;
  configured: boolean;
  hasSomethingToClear: boolean;
  buildUpdate: () => Record<string, string>;
  testLabel: string;
  testTitle: string;
  testingText: string;
  describeOk: (r: PlatformMediaTestResult) => Status;
  costNote: string;
  clearMessage: string;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const { confirm, confirmDialog } = useConfirmDialog();

  async function save() {
    setBusy(true);
    setStatus(null);
    try {
      const res = await api.updatePlatformMedia(section, buildUpdate());
      onSaved(res);
      onClose();
    } catch (err) {
      setStatus({ tone: "red", text: err instanceof ApiError ? err.message : "Lưu thất bại" });
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    setBusy(true);
    setStatus({ tone: "blue", text: testingText });
    const r: PlatformMediaTestResult = await api.testPlatformMedia(section).catch((err) => ({
      ok: false,
      error: err instanceof ApiError ? err.message : "Không gọi được",
    }));
    setStatus(r.ok || r.actors ? describeOk(r) : { tone: "red", text: `${title} lỗi: ${r.error ?? "không rõ"}` });
    setBusy(false);
  }

  async function clear() {
    const ok = await confirm({ title: `Xóa cấu hình ${title} nền tảng?`, message: clearMessage });
    if (!ok) return;
    setBusy(true);
    setStatus(null);
    try {
      const res = await api.clearPlatformMedia(section);
      onSaved(res);
      onClose();
    } catch (err) {
      setStatus({ tone: "red", text: err instanceof ApiError ? err.message : "Xóa thất bại" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ToolModalShell
        title={title}
        subtitle={subtitle}
        onClose={onClose}
        footer={
          <>
            {hasSomethingToClear && (
              <button type="button" onClick={clear} disabled={busy} className={`mr-auto ${modalButton.danger}`}>
                Xóa cấu hình
              </button>
            )}
            <button
              type="button"
              onClick={test}
              disabled={busy || !configured}
              title={configured ? testTitle : "Chưa đủ cấu hình - lưu trước rồi mới test được"}
              className={modalButton.secondary}
            >
              {testLabel}
            </button>
            <button type="button" onClick={onClose} className={modalButton.cancel}>
              Hủy
            </button>
            <button type="button" onClick={save} disabled={busy} className={modalButton.primary}>
              {busy ? "Đang lưu..." : "Lưu"}
            </button>
          </>
        }
      >
        <p className="text-[12px] leading-[1.6] text-ink-soft">{TENANT_NOTE}</p>
        <div className="space-y-3">{children}</div>
        <div className="rounded-xl border border-amber-100 bg-amber-50 px-4 py-2.5 text-[12px] leading-[1.6] text-amber-800">
          {costNote}
        </div>
        <StatusBox status={status} />
      </ToolModalShell>
      {confirmDialog}
    </>
  );
}

function keyPlaceholder(has: boolean, masked: string): string {
  return has ? `Hiện tại ${masked} - bỏ trống để giữ` : "Dán API key vào đây";
}

// ===== Nhạc (Z8-2) =====
export function PlatformMusicSettingsModal(props: ModalProps) {
  const cur = props.view.music;
  const [provider, setProvider] = useState(cur.provider || "openrouter");
  const [model, setModel] = useState(cur.model);
  const [format, setFormat] = useState(cur.format || "wav");
  const [apiKey, setApiKey] = useState("");
  const laGoogle = provider === "google-ai-studio";

  return (
    <PlatformToolModal
      {...props}
      section="music"
      title="Tạo nhạc AI"
      subtitle="Sáng tác bài hát/bản nhạc (Lyria) qua OpenRouter hoặc Google AI Studio - dùng cho agent của tenant."
      configured={cur.configured}
      hasSomethingToClear={Boolean(cur.hasApiKey || cur.provider || cur.model || cur.format)}
      buildUpdate={() => {
        const u: Record<string, string> = {
          provider,
          model: laGoogle ? model || "lyria-3.5" : model.trim(),
          format: laGoogle ? "" : format,
        };
        if (apiKey.trim()) u.apiKey = apiKey.trim();
        return u;
      }}
      testLabel="Tạo thử 1 bài"
      testTitle="Tạo thật 1 đoạn nhạc bằng cấu hình ĐÃ LƯU - tính phí như một lần tạo bình thường"
      testingText={
        cur.provider === "google-ai-studio"
          ? "Đang tạo thử 1 đoạn nhạc bằng Google AI Studio, có thể mất khoảng 1-2 phút..."
          : "Đang tạo thử 1 đoạn nhạc, mất khoảng 40-60 giây và tính phí ~$0,08..."
      }
      describeOk={(r) => ({ tone: "green", text: `Tạo nhạc OK - nhận về audio ${r.kb ?? "?"} KB (.${r.ext ?? "?"})` })}
      costNote="Mỗi lần tạo nhạc mất khoảng 40-60 giây và tốn phí của nhà cung cấp (~$0,08 với OpenRouter Lyria; Google AI Studio có thể mất 1-2 phút)."
      clearMessage="Cả API key cũng bị xóa. Agent của MỌI tenant sẽ không thấy tool Tạo nhạc AI cho tới khi bạn cấu hình lại."
    >
      <ModalField id="pt-music-provider" label="Nhà cung cấp">
        <SelectMenu
          id="pt-music-provider"
          size="md"
          value={provider}
          options={[
            { value: "openrouter", label: "OpenRouter (google/lyria-3-pro-preview)" },
            { value: "google-ai-studio", label: "Google AI Studio (Lyria 3.5 / Lyria 3 Clip)" },
          ]}
          onChange={setProvider}
        />
      </ModalField>
      <ModalField
        id="pt-music-model"
        label="Model"
        hint={laGoogle ? "Lyria 3.5 ra bài hát đầy đủ; Lyria 3 Clip chỉ 30 giây." : "Tên model trên OpenRouter - bắt buộc, vd google/lyria-3-pro-preview."}
      >
        {laGoogle ? (
          <SelectMenu id="pt-music-model" size="md" value={model || "lyria-3.5"} options={GOOGLE_MUSIC_MODELS} onChange={setModel} />
        ) : (
          <input
            id="pt-music-model"
            className="gc-input w-full"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="google/lyria-3-pro-preview"
          />
        )}
      </ModalField>
      {!laGoogle && (
        <ModalField id="pt-music-format" label="Định dạng" hint="Nếu file không phát được trên Zalo, đổi định dạng khác rồi thử lại.">
          <SelectMenu id="pt-music-format" size="md" value={format} options={MUSIC_FORMATS} onChange={setFormat} />
        </ModalField>
      )}
      <ModalField id="pt-music-key" label={laGoogle ? "API key Google AI Studio" : "API key OpenRouter"}>
        <SecretInput id="pt-music-key" value={apiKey} onChange={setApiKey} placeholder={keyPlaceholder(cur.hasApiKey, cur.apiKeyMasked)} />
      </ModalField>
    </PlatformToolModal>
  );
}

// ===== Video (Z8-3) =====
export function PlatformVideoSettingsModal(props: ModalProps) {
  const cur = props.view.video;
  const [model, setModel] = useState(cur.model);
  const [apiKey, setApiKey] = useState("");

  return (
    <PlatformToolModal
      {...props}
      section="video"
      title="Tạo video AI"
      subtitle="Tạo video ngắn qua OpenRouter Video API (bytedance/seedance-2.0-mini) - dùng cho agent của tenant."
      configured={cur.configured}
      hasSomethingToClear={Boolean(cur.hasApiKey || cur.model)}
      buildUpdate={() => {
        const u: Record<string, string> = { model: model.trim() };
        if (apiKey.trim()) u.apiKey = apiKey.trim();
        return u;
      }}
      testLabel="Tạo thử 1 video"
      testTitle="Tạo thật 1 video ngắn bằng cấu hình ĐÃ LƯU - có thể mất vài phút và tính phí thật"
      testingText="Đang tạo thử 1 video ngắn, có thể mất vài phút và tính phí thật..."
      describeOk={(r) => ({ tone: "green", text: `Tạo video OK - nhận về file ${r.kb ?? "?"} KB (.${r.ext ?? "mp4"})` })}
      costNote="Mỗi video có thể mất vài phút và tính phí thật của nhà cung cấp."
      clearMessage="Cả API key cũng bị xóa. Agent của MỌI tenant sẽ không thấy tool Tạo video AI cho tới khi bạn cấu hình lại."
    >
      <ModalField id="pt-video-model" label="Model" hint="Tên model trên OpenRouter - bắt buộc, vd bytedance/seedance-2.0-mini.">
        <input
          id="pt-video-model"
          className="gc-input w-full"
          value={model}
          onChange={(e) => setModel(e.target.value)}
          placeholder="bytedance/seedance-2.0-mini"
        />
      </ModalField>
      <ModalField id="pt-video-key" label="API key OpenRouter">
        <SecretInput id="pt-video-key" value={apiKey} onChange={setApiKey} placeholder={keyPlaceholder(cur.hasApiKey, cur.apiKeyMasked)} />
      </ModalField>
    </PlatformToolModal>
  );
}

// ===== Giọng nói - TTS (Z8-4) =====
export function PlatformTtsSettingsModal(props: ModalProps) {
  const cur = props.view.tts;
  const [provider, setProvider] = useState(cur.provider || "openai-compatible");
  const [baseUrl, setBaseUrl] = useState(cur.baseUrl);
  const [model, setModel] = useState(cur.model);
  const [voice, setVoice] = useState(cur.voice);
  const [appId, setAppId] = useState("");
  const [apiKey, setApiKey] = useState("");
  const laOpenAi = provider === "openai-compatible";
  const laVbee = provider === "vbee";

  const voiceHint =
    provider === "elevenlabs"
      ? "voice_id - bắt buộc."
      : laVbee
        ? "voiceCode - bắt buộc (vd hn_female_ngochuyen_full_48k-fhg)."
        : provider === "google-ai-studio"
          ? "Bỏ trống = Kore."
          : "Bỏ trống nếu giọng đã nằm trong model.";

  return (
    <PlatformToolModal
      {...props}
      section="tts"
      title="Tạo giọng nói (voice)"
      subtitle="Chuyển văn bản thành voice (tool create_voice) - dùng cho agent của tenant."
      configured={cur.configured}
      hasSomethingToClear={Boolean(cur.hasApiKey || cur.provider || cur.baseUrl || cur.model || cur.voice)}
      buildUpdate={() => {
        const u: Record<string, string> = {
          provider,
          baseUrl: laOpenAi ? baseUrl.trim() : "",
          model: laVbee ? "" : model.trim(),
          voice: voice.trim(),
        };
        // App-Id không trả về dashboard (chỉ có ở kho) - bỏ trống = giữ; đổi sang hãng khác thì xoá
        if (!laVbee) u.appId = "";
        else if (appId.trim()) u.appId = appId.trim();
        if (apiKey.trim()) u.apiKey = apiKey.trim();
        return u;
      }}
      testLabel="Đọc thử 1 câu"
      testTitle="Đọc thật 1 câu tiếng Việt ngắn bằng cấu hình ĐÃ LƯU - tính phí theo ký tự"
      testingText='Đang đọc thử "Xin chào, đây là giọng nói thử."...'
      describeOk={(r) => ({ tone: "green", text: `Giọng nói OK - nhận về audio ${r.kb ?? "?"} KB (.${r.ext ?? "?"})` })}
      costNote='Test đọc thật 1 câu ~30 ký tự ("Xin chào, đây là giọng nói thử.") - tính phí nhỏ theo ký tự của nhà cung cấp, vài giây.'
      clearMessage="Cả API key cũng bị xóa. Agent của MỌI tenant sẽ không thấy tool Tạo giọng nói cho tới khi bạn cấu hình lại."
    >
      <ModalField id="pt-tts-provider" label="Nhà cung cấp">
        <SelectMenu id="pt-tts-provider" size="md" value={provider} options={TTS_PROVIDERS} onChange={setProvider} />
      </ModalField>
      {laOpenAi && (
        <ModalField id="pt-tts-baseurl" label="Base URL" hint="Chỉ phần gốc, KHÔNG kèm /v1 - vd http://localhost:20128.">
          <input
            id="pt-tts-baseurl"
            className="gc-input w-full"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="http://localhost:20128"
          />
        </ModalField>
      )}
      {!laVbee && (
        <ModalField
          id="pt-tts-model"
          label="Model"
          hint={provider === "elevenlabs" ? "model_id - bỏ trống dùng mặc định." : "Bắt buộc, vd tts-1 hoặc gemini-2.5-flash-preview-tts."}
        >
          <input id="pt-tts-model" className="gc-input w-full" value={model} onChange={(e) => setModel(e.target.value)} placeholder="tts-1" />
        </ModalField>
      )}
      <ModalField id="pt-tts-voice" label="Giọng" hint={voiceHint}>
        <input id="pt-tts-voice" className="gc-input w-full" value={voice} onChange={(e) => setVoice(e.target.value)} />
      </ModalField>
      {laVbee && (
        <ModalField id="pt-tts-appid" label="App-Id (Vbee)" hint="Bắt buộc với Vbee. Bỏ trống = giữ App-Id đang lưu.">
          <input id="pt-tts-appid" className="gc-input w-full" value={appId} onChange={(e) => setAppId(e.target.value)} />
        </ModalField>
      )}
      <ModalField id="pt-tts-key" label="API key">
        <SecretInput id="pt-tts-key" value={apiKey} onChange={setApiKey} placeholder={keyPlaceholder(cur.hasApiKey, cur.apiKeyMasked)} />
      </ModalField>
    </PlatformToolModal>
  );
}

// ===== Phiên âm tin thoại đến - STT (Z8-5) =====
export function PlatformSttSettingsModal(props: ModalProps) {
  const cur = props.view.stt;
  const [baseUrl, setBaseUrl] = useState(cur.baseUrl);
  const [model, setModel] = useState(cur.model);
  const [apiKey, setApiKey] = useState("");

  return (
    <PlatformToolModal
      {...props}
      section="stt"
      title="Phiên âm tin nhắn thoại (STT)"
      subtitle="Bot tự phiên âm tin nhắn thoại ĐẾN thành chữ trước khi trả lời (POST {Base URL}/v1/audio/transcriptions) - dùng cho số của tenant."
      configured={cur.configured}
      hasSomethingToClear={Boolean(cur.hasApiKey || cur.baseUrl || cur.model)}
      buildUpdate={() => {
        const u: Record<string, string> = { baseUrl: baseUrl.trim(), model: model.trim() };
        if (apiKey.trim()) u.apiKey = apiKey.trim();
        return u;
      }}
      testLabel="Phiên âm thử"
      testTitle="Gửi 1 giây im lặng (sinh tại chỗ) tới endpoint thật bằng cấu hình ĐÃ LƯU"
      testingText="Đang phiên âm thử 1 giây im lặng..."
      describeOk={(r) => ({
        tone: "green",
        text: r.text ? `Phiên âm OK - nhận về: "${r.text}"` : "Phiên âm OK - endpoint, key và model đều nhận (mẫu im lặng nên transcript rỗng là đúng).",
      })}
      costNote="Test gửi 1 giây âm thanh im lặng sinh tại chỗ (không dùng giọng thật, không cần micro) tới endpoint thật - phí bằng 1 giây audio, gần như 0."
      clearMessage="Cả API key cũng bị xóa. Tin nhắn thoại gửi tới số của tenant sẽ không được phiên âm cho tới khi bạn cấu hình lại."
    >
      <ModalField id="pt-stt-baseurl" label="Base URL" hint="Chỉ phần gốc, KHÔNG kèm /v1.">
        <input
          id="pt-stt-baseurl"
          className="gc-input w-full"
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.target.value)}
          placeholder="http://localhost:20128"
        />
      </ModalField>
      <ModalField id="pt-stt-model" label="Model">
        <input id="pt-stt-model" className="gc-input w-full" value={model} onChange={(e) => setModel(e.target.value)} placeholder="whisper-1" />
      </ModalField>
      <ModalField id="pt-stt-key" label="API key">
        <SecretInput id="pt-stt-key" value={apiKey} onChange={setApiKey} placeholder={keyPlaceholder(cur.hasApiKey, cur.apiKeyMasked)} />
      </ModalField>
    </PlatformToolModal>
  );
}

// ===== Cào dữ liệu - Apify (Z8-6) =====
export function PlatformApifySettingsModal(props: ModalProps) {
  const cur = props.view.apify;
  const [token, setToken] = useState("");
  const [fb, setFb] = useState(cur.actorFacebook);
  const [tt, setTt] = useState(cur.actorTiktok);
  const [yt, setYt] = useState(cur.actorYoutube);
  const [sp, setSp] = useState(cur.actorShopee);

  const actorField = (id: string, label: string, value: string, set: (v: string) => void) => (
    <ModalField id={id} label={label}>
      <input id={id} className="gc-input w-full" value={value} onChange={(e) => set(e.target.value)} placeholder="username/actor-name" />
    </ModalField>
  );

  return (
    <PlatformToolModal
      {...props}
      section="apify"
      title="Cào dữ liệu mạng xã hội"
      subtitle="Apify actor cho Facebook/TikTok/YouTube/Shopee (tool scrape_social_data) - dùng cho agent của tenant. Cần token VÀ ít nhất 1 actor."
      configured={cur.configured}
      hasSomethingToClear={Boolean(cur.hasToken || cur.actorFacebook || cur.actorTiktok || cur.actorYoutube || cur.actorShopee)}
      buildUpdate={() => {
        const u: Record<string, string> = {
          actorFacebook: fb.trim(),
          actorTiktok: tt.trim(),
          actorYoutube: yt.trim(),
          actorShopee: sp.trim(),
        };
        if (token.trim()) u.token = token.trim();
        return u;
      }}
      testLabel="Kiểm tra token + actor"
      testTitle="Kiểm tra MIỄN PHÍ: token hợp lệ và từng actor truy cập được - không chạy actor"
      testingText="Đang kiểm tra token và actor (miễn phí, không chạy actor)..."
      describeOk={(r) => {
        const loi = (r.actors ?? []).filter((a) => !a.ok);
        const nhom = (r.actors ?? []).map((a) => `${a.platform} ${a.ok ? "OK" : `lỗi HTTP ${a.status}`}`).join(", ");
        return {
          tone: loi.length === 0 ? "green" : "red",
          text: `Token OK${r.username ? ` (tài khoản ${r.username})` : ""}. Actor: ${nhom || "không có"}.`,
        };
      }}
      costNote="Test chỉ gọi API đọc thông tin của Apify (tài khoản + actor) - miễn phí, KHÔNG chạy actor. Lần cào thật mới tốn credit Apify."
      clearMessage="Cả token cũng bị xóa. Agent của MỌI tenant sẽ không thấy tool Cào dữ liệu cho tới khi bạn cấu hình lại."
    >
      <ModalField id="pt-apify-token" label="API token">
        <SecretInput id="pt-apify-token" value={token} onChange={setToken} placeholder={keyPlaceholder(cur.hasToken, cur.tokenMasked)} />
      </ModalField>
      {actorField("pt-apify-fb", "Actor Facebook", fb, setFb)}
      {actorField("pt-apify-tt", "Actor TikTok", tt, setTt)}
      {actorField("pt-apify-yt", "Actor YouTube", yt, setYt)}
      {actorField("pt-apify-sp", "Actor Shopee", sp, setSp)}
    </PlatformToolModal>
  );
}
