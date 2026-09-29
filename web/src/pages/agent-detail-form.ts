import type { ManagedAgent, ReasoningEffort } from "../dashboard-api-client";
import type { AgentApifyForm } from "./agent-apify-section";
import type { AgentIdentityForm } from "./agent-identity-section";
import { kiemSoBuoc, kiemTranContext } from "./agent-field-validators";
import type { AgentModelForm } from "./agent-model-section";
import type { AgentMusicForm } from "./agent-music-section";
import type { AgentSttForm } from "./agent-stt-section";
import type { AgentTtsForm } from "./agent-tts-section";
import type { AgentVideoForm } from "./agent-video-section";

/**
 * Ánh xạ giữa bản ghi agent và trạng thái form của trang sửa.
 *
 * Tách khỏi component vì đây là logic thuần, không dính React - và vì hai chiều
 * chuyển đổi phải soi gương nhau: chỗ nào `null` thành `""` lúc đọc thì lúc ghi
 * phải trả về `null`. Để lẫn trong component thì hai chiều dễ trôi khỏi nhau.
 */
export type AgentDetailForm = AgentIdentityForm &
  AgentModelForm &
  AgentApifyForm &
  AgentTtsForm &
  AgentMusicForm &
  AgentVideoForm &
  AgentSttForm & { disabledTools: string[]; contextWindow: string };

/**
 * Nhận cả bản ghi KHÔNG có `accountCount` (response của PATCH trả bản ghi thô,
 * chỉ `list()` mới cộng cột đó) - hàm này không đụng tới trường đó, bắt buộc nó
 * chỉ tổ ép caller bịa ra một con số.
 */
export function tuAgent(a: Omit<ManagedAgent, "accountCount">): AgentDetailForm {
  return {
    icon: a.icon,
    name: a.name,
    persona: a.persona,
    modelProvider: a.modelProvider ?? "",
    modelName: a.modelName ?? "",
    modelBaseUrl: a.modelBaseUrl ?? "",
    // Key thật KHÔNG BAO GIỜ về tới client - ô luôn khởi động rỗng ("giữ
    // nguyên"), 2 field dưới chỉ để hiển thị trạng thái đang có key hay chưa.
    modelApiKey: "",
    hasModelApiKey: a.hasModelApiKey,
    modelApiKeyMasked: a.modelApiKeyMasked,
    // Chuỗi rỗng = "theo cấu hình chung"; gửi lên thành null
    maxSteps: a.maxSteps == null ? "" : String(a.maxSteps),
    reasoningEffort: a.reasoningEffort ?? "",
    // Sắp xếp để so sánh dirty bằng JSON.stringify không phụ thuộc thứ tự tick
    disabledTools: [...a.disabledTools].sort(),
    contextWindow: a.contextWindow == null ? "" : String(a.contextWindow),
    // Token thật KHÔNG về client - ô rỗng ("giữ nguyên"), 2 field dưới chỉ hiển thị trạng thái
    apifyToken: "",
    hasApifyToken: a.hasApifyToken,
    apifyTokenMasked: a.apifyTokenMasked,
    apifyActorFacebook: a.apifyActorFacebook,
    apifyActorTiktok: a.apifyActorTiktok,
    apifyActorYoutube: a.apifyActorYoutube,
    apifyActorShopee: a.apifyActorShopee,
    // Key TTS thật KHÔNG về client - ô rỗng ("giữ nguyên")
    ttsProvider: a.ttsProvider,
    ttsBaseUrl: a.ttsBaseUrl,
    ttsModel: a.ttsModel,
    ttsVoice: a.ttsVoice,
    ttsFormat: a.ttsFormat,
    ttsApiKey: "",
    hasTtsApiKey: a.hasTtsApiKey,
    ttsApiKeyMasked: a.ttsApiKeyMasked,
    ttsApiKeyMaskedList: a.ttsApiKeyMaskedList,
    ttsVbeeAppId: a.ttsVbeeAppId,
    musicProvider: a.musicProvider,
    musicModel: a.musicModel,
    musicVoice: a.musicVoice,
    musicFormat: a.musicFormat,
    // Key OpenRouter thật KHÔNG về client - ô rỗng ("giữ nguyên")
    musicApiKey: "",
    hasMusicApiKey: a.hasMusicApiKey,
    musicApiKeyMasked: a.musicApiKeyMasked,
    videoModel: a.videoModel,
    // Key OpenRouter thật KHÔNG về client - ô rỗng ("giữ nguyên")
    videoApiKey: "",
    hasVideoApiKey: a.hasVideoApiKey,
    videoApiKeyMasked: a.videoApiKeyMasked,
    // Key STT thật KHÔNG về client - ô rỗng ("giữ nguyên")
    sttBaseUrl: a.sttBaseUrl,
    sttModel: a.sttModel,
    sttApiKey: "",
    hasSttApiKey: a.hasSttApiKey,
    sttApiKeyMasked: a.sttApiKeyMasked,
    sttEnabled: a.sttEnabled,
  };
}

/** Form -> body PATCH. Chuỗi rỗng thành `null` = bỏ override, theo cấu hình chung. */
export function thanhPatch(form: AgentDetailForm) {
  const soBuoc = form.maxSteps.trim();
  return {
    icon: form.icon,
    name: form.name.trim(),
    persona: form.persona,
    modelProvider: form.modelProvider === "" ? null : form.modelProvider,
    modelName: form.modelName.trim() === "" ? null : form.modelName.trim(),
    // "" chỉ xóa base URL khi provider KHÔNG phải openai-compatible (ô đã ẩn
    // trên UI) - openai-compatible mà để trống thì để nguyên giá trị cũ, tránh
    // 1 lần Lưu vô tình xóa base URL đang có vì người dùng chưa kịp gõ lại.
    modelBaseUrl:
      form.modelProvider === "openai-compatible" ? (form.modelBaseUrl.trim() || undefined) : null,
    // Rỗng = giữ nguyên key riêng đang lưu, đúng ngữ nghĩa route/agent-store.ts
    modelApiKey: form.modelApiKey || undefined,
    maxSteps: soBuoc === "" ? null : Number(soBuoc),
    reasoningEffort: form.reasoningEffort === "" ? null : (form.reasoningEffort as ReasoningEffort),
    disabledTools: form.disabledTools,
    contextWindow: form.contextWindow.trim() === "" ? null : Number(form.contextWindow.trim()),
    // Token rỗng = giữ nguyên token Apify đang lưu; actor gửi thẳng (rỗng = xóa actor đó)
    apifyToken: form.apifyToken || undefined,
    apifyActorFacebook: form.apifyActorFacebook.trim(),
    apifyActorTiktok: form.apifyActorTiktok.trim(),
    apifyActorYoutube: form.apifyActorYoutube.trim(),
    apifyActorShopee: form.apifyActorShopee.trim(),
    // Key TTS rỗng = giữ nguyên; còn lại gửi thẳng
    ttsProvider: form.ttsProvider,
    ttsBaseUrl: form.ttsBaseUrl.trim(),
    ttsModel: form.ttsModel.trim(),
    ttsVoice: form.ttsVoice.trim(),
    ttsFormat: form.ttsFormat,
    ttsApiKey: form.ttsApiKey || undefined,
    ttsVbeeAppId: form.ttsVbeeAppId.trim(),
    // google-ai-studio DÙNG CHUNG key với TTS ở trên - musicApiKey chỉ có
    // nghĩa (và chỉ rỗng = giữ nguyên) khi provider là openrouter
    musicProvider: form.musicProvider,
    musicModel: form.musicModel.trim(),
    musicVoice: form.musicVoice.trim(),
    musicFormat: form.musicFormat,
    musicApiKey: form.musicApiKey || undefined,
    // Key OpenRouter (video) rỗng = giữ nguyên; còn lại gửi thẳng
    videoModel: form.videoModel.trim(),
    videoApiKey: form.videoApiKey || undefined,
    // Key STT rỗng = giữ nguyên; còn lại gửi thẳng
    sttBaseUrl: form.sttBaseUrl.trim(),
    sttModel: form.sttModel.trim(),
    sttApiKey: form.sttApiKey || undefined,
    sttEnabled: form.sttEnabled,
  };
}

/**
 * Kiểm cả form TRƯỚC khi gửi, bằng đúng luật của `patchSchema` phía server.
 * Trả chuỗi rỗng nghĩa là hợp lệ.
 *
 * Có hàm này vì server gộp mọi lỗi zod thành đúng một câu "Dữ liệu không hợp
 * lệ" và client vứt mảng `issues` - nên không nói được là ô nào sai.
 */
export function kiemForm(form: AgentDetailForm): string {
  const loiSoBuoc = kiemSoBuoc(form.maxSteps);
  if (loiSoBuoc) return `Số bước tối đa: ${loiSoBuoc.toLowerCase()}`;
  if (form.icon.trim() === "") return "Icon không được để trống";
  if (form.name.trim() === "") return "Tên hiển thị không được để trống";
  const loiTran = kiemTranContext(form.contextWindow);
  if (loiTran) return `Trần context: ${loiTran.toLowerCase()}`;
  return "";
}
