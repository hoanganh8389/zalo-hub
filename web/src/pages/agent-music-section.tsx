import { useState } from "react";
import { api, ApiError } from "../dashboard-api-client";
import { SecretInput } from "../shared/secret-input";
import { SelectMenu } from "../shared/select-menu";
import type { AgentTtsForm } from "./agent-tts-section";
import { AgentFormField, AgentFormRow, AgentFormSection } from "./agent-form-field";

export type AgentMusicForm = {
  /** "openrouter" (mặc định) | "google-ai-studio" */
  musicProvider: string;
  /** openrouter: tên model, mặc định "google/lyria-3-pro-preview" nếu để trống.
   *  google-ai-studio: "lyria-3-clip-preview" | "lyria-3.5" (mặc định nếu để trống) */
  musicModel: string;
  /** Chỉ dùng cho openrouter - "" = client tự dùng "alloy" (voice mặc định
   *  của cơ chế audio dùng chung, không có ý nghĩa với nhạc) */
  musicVoice: string;
  /** Chỉ dùng cho openrouter - google-ai-studio tự nhận diện định dạng trả về */
  musicFormat: string;
  /** Plaintext đang gõ (CHỈ có nghĩa cho openrouter); "" = giữ nguyên key đang lưu */
  musicApiKey: string;
  hasMusicApiKey: boolean;
  musicApiKeyMasked: string;
};

const MUSIC_FORMATS: { value: string; label: string }[] = [
  { value: "wav", label: "wav (mặc định, gần voice Zalo nhất)" },
  { value: "mp3", label: "mp3" },
  { value: "flac", label: "flac" },
  { value: "opus", label: "opus" },
  { value: "pcm16", label: "pcm16 (thô, ít dùng)" },
];

const GOOGLE_MUSIC_MODELS: { value: string; label: string }[] = [
  { value: "lyria-3.5", label: "Lyria 3.5 - bài hát ĐẦY ĐỦ, dài vài phút (mặc định)" },
  { value: "lyria-3-clip-preview", label: "Lyria 3 Clip - đoạn ngắn 30 giây (thử nhanh)" },
];

/**
 * Nhóm "Tạo nhạc" của trang sửa agent - RIÊNG cho agent này (tool
 * create_music). 2 nhà cung cấp hình dạng KHÁC HẲN nhau - xem
 * music-generation-client.ts:
 *
 * - "openrouter" (mặc định, có từ trước): google/lyria-3-pro-preview qua
 *   OpenRouter, output đi qua CƠ CHẾ AUDIO MODALITY dùng chung (quan sát thật
 *   "Alloy · PCM16 · 24kHz · Mono" - "Alloy" chỉ là voice mặc định của cơ chế
 *   chung, vô nghĩa với nhạc nhưng field vẫn cần gửi). Có ô API key RIÊNG.
 * - "google-ai-studio" (2026-09-16): lyria-3.5 (bài hát ĐẦY ĐỦ dài vài phút,
 *   có cấu trúc verse/chorus/bridge) hoặc lyria-3-clip-preview (clip 30 giây)
 *   qua Interactions API của chính Google. **DÙNG CHUNG bộ API key với mục
 *   Giọng nói (TTS)** - không có ô key riêng ở đây, đỡ người dùng phải dán
 *   lại đúng key Google AI Studio 2 lần ở 2 chỗ.
 *
 * `form` nhận CẢ khối TTS (component cha truyền `AgentDetailForm` - hợp
 * chung mọi mục) để đọc trạng thái key TTS đang gõ/đã lưu cho nhánh dùng
 * chung, không cần thêm state riêng.
 *
 * Bật/tắt tool nằm ở mục "Công cụ" bên dưới (create_music).
 */
export function AgentMusicSection({
  form,
  onChange,
  agentId,
}: {
  form: AgentMusicForm & Pick<AgentTtsForm, "ttsApiKey" | "hasTtsApiKey" | "ttsApiKeyMaskedList">;
  onChange: (patch: Partial<AgentMusicForm>) => void;
  /** id agent đã lưu (màn Sửa) - để test lấy key đã lưu khi ô key để trống */
  agentId?: string;
}) {
  const [testing, setTesting] = useState(false);
  const [ketQua, setKetQua] = useState<{ tone: "green" | "red" | "blue"; text: string } | null>(null);

  const laGoogle = form.musicProvider === "google-ai-studio";
  // google-ai-studio: key ĐANG GÕ ở mục TTS (chưa lưu) được ưu tiên trước, vì
  // đây là cùng 1 ô input người dùng vừa gõ trong cùng lượt sửa - sau đó mới
  // tới key TTS ĐÃ LƯU trên agent.
  const coKey = laGoogle ? form.ttsApiKey.trim() !== "" || form.hasTtsApiKey : form.musicApiKey.trim() !== "" || form.hasMusicApiKey;
  const coTheTest = laGoogle ? coKey : form.musicModel.trim() !== "" && coKey;

  function doiProvider(musicProvider: string) {
    onChange({ musicProvider });
    setKetQua(null);
  }

  async function testTao() {
    if (!coTheTest || testing) return;
    setTesting(true);
    setKetQua({
      tone: "blue",
      text: laGoogle
        ? "Đang tạo thử 1 đoạn nhạc bằng Google AI Studio, có thể mất khoảng 1-2 phút..."
        : "Đang tạo thử 1 đoạn nhạc, mất khoảng 40-60 giây và tính phí ~$0,08...",
    });
    try {
      const res = await api.agentsAdmin.testMusic({
        musicProvider: form.musicProvider,
        musicModel: form.musicModel.trim() || undefined,
        musicVoice: form.musicVoice.trim() || undefined,
        musicFormat: form.musicFormat || undefined,
        musicApiKey: (laGoogle ? form.ttsApiKey.trim() : form.musicApiKey.trim()) || undefined,
        agentId,
      });
      setKetQua({ tone: "green", text: `Tạo nhạc OK - nhận về audio ${res.kb ?? "?"} KB (.${res.ext ?? form.musicFormat})` });
    } catch (err) {
      setKetQua({ tone: "red", text: `Tạo nhạc lỗi: ${err instanceof ApiError ? err.message : "không gọi được"}` });
    } finally {
      setTesting(false);
    }
  }

  return (
    <AgentFormSection
      title="Tạo nhạc"
      hint="Sáng tác bài hát bằng AI RIÊNG cho agent này (công cụ create_music). Bật/tắt công cụ ở mục Công cụ bên dưới."
    >
      <AgentFormRow>
        <AgentFormField ngang label="Nhà cung cấp" htmlFor="ag-music-provider">
          <SelectMenu
            id="ag-music-provider"
            size="md"
            value={form.musicProvider}
            options={[
              { value: "openrouter", label: "OpenRouter (google/lyria-3-pro-preview)" },
              { value: "google-ai-studio", label: "Google AI Studio (Lyria 3.5 / Lyria 3 Clip)" },
            ]}
            onChange={doiProvider}
          />
        </AgentFormField>
      </AgentFormRow>

      <AgentFormRow>
        <AgentFormField
          ngang={laGoogle}
          label="Model"
          htmlFor="ag-music-model"
          hint={
            laGoogle
              ? "Lyria 3.5 sinh bài hát ĐẦY ĐỦ dài vài phút, có thể tự viết lời/cấu trúc verse-chorus-bridge - mô tả càng chi tiết (thể loại, không khí, mốc thời gian) càng đúng ý. Lyria 3 Clip chỉ ra đoạn ngắn 30 giây, hợp thử nhanh."
              : "Tên model trên OpenRouter. Để trống = google/lyria-3-pro-preview."
          }
        >
          {laGoogle ? (
            <div className="w-full">
              <SelectMenu
                id="ag-music-model"
                size="md"
                value={form.musicModel || "lyria-3.5"}
                options={GOOGLE_MUSIC_MODELS}
                onChange={(v) => onChange({ musicModel: v })}
              />
            </div>
          ) : (
            <input
              id="ag-music-model"
              className="gc-input w-full"
              value={form.musicModel}
              onChange={(e) => onChange({ musicModel: e.target.value })}
              placeholder="google/lyria-3-pro-preview"
            />
          )}
        </AgentFormField>
      </AgentFormRow>

      {!laGoogle && (
        <AgentFormRow>
          <AgentFormField
            label="Voice"
            htmlFor="ag-music-voice"
            hint='Không ảnh hưởng nội dung nhạc - chỉ là field kỹ thuật của cơ chế audio dùng chung. Để trống = client tự dùng "alloy".'
          >
            <input
              id="ag-music-voice"
              className="gc-input w-full"
              value={form.musicVoice}
              onChange={(e) => onChange({ musicVoice: e.target.value })}
              placeholder="để trống = alloy"
            />
          </AgentFormField>
        </AgentFormRow>
      )}

      {!laGoogle && (
        <AgentFormRow>
          <AgentFormField
            ngang
            label="Định dạng"
            htmlFor="ag-music-format"
            hint="Nếu file không phát được trên Zalo, đổi định dạng khác rồi thử lại."
          >
            <div className="w-full">
              <SelectMenu
                id="ag-music-format"
                size="md"
                value={form.musicFormat}
                options={MUSIC_FORMATS}
                onChange={(v) => onChange({ musicFormat: v })}
              />
            </div>
          </AgentFormField>
        </AgentFormRow>
      )}

      <AgentFormRow>
        {laGoogle ? (
          <AgentFormField
            label="API key"
            hint="Nhánh này DÙNG CHUNG bộ API key với mục Giọng nói (TTS) ở trên - không cần nhập lại ở đây. Vào mục Giọng nói (TTS), chọn nhà cung cấp Google AI Studio rồi dán key tại đó (nhiều key/xoay vòng đều dùng chung cho cả TTS lẫn nhạc)."
          >
            <div className="rounded-lg border border-line bg-tile p-2.5 text-[13px] leading-[1.6] text-ink-soft">
              {form.hasTtsApiKey || form.ttsApiKey.trim() !== "" ? (
                <span>
                  Đã có key TTS {form.hasTtsApiKey ? `(đang lưu ${form.ttsApiKeyMaskedList.length} key)` : "(đang gõ, chưa lưu)"}{" "}
                  - dùng luôn cho tạo nhạc, không cần cấu hình thêm.
                </span>
              ) : (
                <span>Chưa có key TTS nào. Cuộn lên mục "Giọng nói (TTS)", chọn Google AI Studio rồi dán API key vào đó.</span>
              )}
            </div>
          </AgentFormField>
        ) : (
          <AgentFormField
            label="API key OpenRouter"
            htmlFor="ag-music-key"
            hint={
              form.hasMusicApiKey
                ? `Hiện tại: ${form.musicApiKeyMasked}. Để trống nghĩa là giữ nguyên key này.`
                : "Lấy tại openrouter.ai > Keys. Bắt buộc phải có thì công cụ tạo nhạc mới dùng được."
            }
          >
            <SecretInput
              id="ag-music-key"
              value={form.musicApiKey}
              onChange={(musicApiKey) => onChange({ musicApiKey })}
              placeholder={form.hasMusicApiKey ? "Bỏ trống để giữ key hiện tại" : "Dán API key OpenRouter của agent này"}
            />
          </AgentFormField>
        )}
      </AgentFormRow>

      <AgentFormRow>
        <AgentFormField
          label="Test tạo nhạc"
          hint={
            laGoogle
              ? "Tạo THẬT 1 đoạn nhạc bằng đúng cấu hình đang gõ (chưa cần Lưu), dùng key TTS ở trên. Không gửi lên Zalo."
              : "Tạo THẬT 1 đoạn nhạc bằng đúng cấu hình đang gõ (chưa cần Lưu) - tốn khoảng 40-60 giây và tính phí như một lần tạo bình thường (~$0,08). Không gửi lên Zalo."
          }
        >
          <div className="space-y-2">
            <button
              type="button"
              onClick={testTao}
              disabled={!coTheTest || testing}
              title={coTheTest ? undefined : laGoogle ? "Cần API key TTS (Google AI Studio)" : "Cần Model + API key OpenRouter"}
              className="rounded-lg border border-line bg-surface px-4 py-2 text-[14px] font-medium text-ink hover:bg-tile disabled:opacity-50"
            >
              {testing ? "Đang tạo..." : "Test tạo nhạc"}
            </button>
            {ketQua && (
              <p
                className={`text-[13px] leading-[1.6] ${
                  ketQua.tone === "green"
                    ? "text-emerald-600 dark:text-emerald-400"
                    : ketQua.tone === "blue"
                      ? "text-sky-600 dark:text-sky-400"
                      : "text-red-600 dark:text-red-400"
                }`}
              >
                {ketQua.text}
              </p>
            )}
          </div>
        </AgentFormField>
      </AgentFormRow>
    </AgentFormSection>
  );
}
