import { useState } from "react";
import { api, ApiError } from "../dashboard-api-client";
import { useConfirmDialog } from "../shared/confirm-dialog";
import { SecretTextarea } from "../shared/secret-textarea";
import { SelectMenu } from "../shared/select-menu";
import { AgentFormField, AgentFormRow, AgentFormSection } from "./agent-form-field";

export type AgentTtsForm = {
  /** "openai-compatible" | "elevenlabs" | "vbee" | "google-ai-studio" */
  ttsProvider: string;
  ttsBaseUrl: string;
  ttsModel: string;
  ttsVoice: string;
  ttsFormat: string;
  /** Plaintext đang gõ - key MỚI cần THÊM vào danh sách đang lưu, KHÔNG PHẢI
   * toàn bộ danh sách. "" = không thêm gì. */
  ttsApiKey: string;
  hasTtsApiKey: boolean;
  ttsApiKeyMasked: string;
  /** Che TỪNG key riêng đang lưu (mỗi dòng 1 key) - hiện để người dùng kiểm
   * lại đã có mấy key, tránh dán trùng. */
  ttsApiKeyMaskedList: string[];
  /** Chỉ dùng cho vbee - header "App-Id" bắt buộc đi kèm access_token */
  ttsVbeeAppId: string;
};

const OPENAI_FORMATS: { value: string; label: string }[] = [
  { value: "mp3", label: "mp3 (phổ biến nhất)" },
  { value: "aac", label: "aac / m4a (gần voice Zalo nhất)" },
  { value: "opus", label: "opus" },
  { value: "wav", label: "wav (nặng)" },
  { value: "flac", label: "flac" },
];

const ELEVENLABS_FORMATS: { value: string; label: string }[] = [
  { value: "mp3_44100_128", label: "mp3_44100_128 (phổ biến nhất)" },
  { value: "opus_48000_64", label: "opus_48000_64" },
  { value: "wav_48000", label: "wav_48000 (nặng, gần voice Zalo nhất)" },
  { value: "pcm_16000", label: "pcm_16000 (thô, ít dùng)" },
];

const VBEE_FORMATS: { value: string; label: string }[] = [
  { value: "mp3", label: "mp3 (mặc định)" },
  { value: "wav", label: "wav (nặng, gần voice Zalo nhất)" },
];

/**
 * 5 giọng Multilingual của Edge TTS (đọc tốt cả tiếng Việt lẫn tiếng Anh) -
 * chọn theo yêu cầu người dùng từ Azure Speech Voice Gallery
 * (speech.microsoft.com/portal/voicegallery). Chỉ áp dụng cho openai-compatible
 * (Edge TTS qua 9router) - giọng NHÉT vào field `model`, không dùng field
 * `voice` riêng (xem comment ở `tts-client.ts`). Đây là preset TIỆN LỢI, không
 * phải danh sách đóng - Model bên dưới vẫn gõ tay tự do được cho voice khác.
 */
const EDGE_TTS_MULTILINGUAL_PRESETS: { value: string; label: string }[] = [
  { value: "edge-tts/en-US-BrianMultilingualNeural", label: "Brian - Multilingual (nam)" },
  { value: "edge-tts/en-US-EmmaMultilingualNeural", label: "Emma - Multilingual (nữ)" },
  { value: "edge-tts/en-US-AvaMultilingualNeural", label: "Ava - Multilingual (nữ)" },
  { value: "edge-tts/en-US-AndrewMultilingualNeural", label: "Andrew - Multilingual (nam)" },
  { value: "edge-tts/en-GB-AdaMultilingualNeural", label: "Ada - Multilingual (nữ, Anh-Anh)" },
];

/** Định dạng mặc định hợp lý khi đổi qua lại giữa các provider - format của bên
 * này gửi cho bên kia là vô nghĩa (vd "mp3_44100_128" của ElevenLabs cho Vbee) */
function dinhDangMacDinh(provider: string): string {
  if (provider === "elevenlabs") return "mp3_44100_128";
  return "mp3";
}

/**
 * Nhóm "Giọng nói (TTS)" của trang sửa agent - RIÊNG cho agent này (tool
 * create_voice). Mỗi "nhân sự" một giọng riêng.
 *
 * 4 nhà cung cấp KHÁC HẲN hình dạng, không dùng chung field theo cùng ý nghĩa:
 * - openai-compatible: cần Base URL + Model, Giọng tùy chọn (có thể nằm trong Model).
 * - elevenlabs: Base URL cố định (ẩn đi), Model là model_id (có mặc định), Giọng
 *   là voice_id BẮT BUỘC - lấy từ Voice Library trong tài khoản ElevenLabs của bạn.
 * - vbee: Base URL + Model đều ẩn (không dùng), Giọng là voiceCode BẮT BUỘC, có
 *   thêm ô App-Id riêng (BẮT BUỘC). API BẤT ĐỒNG BỘ - submit rồi bot tự poll lấy
 *   audio, nên "Test giọng" có thể mất vài chục giây.
 * - google-ai-studio (Gemini TTS): Base URL ẩn (domain cố định của Google),
 *   Model BẮT BUỘC (vd gemini-2.5-flash-preview-tts), Giọng là 1 trong 30 tên
 *   giọng dựng sẵn - KHÔNG BẮT BUỘC, để trống thì bot tự dùng "Kore". Không có
 *   ô Định dạng - Gemini tự chọn định dạng trả về, bot tự nhận diện.
 *
 * Bật/tắt tool nằm ở mục "Công cụ" bên dưới (create_voice).
 */
export function AgentTtsSection({
  form,
  onChange,
  agentId,
}: {
  form: AgentTtsForm;
  onChange: (patch: Partial<AgentTtsForm>) => void;
  /** id agent đã lưu (màn Sửa) - để test lấy key đã lưu khi ô key để trống */
  agentId?: string;
}) {
  const [testing, setTesting] = useState(false);
  const [ketQua, setKetQua] = useState<{ tone: "green" | "red" | "blue"; text: string } | null>(null);
  const [dangXoaHetKey, setDangXoaHetKey] = useState(false);
  const { confirm, confirmDialog } = useConfirmDialog();

  const laElevenLabs = form.ttsProvider === "elevenlabs";
  const laVbee = form.ttsProvider === "vbee";
  const laGoogle = form.ttsProvider === "google-ai-studio";
  const coKey = form.ttsApiKey.trim() !== "" || form.hasTtsApiKey;
  const coTheTest = laVbee
    ? form.ttsVoice.trim() !== "" && form.ttsVbeeAppId.trim() !== "" && coKey
    : laElevenLabs
      ? form.ttsVoice.trim() !== "" && coKey
      : laGoogle
        ? form.ttsModel.trim() !== "" && coKey
        : form.ttsBaseUrl.trim() !== "" && form.ttsModel.trim() !== "" && coKey;

  function doiProvider(ttsProvider: string) {
    onChange({ ttsProvider, ttsFormat: dinhDangMacDinh(ttsProvider) });
    setKetQua(null);
  }

  // Edge TTS nhét giọng vào model, không dùng field voice riêng - chọn preset
  // thì xóa luôn ttsVoice cũ (nếu agent trước đó đổi qua từ provider khác)
  function chonGiongNhanh(ttsModel: string) {
    onChange({ ttsModel, ttsVoice: "" });
  }

  async function testGiong() {
    if (!coTheTest || testing) return;
    setTesting(true);
    setKetQua({
      tone: "blue",
      text: laVbee ? "Đang sinh thử 1 câu audio (Vbee bất đồng bộ, có thể mất vài chục giây)..." : "Đang sinh thử 1 câu audio...",
    });
    try {
      const res = await api.agentsAdmin.testTts({
        ttsProvider: form.ttsProvider,
        ttsBaseUrl: form.ttsBaseUrl.trim() || undefined,
        ttsModel: form.ttsModel.trim() || undefined,
        ttsVoice: form.ttsVoice.trim() || undefined,
        ttsFormat: form.ttsFormat || undefined,
        ttsApiKey: form.ttsApiKey.trim() || undefined,
        ttsVbeeAppId: form.ttsVbeeAppId.trim() || undefined,
        agentId,
      });
      setKetQua({ tone: "green", text: `TTS OK - nhận về audio ${res.kb ?? "?"} KB (.${res.ext ?? form.ttsFormat})` });
    } catch (err) {
      setKetQua({ tone: "red", text: `TTS lỗi: ${err instanceof ApiError ? err.message : "không gọi được"}` });
    } finally {
      setTesting(false);
    }
  }

  /**
   * Xóa SẠCH toàn bộ danh sách key TTS - hành động RIÊNG, gọi API ngay lập
   * tức (không đợi nút Lưu chung của cả trang) vì đây là thao tác không hoàn
   * tác được, cùng nếp "Xóa key Brave/Tavily/Exa/Linkup" của modal chuỗi
   * nguồn web_search. Cần `agentId` (chỉ có ở màn Sửa) vì phải PATCH đúng
   * agent đã lưu.
   */
  async function xoaHetKeyTts() {
    if (!agentId || dangXoaHetKey) return;
    const ok = await confirm({
      title: "Xóa toàn bộ key TTS?",
      message: `Sẽ xóa sạch cả ${form.ttsApiKeyMaskedList.length} key đang lưu, không thể hoàn tác - phải dán lại từ đầu nếu cần dùng lại.`,
    });
    if (!ok) return;
    setDangXoaHetKey(true);
    try {
      const res = await api.agentsAdmin.update(agentId, { ttsApiKeyClearAll: true });
      onChange({
        hasTtsApiKey: res.agent.hasTtsApiKey,
        ttsApiKeyMasked: res.agent.ttsApiKeyMasked,
        ttsApiKeyMaskedList: res.agent.ttsApiKeyMaskedList,
      });
      setKetQua(null);
    } catch (err) {
      setKetQua({ tone: "red", text: `Xóa key thất bại: ${err instanceof ApiError ? err.message : "không gọi được"}` });
    } finally {
      setDangXoaHetKey(false);
    }
  }

  return (
    <>
    <AgentFormSection
      title="Giọng nói (TTS)"
      hint="Cấu hình chuyển văn bản thành voice RIÊNG cho agent này (công cụ create_voice). Bật/tắt công cụ ở mục Công cụ bên dưới."
    >
      <AgentFormRow>
        <AgentFormField ngang label="Nhà cung cấp" htmlFor="ag-tts-provider">
          <SelectMenu
            id="ag-tts-provider"
            size="md"
            value={form.ttsProvider}
            options={[
              { value: "openai-compatible", label: "OpenAI-compatible (9router...)" },
              { value: "elevenlabs", label: "ElevenLabs (gọi thẳng)" },
              { value: "vbee", label: "Vbee (gọi thẳng, bất đồng bộ)" },
              { value: "google-ai-studio", label: "Google AI Studio (Gemini TTS)" },
            ]}
            onChange={doiProvider}
          />
        </AgentFormField>
      </AgentFormRow>

      {!laElevenLabs && !laVbee && !laGoogle && (
        <AgentFormRow>
          <AgentFormField label="Base URL" htmlFor="ag-tts-base" hint="Phần gốc, bot tự nối /v1/audio/speech. Vd 9router của bạn.">
            <input
              id="ag-tts-base"
              className="gc-input w-full"
              value={form.ttsBaseUrl}
              onChange={(e) => onChange({ ttsBaseUrl: e.target.value })}
              placeholder="https://api.example.com"
            />
          </AgentFormField>
        </AgentFormRow>
      )}

      {!laElevenLabs && !laVbee && !laGoogle && (
        <AgentFormRow>
          <AgentFormField
            ngang
            label="Giọng nhanh (Edge TTS Multilingual)"
            htmlFor="ag-tts-quick-voice"
            hint="Chọn 1 trong 5 giọng multilingual (đọc tốt cả tiếng Việt lẫn tiếng Anh) - tự điền đúng vào ô Model bên dưới."
          >
            <div className="w-full">
              <SelectMenu
                id="ag-tts-quick-voice"
                size="md"
                value={form.ttsModel}
                options={EDGE_TTS_MULTILINGUAL_PRESETS}
                onChange={chonGiongNhanh}
                placeholder="Giọng tùy chỉnh (gõ tay ở ô Model)"
              />
            </div>
          </AgentFormField>
        </AgentFormRow>
      )}

      {!laVbee && (
        <AgentFormRow>
          <AgentFormField
            label="Model"
            htmlFor="ag-tts-model"
            hint={
              laElevenLabs
                ? "model_id của ElevenLabs. Để trống = eleven_multilingual_v2 (mặc định, đọc đa ngôn ngữ tốt kể cả tiếng Việt)."
                : laGoogle
                  ? "BẮT BUỘC. Tên model TTS của Gemini, vd gemini-2.5-flash-preview-tts hoặc gemini-2.5-pro-preview-tts."
                  : "OpenAI: tts-1 / gpt-4o-mini-tts. Edge TTS (9router): giọng nằm TRONG model - chọn nhanh ở ô phía trên, hoặc tự gõ dạng edge-tts/<tên-giọng-Azure>."
            }
          >
            <input
              id="ag-tts-model"
              className="gc-input w-full"
              value={form.ttsModel}
              onChange={(e) => onChange({ ttsModel: e.target.value })}
              placeholder={
                laElevenLabs
                  ? "để trống = eleven_multilingual_v2"
                  : laGoogle
                    ? "vd: gemini-2.5-flash-preview-tts"
                    : "vd: tts-1  hoặc  edge-tts/en-US-EmmaMultilingualNeural"
              }
            />
          </AgentFormField>
        </AgentFormRow>
      )}

      <AgentFormRow>
        <AgentFormField
          label={laElevenLabs ? "Giọng (voice_id)" : laVbee ? "Giọng (voiceCode)" : "Giọng (voice)"}
          htmlFor="ag-tts-voice"
          hint={
            laElevenLabs
              ? "BẮT BUỘC. Vào ElevenLabs > Voice Library, chọn giọng Adam (hoặc giọng khác), bấm copy Voice ID rồi dán vào đây - mỗi tài khoản ElevenLabs có thể khác nhau, không đoán trước được."
              : laVbee
                ? "BẮT BUỘC. Vào studio.vbee.vn xem danh sách giọng, copy đúng mã voiceCode (vd hn_female_ngochuyen_full_48k-fhg)."
                : laGoogle
                  ? "Tùy chọn, để trống = \"Kore\". Một trong 30 giọng dựng sẵn: Zephyr, Puck, Charon, Kore, Fenrir, Leda, Orus, Aoede, Callirrhoe, Autonoe, Enceladus, Iapetus, Umbriel, Algieba, Despina, Erinome, Algenib, Rasalgethi, Laomedeia, Achernar, Alnilam, Schedar, Gacrux, Pulcherrima, Achird, Zubenelgenubi, Vindemiatrix, Sadachbia, Sadaltager, Sulafat."
                  : "OpenAI: điền tên giọng (alloy, nova, shimmer, onyx...). Edge TTS: ĐỂ TRỐNG - giọng đã nằm trong Model ở trên."
          }
        >
          <input
            id="ag-tts-voice"
            className="gc-input w-full"
            value={form.ttsVoice}
            onChange={(e) => onChange({ ttsVoice: e.target.value })}
            placeholder={
              laElevenLabs
                ? "vd: pNInz6obpgDQGcFmaJgB (copy từ Voice Library)"
                : laVbee
                  ? "vd: hn_female_ngochuyen_full_48k-fhg"
                  : laGoogle
                    ? "Kore (mặc định nếu để trống)"
                    : "alloy (để trống nếu dùng Edge TTS)"
            }
          />
        </AgentFormField>
      </AgentFormRow>

      {laVbee && (
        <AgentFormRow>
          <AgentFormField
            label="App-Id"
            htmlFor="ag-tts-vbee-app-id"
            hint="BẮT BUỘC. ID ứng dụng bạn tạo trên studio.vbee.vn - đi kèm access_token trong header App-Id."
          >
            <input
              id="ag-tts-vbee-app-id"
              className="gc-input w-full"
              value={form.ttsVbeeAppId}
              onChange={(e) => onChange({ ttsVbeeAppId: e.target.value })}
              placeholder="App-Id của ứng dụng Vbee"
            />
          </AgentFormField>
        </AgentFormRow>
      )}

      {!laGoogle && (
        <AgentFormRow>
          <AgentFormField
            ngang
            label="Định dạng"
            htmlFor="ag-tts-format"
            hint="Nếu voice không phát được trên Zalo, đổi định dạng khác rồi thử lại."
          >
            <div className="w-full">
              <SelectMenu
                id="ag-tts-format"
                size="md"
                value={form.ttsFormat}
                options={laElevenLabs ? ELEVENLABS_FORMATS : laVbee ? VBEE_FORMATS : OPENAI_FORMATS}
                onChange={(v) => onChange({ ttsFormat: v })}
              />
            </div>
          </AgentFormField>
        </AgentFormRow>
      )}

      <AgentFormRow>
        <AgentFormField
          label="API key TTS"
          htmlFor="ag-tts-key"
          hint={
            (laElevenLabs
              ? "Lấy tại elevenlabs.io > Profile > API Keys."
              : laVbee
                ? "access_token lấy tại studio.vbee.vn - dùng làm header Authorization: Bearer."
                : laGoogle
                  ? "Lấy tại aistudio.google.com > Get API key."
                  : "Bắt buộc phải có thì công cụ tạo voice mới dùng được.") +
            " Dán ĐƯỢC NHIỀU key, mỗi dòng một key - hết hạn mức/bị từ chối ở key nào thì bot tự chuyển sang key kế tiếp, không gián đoạn."
          }
        >
          {form.hasTtsApiKey && form.ttsApiKeyMaskedList.length > 0 && (
            <div className="mb-2 rounded-lg border border-line bg-tile p-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[12px] font-medium text-ink-soft">
                  Đã lưu {form.ttsApiKeyMaskedList.length} key
                  {form.ttsApiKeyMaskedList.length > 1 ? " - bot tự xoay vòng khi 1 key hỏng" : ""}:
                </p>
                {agentId && (
                  <button
                    type="button"
                    onClick={xoaHetKeyTts}
                    disabled={dangXoaHetKey}
                    className="shrink-0 text-[12px] font-medium text-red-600 hover:underline disabled:opacity-50 dark:text-red-400"
                  >
                    {dangXoaHetKey ? "Đang xóa..." : "Xóa toàn bộ"}
                  </button>
                )}
              </div>
              <ol className="mt-1.5 space-y-0.5 font-mono text-[12px] text-ink-soft">
                {form.ttsApiKeyMaskedList.map((k, i) => (
                  <li key={i}>
                    {i + 1}. {k}
                  </li>
                ))}
              </ol>
            </div>
          )}
          <SecretTextarea
            id="ag-tts-key"
            value={form.ttsApiKey}
            onChange={(ttsApiKey) => onChange({ ttsApiKey })}
            placeholder={
              form.hasTtsApiKey
                ? "Dán thêm key mới ở đây rồi bấm Lưu - key đã lưu ở trên KHÔNG bị mất, key mới được CỘNG THÊM vào danh sách"
                : "Dán 1 key mỗi dòng - key kế tiếp tự dùng khi key trước hết hạn mức"
            }
          />
          {form.hasTtsApiKey && (
            <p className="mt-1.5 text-[12px] leading-[1.6] text-ink-soft">
              Ô này chỉ để THÊM key mới - bấm Lưu ở cuối trang sẽ cộng key vừa dán vào danh sách đã lưu, không thay
              thế. Trùng với key đã có thì tự bỏ, không lưu lặp.
            </p>
          )}
        </AgentFormField>
      </AgentFormRow>

      <AgentFormRow>
        <AgentFormField
          label="Test giọng"
          hint={
            laVbee
              ? "Sinh thử 1 câu audio bằng đúng cấu hình đang gõ (chưa cần Lưu). Vbee bất đồng bộ nên có thể mất vài chục giây - không gửi lên Zalo."
              : "Sinh thử 1 câu audio bằng đúng cấu hình đang gõ (chưa cần Lưu). Chỉ báo nhận được bao nhiêu KB - không gửi lên Zalo."
          }
        >
          <div className="space-y-2">
            <button
              type="button"
              onClick={testGiong}
              disabled={!coTheTest || testing}
              title={
                coTheTest
                  ? undefined
                  : laElevenLabs
                    ? "Cần Giọng (voice_id) + API key TTS"
                    : laVbee
                      ? "Cần Giọng (voiceCode) + App-Id + API key TTS"
                      : laGoogle
                        ? "Cần Model + API key TTS"
                        : "Cần Base URL + Model + API key TTS"
              }
              className="rounded-lg border border-line bg-surface px-4 py-2 text-[14px] font-medium text-ink hover:bg-tile disabled:opacity-50"
            >
              {testing ? "Đang test..." : "Test giọng"}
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
    {confirmDialog}
    </>
  );
}
