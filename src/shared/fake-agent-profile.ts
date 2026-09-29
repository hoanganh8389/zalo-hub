import type { AgentProfile } from "../config/agent-store.js";

/**
 * `AgentProfile` giả cho test dựng `ToolContext`.
 *
 * Có từ khi agent trở thành MỘT TRONG HAI lớp quyết định tool nào được cấp
 * (`ToolScope` ở `tool-registry.ts`): mọi test chạm tool đều phải mang theo một
 * agent, và chép 12 dòng literal vào từng file là mời gọi drift.
 *
 * `import type` nên KHÔNG kéo `agent-store.js` vào lúc chạy - module đó chạm DB
 * ở module scope, import thật ở đây sẽ phá bẫy "gọi setupTestEnv() xong mới
 * import động" đã ghi trong CLAUDE.md.
 *
 * Mặc định KHÔNG tắt tool nào: test nào cần lớp agent lọc thì truyền tường minh,
 * để đọc test là thấy ngay nó đang kiểm lớp nào.
 */
export function fakeAgentProfile(patch: Partial<AgentProfile> = {}): AgentProfile {
  return {
    id: "agent-test",
    icon: "🤖",
    name: "Agent test",
    persona: "",
    modelProvider: null,
    modelName: null,
    modelBaseUrl: null,
    modelApiKey: null,
    modelApiKeyHong: false,
    maxSteps: null,
    reasoningEffort: null,
    disabledTools: [],
    contextWindow: null,
    apifyToken: null,
    apifyTokenHong: false,
    apifyActorFacebook: "",
    apifyActorTiktok: "",
    apifyActorYoutube: "",
    apifyActorShopee: "",
    ttsProvider: "openai-compatible",
    ttsBaseUrl: "",
    ttsModel: "",
    ttsVoice: "",
    ttsFormat: "mp3",
    ttsApiKey: null,
    ttsApiKeyHong: false,
    ttsVbeeAppId: "",
    musicProvider: "openrouter",
    musicModel: "",
    musicVoice: "",
    musicFormat: "wav",
    musicApiKey: null,
    musicApiKeyHong: false,
    videoModel: "",
    videoApiKey: null,
    videoApiKeyHong: false,
    sttBaseUrl: "",
    sttModel: "",
    sttApiKey: null,
    sttApiKeyHong: false,
    sttEnabled: true,
    isDefault: false,
    tenantId: 0,
    agentRef: "",
    faq: [],
    ...patch,
  };
}
