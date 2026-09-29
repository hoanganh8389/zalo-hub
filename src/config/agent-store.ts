import { getDb, nowIso } from "../db/index.js";
import type { ReasoningEffort } from "../agent/reasoning-options.js";
import { parseDisabledTools } from "./parse-disabled-tools.js";
import type { LlmProviderKind } from "./llm-provider-kind.js";
import { createLogger } from "../shared/logger.js";
import { decryptSecret, encryptSecret } from "./secret-cipher.js";

const log = createLogger("agent-store");

/** Một mục FAQ của Bot Studio (01 §5.5) - cell ghép vào system prompt sau persona */
export type FaqItem = { q: string; a: string };

/** Não của bot: persona + model override. Gắn vào account qua accounts.agent_id. */
export type AgentProfile = {
  id: string;
  icon: string;
  name: string;
  persona: string;
  /**
   * Override model riêng; null = dùng cấu hình Providers chung.
   *
   * An toàn để LỆCH provider chung chỉ khi `modelApiKey` cũng có giá trị -
   * `doiProviderAnToan` (llm-provider.ts) vẫn bỏ qua override lệch nếu agent
   * này chưa có khóa riêng, để không gửi nhầm khóa của cấu hình chung sang
   * hãng khác. Agent của TENANT (tenantId > 0) là ngoại lệ: chạy on-behalf
   * qua Hub, không có khóa nào (D-L26′).
   */
  modelProvider: LlmProviderKind | null;
  modelName: string | null;
  /** Chỉ có nghĩa khi provider là openai-compatible VÀ có modelApiKey riêng */
  modelBaseUrl: string | null;
  /** Đã giải mã, dùng nội bộ. null = agent này dùng khóa của cấu hình chung */
  modelApiKey: string | null;
  /**
   * DB có ciphertext nhưng giải mã HỎNG (CREDENTIALS_ENCRYPTION_KEY đổi so với
   * lúc lưu) - mirror `apiKeyHong` của `runtime-llm-settings.ts`. `modelApiKey`
   * sẽ là null trong ca này để KHÔNG âm thầm rơi về cấu hình chung.
   */
  modelApiKeyHong: boolean;
  maxSteps: number | null;
  /** Mức suy nghĩ riêng; null = dùng mức mặc định ở trang Cấu hình */
  reasoningEffort: ReasoningEffort | null;
  /**
   * Tool agent này KHÔNG dùng (danh sách TẮT, rỗng = bật hết).
   *
   * GIAO với `AccountConfig.disabledTools`, không thay thế: tool dùng được là
   * phần không bên nào tắt. Agent khai năng lực, account áp chính sách - xem
   * `listAvailableTools` ở `tool-registry.ts`.
   */
  disabledTools: string[];
  /**
   * Trần token cho phần input mỗi lần gọi model; null = theo LLM_CONTEXT_WINDOW
   * ở trang Cấu hình. Ở đây chứ không chỉ ở cấu hình chung vì trần phụ thuộc
   * cửa sổ của MODEL, mà model đặt được theo từng agent.
   */
  contextWindow: number | null;

  // ===== Apify RIÊNG cho tool scrape_social_data (độc lập từng agent) =====
  /** Token Apify đã giải mã; null = agent này chưa cấu hình Apify */
  apifyToken: string | null;
  /** DB có token nhưng giải mã hỏng - mirror modelApiKeyHong */
  apifyTokenHong: boolean;
  apifyActorFacebook: string;
  apifyActorTiktok: string;
  apifyActorYoutube: string;
  apifyActorShopee: string;

  // ===== TTS RIÊNG cho tool create_voice (giọng nói độc lập từng agent) =====
  /** "openai-compatible" | "elevenlabs" | "vbee" | "google-ai-studio" - hình dạng request khác hẳn nhau, xem tts-client.ts */
  ttsProvider: string;
  /** Chỉ có nghĩa khi ttsProvider="openai-compatible" - các hãng khác cố định domain riêng */
  ttsBaseUrl: string;
  ttsModel: string;
  ttsVoice: string;
  ttsFormat: string;
  /** Key TTS đã giải mã; null = agent này chưa cấu hình TTS. vbee: đây là access_token */
  ttsApiKey: string | null;
  /** DB có key nhưng giải mã HỎNG - mirror modelApiKeyHong */
  ttsApiKeyHong: boolean;
  /** Chỉ dùng cho vbee - header "App-Id" bắt buộc đi kèm access_token */
  ttsVbeeAppId: string;

  // ===== Tạo NHẠC RIÊNG cho tool create_music - 2 nhà cung cấp, xem music-generation-client.ts =====
  musicProvider: string;
  musicModel: string;
  musicVoice: string;
  musicFormat: string;
  musicApiKey: string | null;
  musicApiKeyHong: boolean;

  // ===== Tạo VIDEO RIÊNG cho tool create_video =====
  videoModel: string;
  videoApiKey: string | null;
  videoApiKeyHong: boolean;

  // ===== STT RIÊNG cho việc phiên âm tin nhắn THOẠI đến (độc lập từng agent) =====
  sttBaseUrl: string;
  sttModel: string;
  sttApiKey: string | null;
  sttApiKeyHong: boolean;
  sttEnabled: boolean;

  isDefault: boolean;

  // ===== PHASE-0.80 · tenant =====
  /** exact `key_id` chủ agent; 0 = agent của cell (dashboard tạo). Agent tenant có id tiền tố `t<key>:` */
  tenantId: number;
  /** `agent_ref` trong config_bundle (vd `guru:17`) - để `PUT /wp/config` upsert đúng agent */
  agentRef: string;
  /** FAQ base của Bot Studio - ghép vào system prompt sau persona (R-GURU-PRIVATE: không rời cell) */
  faq: FaqItem[];
};

type Row = {
  id: string;
  icon: string;
  name: string;
  persona: string;
  model_provider: string | null;
  model_name: string | null;
  model_base_url: string | null;
  model_api_key: string | null;
  max_steps: number | null;
  reasoning_effort: string | null;
  disabled_tools: string | null;
  context_window: number | null;
  apify_token: string | null;
  apify_actor_facebook: string;
  apify_actor_tiktok: string;
  apify_actor_youtube: string;
  apify_actor_shopee: string;
  tts_provider: string;
  tts_base_url: string;
  tts_model: string;
  tts_voice: string;
  tts_format: string;
  tts_api_key: string | null;
  tts_vbee_app_id: string;
  music_provider: string;
  music_model: string;
  music_voice: string;
  music_format: string;
  music_api_key: string | null;
  video_model: string;
  video_api_key: string | null;
  stt_base_url: string;
  stt_model: string;
  stt_api_key: string | null;
  stt_enabled: number;
  is_default: number;
  tenant_id: number;
  agent_ref: string;
  faq: string | null;
};

/** Mirror `giaiMaAnToan` của runtime-llm-settings.ts - không để lỗi giải mã thoát ra */
function giaiMaBiMat(encrypted: string | null, ten: string): { value: string | null; hong: boolean } {
  if (!encrypted) return { value: null, hong: false };
  try {
    return { value: decryptSecret(encrypted), hong: false };
  } catch (err) {
    log.error(
      { err },
      `Không giải mã được ${ten} của agent - CREDENTIALS_ENCRYPTION_KEY có đúng khóa lúc lưu không?`,
    );
    return { value: null, hong: true };
  }
}

function parseFaq(raw: string | null): FaqItem[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v)
      ? v
          .filter((x) => x && typeof x === "object")
          .map((x) => ({ q: String((x as FaqItem).q ?? ""), a: String((x as FaqItem).a ?? "") }))
          .filter((x) => x.q && x.a)
      : [];
  } catch {
    return [];
  }
}

const toProfile = (r: Row): AgentProfile => {
  const key = giaiMaBiMat(r.model_api_key, "model_api_key");
  const apify = giaiMaBiMat(r.apify_token, "apify_token");
  const tts = giaiMaBiMat(r.tts_api_key, "tts_api_key");
  const music = giaiMaBiMat(r.music_api_key, "music_api_key");
  const video = giaiMaBiMat(r.video_api_key, "video_api_key");
  const stt = giaiMaBiMat(r.stt_api_key, "stt_api_key");
  return {
    id: r.id,
    icon: r.icon,
    name: r.name,
    persona: r.persona,
    modelProvider: (r.model_provider as AgentProfile["modelProvider"]) ?? null,
    modelName: r.model_name,
    modelBaseUrl: r.model_base_url,
    modelApiKey: key.value,
    modelApiKeyHong: key.hong,
    maxSteps: r.max_steps,
    reasoningEffort: (r.reasoning_effort as ReasoningEffort | null) ?? null,
    disabledTools: parseDisabledTools(r.disabled_tools ?? "[]"),
    contextWindow: r.context_window,
    apifyToken: apify.value,
    apifyTokenHong: apify.hong,
    apifyActorFacebook: r.apify_actor_facebook,
    apifyActorTiktok: r.apify_actor_tiktok,
    apifyActorYoutube: r.apify_actor_youtube,
    apifyActorShopee: r.apify_actor_shopee,
    ttsProvider: r.tts_provider,
    ttsBaseUrl: r.tts_base_url,
    ttsModel: r.tts_model,
    ttsVoice: r.tts_voice,
    ttsFormat: r.tts_format,
    ttsApiKey: tts.value,
    ttsApiKeyHong: tts.hong,
    ttsVbeeAppId: r.tts_vbee_app_id,
    musicProvider: r.music_provider,
    musicModel: r.music_model,
    musicVoice: r.music_voice,
    musicFormat: r.music_format,
    musicApiKey: music.value,
    musicApiKeyHong: music.hong,
    videoModel: r.video_model,
    videoApiKey: video.value,
    videoApiKeyHong: video.hong,
    sttBaseUrl: r.stt_base_url,
    sttModel: r.stt_model,
    sttApiKey: stt.value,
    sttApiKeyHong: stt.hong,
    sttEnabled: r.stt_enabled === 1,
    isDefault: r.is_default === 1,
    tenantId: Number(r.tenant_id),
    agentRef: r.agent_ref ?? "",
    faq: parseFaq(r.faq),
  };
};

const SELECT = `SELECT id, icon, name, persona, model_provider, model_name, model_base_url, model_api_key,
                       max_steps, reasoning_effort, disabled_tools, context_window,
                       apify_token, apify_actor_facebook, apify_actor_tiktok, apify_actor_youtube, apify_actor_shopee,
                       tts_provider, tts_base_url, tts_model, tts_voice, tts_format, tts_api_key, tts_vbee_app_id,
                       music_provider, music_model, music_voice, music_format, music_api_key,
                       video_model, video_api_key,
                       stt_base_url, stt_model, stt_api_key, stt_enabled,
                       is_default, tenant_id, agent_ref, faq
                FROM agents`;

const DEFAULT_AGENT_ID = "tro-ly-mac-dinh";

/** Tiền tố id agent của tenant (10 §2): `t<key>:` - agent của tenant chỉ gán cho account cùng tenant */
export function tenantAgentPrefix(tenantId: number): string {
  return `t${tenantId}:`;
}

/** Id agent trong cell cho một `agent_ref` của bundle: `t<key>:<ref>` */
export function tenantAgentId(tenantId: number, agentRef: string): string {
  return `${tenantAgentPrefix(tenantId)}${agentRef}`;
}

/** Agent mặc định luôn tồn tại - account mới/agent bị xóa đều rơi về đây */
export async function ensureDefaultAgent(): Promise<AgentProfile> {
  const db = getDb();
  const existing = await db.get<Row>(`${SELECT} WHERE is_default = 1 LIMIT 1`);
  if (existing) return toProfile(existing);

  await db.run(
    db.dialect === "sqlite"
      ? "INSERT OR IGNORE INTO agents (id, icon, name, persona, is_default, faq, disabled_tools, created_at) VALUES (?, '🤖', ?, '', 1, '[]', '[]', ?)"
      : "INSERT IGNORE INTO agents (id, icon, name, persona, is_default, faq, disabled_tools, created_at) VALUES (?, '🤖', ?, '', 1, '[]', '[]', ?)",
    [DEFAULT_AGENT_ID, "Trợ lý mặc định", nowIso()],
  );
  await db.run("UPDATE agents SET is_default = 1 WHERE id = ?", [DEFAULT_AGENT_ID]);
  return (await getAgent(DEFAULT_AGENT_ID))!;
}

export async function getAgent(id: string): Promise<AgentProfile | null> {
  const row = await getDb().get<Row>(`${SELECT} WHERE id = ?`, [id]);
  return row ? toProfile(row) : null;
}

/** Agent của account - account trỏ agent đã bị xóa thì rơi về agent mặc định */
export async function getAgentForAccount(agentId: string): Promise<AgentProfile> {
  return (await getAgent(agentId)) ?? ensureDefaultAgent();
}

export async function listAgents(): Promise<(AgentProfile & { accountCount: number })[]> {
  const rows = await getDb().all<Row & { account_count: number }>(
    `${SELECT.replace("FROM agents", ", (SELECT COUNT(*) FROM accounts WHERE accounts.agent_id = agents.id) AS account_count FROM agents")}
     ORDER BY is_default DESC, id`,
  );
  return rows.map((r) => ({ ...toProfile(r), accountCount: Number(r.account_count) }));
}

/** Agent của MỘT tenant - cho /wp/config, export tenant */
export async function listAgentsOfTenant(tenantId: number): Promise<AgentProfile[]> {
  const rows = await getDb().all<Row>(`${SELECT} WHERE tenant_id = ? ORDER BY id`, [tenantId]);
  return rows.map(toProfile);
}

/**
 * Nhiều key TTS mỗi dòng 1 key (xem `tts-client.ts`'s `tachDanhSachKey` - lặp
 * lại logic ở đây thay vì import chéo config <- voice, đúng nếp KHÔNG import
 * chéo giữa các domain đã dùng cho `groupIdCua` ở nhóm tool quản trị nhóm).
 */
export function tachDsKeyTts(raw: string | null): string[] {
  return (raw ?? "")
    .split(/\r?\n/)
    .map((k) => k.trim())
    .filter(Boolean);
}

/**
 * Tính lại danh sách key TTS sau patch - trả `undefined` nghĩa là KHÔNG đổi gì
 * (giữ nguyên cột DB qua COALESCE ở câu UPDATE bên dưới).
 *
 * **Bẫy đã dính thật (2026-09-16)**: bản đầu coi `ttsApiKey` không rỗng là
 * THAY THẾ TOÀN BỘ - đúng ngữ nghĩa cũ khi mỗi field chỉ có 1 giá trị, nhưng
 * sai hoàn toàn với field nhiều dòng: gõ thêm 1 key rồi bấm Lưu sẽ XÓA SẠCH
 * toàn bộ key cũ. Sửa bằng cách MERGE - key mới cộng thêm vào danh sách cũ, bỏ
 * trùng khớp tuyệt đối, giữ thứ tự cũ trước.
 */
function tinhTtsKeyMoi(
  hienTai: string | null,
  patch: { ttsApiKey?: string; ttsApiKeyClearAll?: boolean },
): string | undefined {
  if (patch.ttsApiKeyClearAll) return "";
  if (!patch.ttsApiKey || patch.ttsApiKey === "") return undefined;

  const cu = tachDsKeyTts(hienTai);
  const moi = tachDsKeyTts(patch.ttsApiKey);
  const guDaCo = new Set(cu);
  const themVao = moi.filter((k) => !guDaCo.has(k));
  return [...cu, ...themVao].join("\n");
}

export async function createAgent(input: {
  id: string;
  icon?: string;
  name: string;
  persona?: string;
  tenantId?: number;
  agentRef?: string;
  faq?: FaqItem[];
}): Promise<AgentProfile> {
  await getDb().run(
    "INSERT INTO agents (id, icon, name, persona, tenant_id, agent_ref, faq, disabled_tools, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, '[]', ?)",
    [
      input.id,
      input.icon ?? "🤖",
      input.name,
      input.persona ?? "",
      input.tenantId ?? 0,
      input.agentRef ?? "",
      JSON.stringify(input.faq ?? []),
      nowIso(),
    ],
  );
  return (await getAgent(input.id))!;
}

export type AgentPatch = Partial<
  Pick<
    AgentProfile,
    | "icon"
    | "name"
    | "persona"
    | "modelProvider"
    | "modelName"
    | "modelBaseUrl"
    | "maxSteps"
    | "reasoningEffort"
    | "disabledTools"
    | "contextWindow"
    | "apifyActorFacebook"
    | "apifyActorTiktok"
    | "apifyActorYoutube"
    | "apifyActorShopee"
    | "ttsProvider"
    | "ttsBaseUrl"
    | "ttsModel"
    | "ttsVoice"
    | "ttsFormat"
    | "ttsVbeeAppId"
    | "musicProvider"
    | "musicModel"
    | "musicVoice"
    | "musicFormat"
    | "videoModel"
    | "sttBaseUrl"
    | "sttModel"
    | "sttEnabled"
    | "faq"
    | "agentRef"
  >
> & {
  /** Plaintext để mã hóa; "" hoặc undefined = GIỮ NGUYÊN key hiện tại */
  modelApiKey?: string;
  /** Plaintext token Apify; "" hoặc undefined = GIỮ NGUYÊN token hiện tại */
  apifyToken?: string;
  /** Plaintext key TTS MỚI cần THÊM VÀO danh sách đang lưu (mỗi dòng 1 key) */
  ttsApiKey?: string;
  /** true = xóa SẠCH toàn bộ danh sách key TTS, bỏ qua `ttsApiKey` nếu có kèm theo */
  ttsApiKeyClearAll?: boolean;
  musicApiKey?: string;
  videoApiKey?: string;
  sttApiKey?: string;
};

export async function updateAgent(id: string, patch: AgentPatch): Promise<AgentProfile | null> {
  const current = await getAgent(id);
  if (!current) return null;
  // Bỏ key có giá trị `undefined` TRƯỚC khi trộn: `Partial<>` cho phép truyền
  // `undefined` tường minh mà vẫn qua được typecheck, và lúc đó `next.x` thành
  // undefined -> driver ném "Provided value cannot be bound". Bốn secret cũng
  // lọc ở đây - "" mang nghĩa GIỮ NGUYÊN, không phải "đặt thành rỗng".
  const { modelApiKey, apifyToken, ttsApiKey, ttsApiKeyClearAll, musicApiKey, videoApiKey, sttApiKey, ...rest } =
    patch;
  const patchSach = Object.fromEntries(
    Object.entries(rest).filter(([, v]) => v !== undefined),
  ) as typeof rest;
  const next = { ...current, ...patchSach };
  const apiKeyMoi = modelApiKey && modelApiKey !== "" ? encryptSecret(modelApiKey) : undefined;
  const apifyTokenMoi = apifyToken && apifyToken !== "" ? encryptSecret(apifyToken) : undefined;
  const ttsDanhSachMoi = tinhTtsKeyMoi(current.ttsApiKey, { ttsApiKey, ttsApiKeyClearAll });
  const ttsKeyMoi = ttsDanhSachMoi !== undefined ? encryptSecret(ttsDanhSachMoi) : undefined;
  const musicKeyMoi = musicApiKey && musicApiKey !== "" ? encryptSecret(musicApiKey) : undefined;
  const videoKeyMoi = videoApiKey && videoApiKey !== "" ? encryptSecret(videoApiKey) : undefined;
  const sttKeyMoi = sttApiKey && sttApiKey !== "" ? encryptSecret(sttApiKey) : undefined;
  await getDb().run(
    `UPDATE agents SET icon = ?, name = ?, persona = ?, model_provider = ?, model_name = ?,
                       model_base_url = ?, model_api_key = COALESCE(?, model_api_key), max_steps = ?,
                       reasoning_effort = ?, disabled_tools = ?, context_window = ?,
                       apify_token = COALESCE(?, apify_token), apify_actor_facebook = ?,
                       apify_actor_tiktok = ?, apify_actor_youtube = ?, apify_actor_shopee = ?,
                       tts_provider = ?, tts_base_url = ?, tts_model = ?, tts_voice = ?, tts_format = ?,
                       tts_api_key = COALESCE(?, tts_api_key), tts_vbee_app_id = ?,
                       music_provider = ?, music_model = ?, music_voice = ?, music_format = ?,
                       music_api_key = COALESCE(?, music_api_key),
                       video_model = ?, video_api_key = COALESCE(?, video_api_key),
                       stt_base_url = ?, stt_model = ?, stt_api_key = COALESCE(?, stt_api_key), stt_enabled = ?,
                       faq = ?, agent_ref = ?
     WHERE id = ?`,
    [
      next.icon,
      next.name,
      next.persona,
      next.modelProvider,
      next.modelName,
      next.modelBaseUrl,
      apiKeyMoi ?? null,
      next.maxSteps,
      next.reasoningEffort,
      JSON.stringify(next.disabledTools),
      next.contextWindow,
      apifyTokenMoi ?? null,
      next.apifyActorFacebook,
      next.apifyActorTiktok,
      next.apifyActorYoutube,
      next.apifyActorShopee,
      next.ttsProvider,
      next.ttsBaseUrl,
      next.ttsModel,
      next.ttsVoice,
      next.ttsFormat,
      ttsKeyMoi ?? null,
      next.ttsVbeeAppId,
      next.musicProvider,
      next.musicModel,
      next.musicVoice,
      next.musicFormat,
      musicKeyMoi ?? null,
      next.videoModel,
      videoKeyMoi ?? null,
      next.sttBaseUrl,
      next.sttModel,
      sttKeyMoi ?? null,
      next.sttEnabled ? 1 : 0,
      JSON.stringify(next.faq),
      next.agentRef,
      id,
    ],
  );
  return getAgent(id);
}

/** Không xóa được agent mặc định hoặc agent đang có account dùng */
export async function deleteAgent(id: string): Promise<{ ok: boolean; reason?: string }> {
  const agent = await getAgent(id);
  if (!agent) return { ok: false, reason: "Agent không tồn tại" };
  if (agent.isDefault) return { ok: false, reason: "Không xóa được agent mặc định" };

  const used = await getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM accounts WHERE agent_id = ?", [id]);
  if (Number(used?.n ?? 0) > 0) return { ok: false, reason: `Đang có ${used!.n} account dùng agent này` };

  await getDb().run("DELETE FROM agents WHERE id = ?", [id]);
  return { ok: true };
}
