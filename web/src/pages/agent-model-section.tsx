import { useState } from "react";
import type { LlmProviderKind, ReasoningEffort } from "../dashboard-api-client";
import { api, ApiError } from "../dashboard-api-client";
import { kiemSoBuoc, kiemTranContext } from "./agent-field-validators";
import { SecretInput } from "../shared/secret-input";
import { SelectMenu } from "../shared/select-menu";
import { AgentFormField, AgentFormRow, AgentFormSection } from "./agent-form-field";
import { BASE_URL_PRESETS, laUrlGemini, timPreset, TU_NHAP } from "./llm-base-url-presets";

export type AgentModelForm = {
  /** "" = theo Cấu hình chung */
  modelProvider: "" | LlmProviderKind;
  /** "" = theo Cấu hình chung. Chỉ gửi lên khi modelProvider khác rỗng */
  modelName: string;
  /** "" = theo Cấu hình chung (chỉ áp dụng khi modelProvider = openai-compatible) */
  modelBaseUrl: string;
  /** Plaintext đang gõ; "" = giữ nguyên key riêng đang lưu (không phải "xóa key") */
  modelApiKey: string;
  hasModelApiKey: boolean;
  modelApiKeyMasked: string;
  /** "" = theo Cấu hình chung */
  maxSteps: string;
  /** "" = theo Cấu hình chung */
  reasoningEffort: "" | ReasoningEffort;
  /** "" = theo Cấu hình chung */
  contextWindow: string;
};

const MUC_SUY_NGHI: { value: "" | ReasoningEffort; label: string }[] = [
  { value: "", label: "Theo Cấu hình chung" },
  { value: "off", label: "Tắt" },
  { value: "low", label: "Thấp" },
  { value: "medium", label: "Vừa" },
  { value: "high", label: "Cao" },
  { value: "xhigh", label: "Rất cao" },
];

/**
 * Nhóm "Model" của trang sửa agent.
 *
 * Nhà cung cấp/Model/Base URL/API key CHỈ có tác dụng đổi khác cấu hình chung
 * khi ô API key riêng có giá trị - server (`llm-provider.ts: taiCauHinhRieng`)
 * mới dùng thẳng bộ 4 giá trị này, không thì vẫn rơi về cấu hình Providers
 * chung như trước (an toàn cho agent chưa cấu hình gì ở đây).
 */
export function AgentModelSection({
  form,
  onChange,
  agentId,
}: {
  form: AgentModelForm;
  onChange: (patch: Partial<AgentModelForm>) => void;
  /** id agent đã lưu (màn Sửa) - để test lấy key đã lưu khi ô key để trống.
   * Màn Tạo không truyền (agent chưa có trong DB, phải gõ key vào ô để test). */
  agentId?: string;
}) {
  const loiSoBuoc = kiemSoBuoc(form.maxSteps);
  const loiTran = kiemTranContext(form.contextWindow);

  const [testing, setTesting] = useState(false);
  const [ketQuaTest, setKetQuaTest] = useState<{ tone: "green" | "red" | "blue"; text: string } | null>(null);

  // Chỉ test được khi đã chọn provider + nhập model, VÀ có key (ô form hoặc đã
  // lưu). Chưa chọn provider thì "test provider riêng" vô nghĩa - nút mờ đi.
  const coTheTest =
    form.modelProvider !== "" &&
    form.modelName.trim() !== "" &&
    (form.modelApiKey.trim() !== "" || form.hasModelApiKey);

  async function testKetNoi() {
    if (!coTheTest || testing) return;
    setTesting(true);
    setKetQuaTest({ tone: "blue", text: "Đang gọi thử model của agent này..." });
    try {
      const res = await api.agentsAdmin.testProvider({
        modelProvider: form.modelProvider || undefined,
        modelName: form.modelName.trim() || undefined,
        modelBaseUrl: form.modelBaseUrl.trim() || undefined,
        modelApiKey: form.modelApiKey.trim() || undefined,
        agentId,
      });
      setKetQuaTest({ tone: "green", text: `Kết nối OK - model trả lời: "${res.reply ?? "(rỗng)"}"` });
    } catch (err) {
      setKetQuaTest({
        tone: "red",
        text: `Kết nối lỗi: ${err instanceof ApiError ? err.message : "không gọi được"}`,
      });
    } finally {
      setTesting(false);
    }
  }
  return (
    <AgentFormSection
      title="Model"
      hint="Để trống mọi ô ở đây thì agent chạy đúng cấu hình chung. Muốn agent này dùng hẳn model/nhà cung cấp khác (vd model mạnh hơn cho nghiệp vụ khó) thì phải dán API key riêng - thiếu key riêng thì Nhà cung cấp/Model/Base URL bị bỏ qua, agent vẫn chạy cấu hình chung."
    >
      <AgentFormRow>
        <AgentFormField ngang label="Nhà cung cấp" htmlFor="ag-d-provider">
          <SelectMenu
            id="ag-d-provider"
            size="md"
            value={form.modelProvider}
            options={[
              { value: "", label: "Theo Cấu hình chung" },
              { value: "openai-compatible", label: "OpenAI-compatible" },
              { value: "anthropic", label: "Anthropic" },
              { value: "google", label: "Google (Gemini)" },
            ]}
            onChange={(v) => onChange({ modelProvider: v as AgentModelForm["modelProvider"] })}
          />
          {form.modelProvider === "openai-compatible" && laUrlGemini(form.modelBaseUrl) && (
            <p className="mt-1.5 text-[13px] text-amber-600 dark:text-amber-500">
              Base URL này là lớp giả OpenAI của Google - mọi lượt bot gọi công cụ sẽ lỗi. Đổi
              sang <strong>Google (Gemini)</strong>, key và tên model giữ nguyên.
            </p>
          )}
        </AgentFormField>
      </AgentFormRow>

      {form.modelProvider === "openai-compatible" && (
        <AgentFormRow>
          <AgentFormField label="Chọn nhanh Base URL" htmlFor="ag-d-preset">
            <SelectMenu
              id="ag-d-preset"
              size="md"
              value={timPreset(form.modelBaseUrl)}
              placeholder="Tự nhập"
              options={[
                { value: TU_NHAP, label: "Tự nhập" },
                ...BASE_URL_PRESETS.map((p) => ({ value: p.baseUrl, label: p.label, hint: p.baseUrl })),
              ]}
              onChange={(baseUrl) => baseUrl && onChange({ modelBaseUrl: baseUrl })}
            />
          </AgentFormField>
        </AgentFormRow>
      )}

      {form.modelProvider === "openai-compatible" && (
        <AgentFormRow>
          <AgentFormField label="Base URL" htmlFor="ag-d-base-url">
            <input
              id="ag-d-base-url"
              className="gc-input w-full"
              value={form.modelBaseUrl}
              onChange={(e) => onChange({ modelBaseUrl: e.target.value })}
              placeholder="https://api.example.com/v1"
            />
          </AgentFormField>
        </AgentFormRow>
      )}

      {form.modelProvider !== "" && (
        <AgentFormRow>
          <AgentFormField label="Model" htmlFor="ag-d-model">
            <input
              id="ag-d-model"
              className="gc-input w-full"
              value={form.modelName}
              onChange={(e) => onChange({ modelName: e.target.value })}
              placeholder="vd: claude-opus-5"
            />
          </AgentFormField>
        </AgentFormRow>
      )}

      {form.modelProvider !== "" && (
        <AgentFormRow>
          <AgentFormField
            label="API key riêng"
            htmlFor="ag-d-api-key"
            hint={
              form.hasModelApiKey
                ? `Hiện tại: ${form.modelApiKeyMasked}. Để trống nghĩa là giữ nguyên key này.`
                : "Bắt buộc phải có thì Nhà cung cấp/Model ở trên mới thật sự áp dụng."
            }
          >
            <SecretInput
              id="ag-d-api-key"
              value={form.modelApiKey}
              onChange={(modelApiKey) => onChange({ modelApiKey })}
              placeholder={form.hasModelApiKey ? "Bỏ trống để giữ key hiện tại" : "Dán API key của agent này"}
            />
          </AgentFormField>
        </AgentFormRow>
      )}

      {form.modelProvider !== "" && (
        <AgentFormRow>
          <AgentFormField
            label="Test kết nối"
            hint="Gọi thử 1 câu bằng ĐÚNG provider/model/key riêng của agent này (đi đường streaming như bot thật). Không cần Lưu trước - test giá trị đang gõ. Nếu ô key để trống thì dùng key đã lưu."
          >
            <div className="space-y-2">
              <button
                type="button"
                onClick={testKetNoi}
                disabled={!coTheTest || testing}
                title={coTheTest ? undefined : "Cần chọn Nhà cung cấp, nhập Model, và có API key riêng"}
                className="rounded-lg border border-line bg-surface px-4 py-2 text-[14px] font-medium text-ink hover:bg-tile disabled:opacity-50"
              >
                {testing ? "Đang test..." : "Test kết nối"}
              </button>
              {ketQuaTest && (
                <p
                  className={`text-[13px] leading-[1.6] ${
                    ketQuaTest.tone === "green"
                      ? "text-emerald-600 dark:text-emerald-400"
                      : ketQuaTest.tone === "blue"
                        ? "text-sky-600 dark:text-sky-400"
                        : "text-red-600 dark:text-red-400"
                  }`}
                >
                  {ketQuaTest.text}
                </p>
              )}
            </div>
          </AgentFormField>
        </AgentFormRow>
      )}

      <AgentFormRow>
        <AgentFormField
          ngang
          label="Số bước tối đa"
          htmlFor="ag-d-steps"
          hint="Một bước là một lần bot nói chuyện với model, có thể gọi nhiều công cụ cùng lúc. Bỏ trống là theo trang Cấu hình."
        >
          {/*
            CỐ Ý dùng type="text" + inputMode numeric chứ không phải type="number".
            Với type="number", trình duyệt tự nuốt ký tự rác thành chuỗi rỗng
            (`e.target.value === ""`), mà rỗng ở đây MANG NGHĨA "theo Cấu hình
            chung" - nên gõ nhầm một chữ là âm thầm xoá mất giới hạn bước của
            agent, trong khi ô vẫn hiện chữ vừa gõ. Đổi sang text thì chữ rác ở
            lại đúng chỗ và `loiSoBuoc` bắt được.
          */}
          {/* Đơn vị cùng dòng với ô nhập, khoảng giá trị xuống dòng dưới -
              đúng nhịp của `TuningFieldControl` bên trang Cấu hình */}
          <div className="flex items-center gap-2">
            <input
              id="ag-d-steps"
              type="text"
              inputMode="numeric"
              className="gc-input w-32 shrink-0"
              value={form.maxSteps}
              onChange={(e) => onChange({ maxSteps: e.target.value })}
              placeholder="theo Cấu hình"
              aria-invalid={loiSoBuoc !== ""}
            />
            <span className="whitespace-nowrap text-[13px] text-ink-soft">bước</span>
          </div>
          <div className="mt-1 whitespace-nowrap text-[11px] text-ink-soft/70">(1 - 30)</div>
          {loiSoBuoc && <p className="mt-2 text-[12px] text-red-600 dark:text-red-400">{loiSoBuoc}</p>}
        </AgentFormField>
      </AgentFormRow>

      <AgentFormRow>
        <AgentFormField
          ngang
          label="Trần token mỗi lần gọi"
          htmlFor="ag-d-ctx"
          hint="Ngữ cảnh vượt mức này thì bot tự bỏ bớt ảnh cũ trước, rồi mới bỏ tin cũ - phần bỏ đi vẫn còn trong bản tóm tắt. Đặt riêng khi agent này chạy model có cửa sổ khác. Bỏ trống là theo trang Cấu hình."
        >
          <div className="flex items-center gap-2">
            <input
              id="ag-d-ctx"
              type="text"
              inputMode="numeric"
              className="gc-input w-32 shrink-0"
              value={form.contextWindow}
              onChange={(e) => onChange({ contextWindow: e.target.value })}
              placeholder="theo Cấu hình"
              aria-invalid={loiTran !== ""}
            />
            <span className="whitespace-nowrap text-[13px] text-ink-soft">token</span>
          </div>
          <div className="mt-1 whitespace-nowrap text-[11px] text-ink-soft/70">(4.000 - 2.000.000)</div>
          {loiTran && <p className="mt-2 text-[12px] text-red-600 dark:text-red-400">{loiTran}</p>}
        </AgentFormField>
      </AgentFormRow>

      <AgentFormRow>
        <AgentFormField
          ngang
          label="Mức suy nghĩ"
          htmlFor="ag-d-effort"
          hint="Nghĩ càng kỹ thì trả lời càng chắc nhưng chậm hơn và tốn token hơn. Việc đối chiếu số liệu, dò bảng nên để mức cao; trò chuyện thường để vừa là đủ."
        >
          <div className="w-full">
            <SelectMenu
              id="ag-d-effort"
              size="md"
              value={form.reasoningEffort}
              options={MUC_SUY_NGHI.map((m) => ({ value: m.value, label: m.label }))}
              onChange={(v) => onChange({ reasoningEffort: v as AgentModelForm["reasoningEffort"] })}
            />
          </div>
        </AgentFormField>
      </AgentFormRow>
    </AgentFormSection>
  );
}
