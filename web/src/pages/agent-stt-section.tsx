import { useRef, useState } from "react";
import { api, ApiError } from "../dashboard-api-client";
import { SecretInput } from "../shared/secret-input";
import { ToggleKnob } from "../shared/ui-bits";
import { AgentFormField, AgentFormRow, AgentFormSection } from "./agent-form-field";

export type AgentSttForm = {
  sttBaseUrl: string;
  sttModel: string;
  /** Plaintext đang gõ; "" = giữ nguyên key đang lưu */
  sttApiKey: string;
  hasSttApiKey: boolean;
  sttApiKeyMasked: string;
  /** Nút gạt RIÊNG - tắt thì KHÔNG xoá base URL/model/key đã lưu, chỉ tạm ngưng */
  sttEnabled: boolean;
};

/** Tự dừng ghi sau ngần này nếu người dùng quên thả - câu test chỉ cần vài giây */
const AUTO_STOP_MS = 15_000;

/** Đuôi file gợi ý từ mimeType thật của MediaRecorder (khác nhau tuỳ trình duyệt) */
function duoiTuMime(mime: string): string {
  if (mime.includes("mp4")) return "mp4";
  if (mime.includes("ogg")) return "ogg";
  return "webm";
}

/**
 * Nhóm "Giọng nói đến (STT)" của trang sửa agent - RIÊNG cho agent này. Khác
 * mục TTS: đây KHÔNG phải công cụ agent tự gọi, mà là bước bot tự phiên âm
 * tin nhắn THOẠI người dùng gửi tới thành chữ trước khi xử lý - KHÔNG nằm ở
 * trang Công cụ (không phải tool để agent bật/tắt) mà có nút gạt RIÊNG ngay
 * trên tiêu đề nhóm này: tắt thì KHÔNG xoá base URL/model/key đã lưu, chỉ tạm
 * ngưng phiên âm - đổi ý bật lại không phải nhập lại cấu hình.
 *
 * Chỉ 1 nhà cung cấp openai-compatible (POST {baseUrl}/v1/audio/transcriptions,
 * vd 9router) nên không có ô chọn Nhà cung cấp như TTS.
 *
 * Nút Test GHI ÂM THẬT qua micro trình duyệt (MediaRecorder) rồi gửi lên
 * `/api/agents/test-stt` - khác TTS (chỉ cần gõ 1 câu chữ có sẵn để test),
 * STT cần audio THẬT mới có ý nghĩa, không tự bịa được.
 */
export function AgentSttSection({
  form,
  onChange,
  agentId,
}: {
  form: AgentSttForm;
  onChange: (patch: Partial<AgentSttForm>) => void;
  /** id agent đã lưu (màn Sửa) - để test lấy key đã lưu khi ô key để trống */
  agentId?: string;
}) {
  const [trangThai, setTrangThai] = useState<"idle" | "recording" | "sending">("idle");
  const [ketQua, setKetQua] = useState<{ tone: "green" | "red" | "blue"; text: string } | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const autoStopRef = useRef<number | null>(null);

  const coKey = form.sttApiKey.trim() !== "" || form.hasSttApiKey;
  const coTheTest = form.sttBaseUrl.trim() !== "" && form.sttModel.trim() !== "" && coKey;

  function dungStream() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }

  async function guiDiPhienAm() {
    setTrangThai("sending");
    setKetQua({ tone: "blue", text: "Đang gửi đi phiên âm..." });
    const mime = recorderRef.current?.mimeType || "audio/webm";
    const blob = new Blob(chunksRef.current, { type: mime });
    if (blob.size === 0) {
      setKetQua({ tone: "red", text: "Không ghi được âm thanh nào - giữ nút lâu hơn rồi thử lại." });
      setTrangThai("idle");
      return;
    }
    try {
      const payload = new FormData();
      payload.append("audio", blob, `test-stt.${duoiTuMime(mime)}`);
      payload.append("sttBaseUrl", form.sttBaseUrl.trim());
      payload.append("sttModel", form.sttModel.trim());
      if (form.sttApiKey.trim()) payload.append("sttApiKey", form.sttApiKey.trim());
      if (agentId) payload.append("agentId", agentId);

      const res = await api.agentsAdmin.testStt(payload);
      setKetQua(
        res.text && res.text.trim()
          ? { tone: "green", text: `STT OK - nghe được: "${res.text.trim()}"` }
          : { tone: "red", text: "STT chạy được nhưng không nghe rõ nội dung - thử nói rõ hơn." },
      );
    } catch (err) {
      setKetQua({ tone: "red", text: `STT lỗi: ${err instanceof ApiError ? err.message : "không gọi được"}` });
    } finally {
      setTrangThai("idle");
    }
  }

  async function batDauGhi() {
    if (trangThai !== "idle" || !coTheTest) return;
    setKetQua(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        dungStream();
        void guiDiPhienAm();
      };
      recorderRef.current = recorder;
      recorder.start();
      setTrangThai("recording");
      setKetQua({ tone: "blue", text: "Đang ghi âm... thả nút để gửi." });
      autoStopRef.current = window.setTimeout(dungGhi, AUTO_STOP_MS);
    } catch {
      setKetQua({ tone: "red", text: "Không xin được quyền micro - kiểm tra trình duyệt đã cho phép chưa." });
    }
  }

  function dungGhi() {
    if (autoStopRef.current !== null) {
      window.clearTimeout(autoStopRef.current);
      autoStopRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop(); // onstop tự lo dungStream() + gửi đi
    }
  }

  return (
    <AgentFormSection
      title="Giọng nói đến (STT)"
      hint="Bot tự phiên âm tin nhắn thoại bạn gửi thành chữ trước khi xử lý. Chưa cấu hình thì tin thoại vẫn được báo (không im lặng bỏ qua)."
      aside={
        <button
          id="ag-stt-enabled"
          type="button"
          aria-label="Bật tắt phiên âm giọng nói đến"
          aria-pressed={form.sttEnabled}
          onClick={() => onChange({ sttEnabled: !form.sttEnabled })}
          className="flex shrink-0 items-center gap-2"
        >
          <span className="text-[13px] font-medium text-ink-soft">{form.sttEnabled ? "Đang bật" : "Đang tắt"}</span>
          <ToggleKnob on={form.sttEnabled} />
        </button>
      }
    >
      <AgentFormRow>
        <AgentFormField label="Base URL" htmlFor="ag-stt-base" hint="Phần gốc, bot tự nối /v1/audio/transcriptions. Vd 9router của bạn.">
          <input
            id="ag-stt-base"
            className="gc-input w-full"
            value={form.sttBaseUrl}
            onChange={(e) => onChange({ sttBaseUrl: e.target.value })}
            placeholder="https://api.example.com"
          />
        </AgentFormField>
      </AgentFormRow>

      <AgentFormRow>
        <AgentFormField label="Model" htmlFor="ag-stt-model" hint="Tên model phiên âm, vd gemini-3.5-flash qua 9router.">
          <input
            id="ag-stt-model"
            className="gc-input w-full"
            value={form.sttModel}
            onChange={(e) => onChange({ sttModel: e.target.value })}
            placeholder="vd: gemini-3.5-flash"
          />
        </AgentFormField>
      </AgentFormRow>

      <AgentFormRow>
        <AgentFormField
          label="API key STT"
          htmlFor="ag-stt-key"
          hint={
            form.hasSttApiKey
              ? `Hiện tại: ${form.sttApiKeyMasked}. Để trống nghĩa là giữ nguyên key này.`
              : "Bắt buộc phải có thì bot mới phiên âm được tin nhắn thoại."
          }
        >
          <SecretInput
            id="ag-stt-key"
            value={form.sttApiKey}
            onChange={(sttApiKey) => onChange({ sttApiKey })}
            placeholder={form.hasSttApiKey ? "Bỏ trống để giữ key hiện tại" : "Dán API key STT của agent này"}
          />
        </AgentFormField>
      </AgentFormRow>

      <AgentFormRow>
        <AgentFormField
          label="Test STT"
          hint="Bấm giữ nút, nói 1 câu ngắn, rồi thả ra - bot gửi thẳng bản ghi âm đó đi phiên âm bằng đúng cấu hình đang gõ (chưa cần Lưu), không gửi lên Zalo."
        >
          <div className="space-y-2">
            <button
              type="button"
              onMouseDown={batDauGhi}
              onMouseUp={dungGhi}
              onMouseLeave={() => trangThai === "recording" && dungGhi()}
              onTouchStart={(e) => {
                e.preventDefault();
                void batDauGhi();
              }}
              onTouchEnd={(e) => {
                e.preventDefault();
                dungGhi();
              }}
              disabled={!coTheTest || trangThai === "sending"}
              title={coTheTest ? undefined : "Cần Base URL + Model + API key STT"}
              className={`select-none rounded-lg border px-4 py-2 text-[14px] font-medium disabled:opacity-50 ${
                trangThai === "recording"
                  ? "border-red-500 bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300"
                  : "border-line bg-surface text-ink hover:bg-tile"
              }`}
            >
              {trangThai === "recording" ? "🔴 Đang ghi - thả để gửi" : trangThai === "sending" ? "Đang phiên âm..." : "🎙️ Giữ để ghi âm test"}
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
