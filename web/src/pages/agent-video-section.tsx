import { useState } from "react";
import { api, ApiError } from "../dashboard-api-client";
import { SecretInput } from "../shared/secret-input";
import { AgentFormField, AgentFormRow, AgentFormSection } from "./agent-form-field";

export type AgentVideoForm = {
  /** OpenRouter, mặc định "bytedance/seedance-2.0-mini" nếu để trống */
  videoModel: string;
  /** Plaintext đang gõ; "" = giữ nguyên key đang lưu */
  videoApiKey: string;
  hasVideoApiKey: boolean;
  videoApiKeyMasked: string;
};

/**
 * Nhóm "Tạo video" của trang sửa agent - RIÊNG cho agent này (tool
 * create_video). Gọi bytedance/seedance-2.0-mini qua OpenRouter Video API.
 *
 * Chỉ 2 field (Model + API key) - khác hẳn TTS/Music vì tham số sáng tạo
 * (thời lượng, tỉ lệ khung hình, độ phân giải, có âm thanh không) là INPUT
 * CỦA TOOL, model tự chọn theo ngữ cảnh yêu cầu chứ không cấu hình cứng.
 *
 * BẤT ĐỒNG BỘ (submit + poll), OpenRouter không công bố mốc thời gian thật
 * nên nút Test chỉ cảnh báo chung chung "có thể mất vài phút".
 *
 * Bật/tắt tool nằm ở mục "Công cụ" bên dưới (create_video).
 */
export function AgentVideoSection({
  form,
  onChange,
  agentId,
}: {
  form: AgentVideoForm;
  onChange: (patch: Partial<AgentVideoForm>) => void;
  /** id agent đã lưu (màn Sửa) - để test lấy key đã lưu khi ô key để trống */
  agentId?: string;
}) {
  const [testing, setTesting] = useState(false);
  const [ketQua, setKetQua] = useState<{ tone: "green" | "red" | "blue"; text: string } | null>(null);

  const coKey = form.videoApiKey.trim() !== "" || form.hasVideoApiKey;
  const coTheTest = form.videoModel.trim() !== "" && coKey;

  async function testTao() {
    if (!coTheTest || testing) return;
    setTesting(true);
    setKetQua({ tone: "blue", text: "Đang tạo thử 1 video ngắn, có thể mất vài phút và tính phí thật..." });
    try {
      const res = await api.agentsAdmin.testVideo({
        videoModel: form.videoModel.trim() || undefined,
        videoApiKey: form.videoApiKey.trim() || undefined,
        agentId,
      });
      setKetQua({ tone: "green", text: `Tạo video OK - nhận về file ${res.kb ?? "?"} KB (.${res.ext ?? "mp4"})` });
    } catch (err) {
      setKetQua({ tone: "red", text: `Tạo video lỗi: ${err instanceof ApiError ? err.message : "không gọi được"}` });
    } finally {
      setTesting(false);
    }
  }

  return (
    <AgentFormSection
      title="Tạo video"
      hint="Tạo video ngắn bằng AI (bytedance/seedance-2.0-mini qua OpenRouter) RIÊNG cho agent này (công cụ create_video). Bật/tắt công cụ ở mục Công cụ bên dưới."
    >
      <AgentFormRow>
        <AgentFormField
          label="Model"
          htmlFor="ag-video-model"
          hint="Tên model trên OpenRouter. Để trống = bytedance/seedance-2.0-mini."
        >
          <input
            id="ag-video-model"
            className="gc-input w-full"
            value={form.videoModel}
            onChange={(e) => onChange({ videoModel: e.target.value })}
            placeholder="bytedance/seedance-2.0-mini"
          />
        </AgentFormField>
      </AgentFormRow>

      <AgentFormRow>
        <AgentFormField
          label="API key OpenRouter"
          htmlFor="ag-video-key"
          hint={
            form.hasVideoApiKey
              ? `Hiện tại: ${form.videoApiKeyMasked}. Để trống nghĩa là giữ nguyên key này.`
              : "Lấy tại openrouter.ai > Keys. Bắt buộc phải có thì công cụ tạo video mới dùng được."
          }
        >
          <SecretInput
            id="ag-video-key"
            value={form.videoApiKey}
            onChange={(videoApiKey) => onChange({ videoApiKey })}
            placeholder={form.hasVideoApiKey ? "Bỏ trống để giữ key hiện tại" : "Dán API key OpenRouter của agent này"}
          />
        </AgentFormField>
      </AgentFormRow>

      <AgentFormRow>
        <AgentFormField
          label="Test tạo video"
          hint="Tạo THẬT 1 video ngắn bằng đúng cấu hình đang gõ (chưa cần Lưu) - có thể mất vài phút và tính phí thật. Không gửi lên Zalo."
        >
          <div className="space-y-2">
            <button
              type="button"
              onClick={testTao}
              disabled={!coTheTest || testing}
              title={coTheTest ? undefined : "Cần Model + API key OpenRouter"}
              className="rounded-lg border border-line bg-surface px-4 py-2 text-[14px] font-medium text-ink hover:bg-tile disabled:opacity-50"
            >
              {testing ? "Đang tạo..." : "Test tạo video"}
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
