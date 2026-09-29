import type { AgentDetailForm } from "./agent-detail-form";

/**
 * Bản nhập của màn "Tạo agent mới": modal chỉ thu thập rồi chuyển sang trang
 * tạo, KHÔNG ghi gì vào DB. Agent chỉ thật sự sinh ra khi bấm nút Tạo ở trang
 * đó - trước đó bấm Hủy là mất trắng, đúng nghĩa "chưa tạo".
 */
export type BanNhapAgent = {
  id: string;
  name: string;
  icon: string;
  persona: string;
};

/**
 * Đường dẫn trang tạo. Mở đầu bằng gạch dưới nên KHÔNG bao giờ đụng id agent
 * thật: `createSchema` phía server bắt id khớp `/^[a-z0-9][a-z0-9-]*$/`, tức
 * phải bắt đầu bằng chữ thường hoặc số. Đặt là "/agents/new" thì một agent lỡ
 * mang id "new" sẽ bị route này che mất và không còn đường vào sửa.
 */
export const DUONG_DAN_TAO = "/agents/_new";

/** Bản nhập -> form của trang. Mọi ô override để rỗng = theo trang Cấu hình. */
export function tuBanNhap(banNhap: BanNhapAgent): AgentDetailForm {
  return {
    icon: banNhap.icon,
    name: banNhap.name,
    persona: banNhap.persona,
    modelProvider: "",
    modelName: "",
    modelBaseUrl: "",
    modelApiKey: "",
    hasModelApiKey: false,
    modelApiKeyMasked: "chưa cấu hình",
    maxSteps: "",
    reasoningEffort: "",
    disabledTools: [],
    contextWindow: "",
    apifyToken: "",
    hasApifyToken: false,
    apifyTokenMasked: "chưa cấu hình",
    apifyActorFacebook: "",
    apifyActorTiktok: "",
    apifyActorYoutube: "",
    apifyActorShopee: "",
    ttsProvider: "openai-compatible",
    ttsBaseUrl: "",
    ttsModel: "",
    ttsVoice: "",
    ttsFormat: "mp3",
    ttsApiKey: "",
    hasTtsApiKey: false,
    ttsApiKeyMasked: "chưa cấu hình",
    ttsApiKeyMaskedList: [],
    ttsVbeeAppId: "",
    musicProvider: "openrouter",
    musicModel: "",
    musicVoice: "",
    musicFormat: "wav",
    musicApiKey: "",
    hasMusicApiKey: false,
    musicApiKeyMasked: "chưa cấu hình",
    videoModel: "",
    videoApiKey: "",
    hasVideoApiKey: false,
    videoApiKeyMasked: "chưa cấu hình",
    sttBaseUrl: "",
    sttModel: "",
    sttApiKey: "",
    hasSttApiKey: false,
    sttApiKeyMasked: "chưa cấu hình",
    sttEnabled: true,
  };
}

/**
 * Sau khi POST có cần PATCH thêm một nhịp không.
 *
 * `POST /api/agents` chỉ nhận id/name/icon/persona (`createSchema` ở
 * `src/server/routes/agent-routes.ts`), không nhận model override lẫn danh sách
 * tool tắt. Ai chỉnh mấy ô đó ngay ở màn tạo thì phải gửi tiếp một PATCH, còn
 * để nguyên mặc định thì một lần POST là xong - đây là ca thường gặp nên không
 * bắn request thừa.
 */
export function canPatchSauKhiTao(form: AgentDetailForm): boolean {
  return (
    form.maxSteps.trim() !== "" ||
    form.reasoningEffort !== "" ||
    form.contextWindow.trim() !== "" ||
    form.disabledTools.length > 0 ||
    form.modelProvider !== "" ||
    form.modelApiKey !== "" ||
    form.apifyToken !== "" ||
    form.apifyActorFacebook !== "" ||
    form.apifyActorTiktok !== "" ||
    form.apifyActorYoutube !== "" ||
    form.apifyActorShopee !== "" ||
    form.ttsBaseUrl !== "" ||
    form.ttsModel !== "" ||
    form.ttsVoice !== "" ||
    form.ttsApiKey !== "" ||
    form.ttsVbeeAppId !== "" ||
    form.musicProvider !== "openrouter" ||
    form.musicModel !== "" ||
    form.musicVoice !== "" ||
    form.musicApiKey !== "" ||
    form.videoModel !== "" ||
    form.videoApiKey !== "" ||
    form.sttBaseUrl !== "" ||
    form.sttModel !== "" ||
    form.sttApiKey !== ""
  );
}

/** Trùng id thì phải chặn NGAY ở modal: trang tạo mới báo thì đã gõ xong persona */
export function idDaCoRoi(id: string, idDangCo: string[]): boolean {
  return id !== "" && idDangCo.includes(id);
}
