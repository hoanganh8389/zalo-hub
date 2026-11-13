import type { Tool } from "ai";
import type { ChannelPort } from "../channel-port.js";
import type { AccountConfig } from "../../config/account-store.js";
import type { AgentProfile } from "../../config/agent-store.js";
import type { ParsedMessage } from "../../zalo/zalo-message-parser.js";
import type { AgentMode } from "../../config/owner-agent-block.js";
import type { ToolAxisScope, TurnAxis } from "../turn-axis.js";

/**
 * Cụm quyết định tool nào được cấp cho 1 lượt (agent tắt gì, account tắt gì, và
 * cấu hình RIÊNG của agent như Apify). Định nghĩa thật ở `tool-registry.ts`;
 * khai lại type tối thiểu ở đây để `ToolDefinition.available` nhận được mà 2
 * file không import vòng. Giữ khớp với `ToolScope` bên đó.
 */
export type ToolAvailabilityScope = {
  // PHASE-0.85 §Z1: `available()` của tool media/Apify đi qua registry nhà
  // cung cấp (`brain-core/providers/registry.ts`) - Pick này phải mang ĐỦ
  // field mà `ProviderScope["agent"]` đòi, kể cả field không ảnh hưởng gate
  // (vd `ttsFormat`) vì registry gộp chung 1 Pick cho cả 5 resolver.
  agent: Pick<
    AgentProfile,
    | "disabledTools"
    | "apifyToken"
    | "apifyActorFacebook"
    | "apifyActorTiktok"
    | "apifyActorYoutube"
    | "apifyActorShopee"
    | "ttsProvider"
    | "ttsBaseUrl"
    | "ttsModel"
    | "ttsVoice"
    | "ttsFormat"
    | "ttsApiKey"
    | "ttsVbeeAppId"
    | "musicProvider"
    | "musicModel"
    | "musicVoice"
    | "musicFormat"
    | "musicApiKey"
    | "videoModel"
    | "videoApiKey"
    | "sttBaseUrl"
    | "sttModel"
    | "sttApiKey"
    | "sttEnabled"
  >;
  // tenantId: PHASE-0.85 §Z1 - available() của tool media/Apify đi qua
  // registry nhà cung cấp, cần biết scope này là chủ cell hay tenant.
  account: Pick<AccountConfig, "disabledTools"> & Partial<Pick<AccountConfig, "tenantId">>;
};

/**
 * Hình dạng dữ liệu dùng chung cho catalog tool - tách riêng khỏi
 * `tool-catalog.ts` (giữ `TOOL_DEFINITIONS`) và các file `tool-catalog-*.ts`
 * theo nhóm (`tool-catalog-read.ts`, `tool-catalog-action.ts`), để 3 file đó
 * chỉ cần import TYPE từ đây thay vì import lẫn nhau (đổi 1 tool trong nhóm
 * action không kéo theo phải đọc/hiểu nhóm read).
 */

/** PHASE-0.90 S90-T2: see the metadata block of `ToolDefinition` */
export type ToolTier = "cell" | "channel";
export type ToolScopeLevel = "thread" | "channel" | "tenant";

/** Bối cảnh 1 lượt xử lý. PHASE-0.87 BC-7: tool KHÔNG cầm zca `API` - chỉ `port` (phiên Zalo nằm ở `port.zalo`, xem channel-port.ts) */
export type ToolContext = {
  port: ChannelPort;
  /** [2026-10-21 09:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B3: collects why each tool was left out of this turn (tool-registry listAvailableTools) */
  toolDrops?: import("./tool-registry.js").ToolDrop[];
  account: AccountConfig;
  /**
   * Agent đang chạy lượt này. BẮT BUỘC (không optional) vì nó là một trong hai
   * lớp quyết định tool nào được cấp - để optional thì quên truyền sẽ âm thầm
   * cấp thừa tool thay vì báo lỗi biên dịch. Xem `ToolScope` ở
   * `tool-registry.ts`.
   */
  agent: AgentProfile;
  /** Tin cuối của lượt - tools tác động (reaction, quote) nhắm vào tin này */
  message: ParsedMessage;
  /**
   * Cả batch của lượt (ảnh và caption Zalo gửi tách tin). read_image cần vì
   * ảnh của lượt hiện tại CHƯA vào DB khi tool chạy - đọc history là hụt.
   */
  batch: ParsedMessage[];
  /**
   * Lượt CHẠY THEO LỊCH (job scheduler agent-loop.ts truyền `isolated:true`
   * xuống đây) - lọc bớt tool theo `runsInScheduledTurn`. Mặc định false/undefined
   * cho lượt tin nhắn thường.
   */
  isolated?: boolean;
  /**
   * Báo cho caller biết tool vừa GỬI một tin xuống Zalo, để tin đó vào history.
   *
   * 5 tool gửi thẳng qua `enqueueSend`, không đi qua `deliverChatReply` - mà đó
   * mới là chỗ duy nhất gọi `appendMessage`. Không có đường này thì tin bot gửi
   * biến mất khỏi dashboard VÀ khỏi trí nhớ của chính bot ở lượt sau.
   *
   * Chỉ GHI NHẬN, không tự ghi DB: thứ tự trong history do
   * `message-turn-processor` quyết (tin người dùng ghi ở CUỐI lượt, nên tool
   * ghi thẳng lúc gửi sẽ nằm nhầm phía trước). Cùng nếp sở hữu mảng với `trace`.
   *
   * Optional vì lượt theo lịch không truyền - 5 tool này vốn đã bị loại khỏi
   * lượt đó (`runsInScheduledTurn: false`).
   */
  ghiNhanDaGui?: (noiDung: string) => void;
  /**
   * [2026-09-27 Claude Opus 5.5] PHASE-0.80 doc 26 OB-7 — lượt "Thử bot" (chạy thử từ Bot Studio/CRM).
   * Có mặt ⇒ `buildAgentTools` thay `execute` của mọi tool nhóm "action" bằng bản GIẢ LẬP: ghi nhận
   * (tên + input) rồi trả câu "đã giả lập", KHÔNG gửi Zalo, KHÔNG ghi DB (save_memory, schedule_task…).
   * Danh sách tool và schema giữ y hệt lượt thật để câu trả lời thử sát câu trả lời thật.
   */
  simulate?: { record: (key: string, input: unknown) => void };
  /** [2026-11-13 08:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 7 — tool cũ đã gộp mà người của lượt VẪN qua đủ mọi cổng (mode, gói, tắt…); tool gộp tên mới (vd biz_query) chỉ mở đúng các nhánh này */
  coreMergedOk?: ReadonlySet<string>;
  /**
   * PHASE-0.85 §Z4.1 (S85-A6) - id của `agent_turns` đang chạy, gắn vào
   * `request_id` khi tool ghi usage (`brain-core/usage/tool-usage.ts`).
   * Optional: lượt theo lịch/thử bot/test chưa có turn thật vẫn chạy được.
   */
  turnId?: number;
  /**
   * PHASE-0.87 (R-TWIN-AGENT-AXIS) - facts of the turn (role/modes/principal) + evidence collectors. Absent ⇒ customer
   * turn with no axis (old callers, scheduled turns): owner tools are never built without it.
   */
  axis?: TurnAxis;
  /** PHASE-0.87 BC-5: notebook của Guru đang có TẠI CELL cho lượt này (rỗng/vắng ⇒ không có `knowledge_search`) */
  guruNotebookIds?: number[];
  /** PHASE-0.88 L2-6: số này có bản gói `catalog` tại cell (vắng/false ⇒ không có `product_lookup`) */
  catalogPack?: boolean;
};

/**
 * Nhóm theo mức rủi ro (học từ toolset của Hermes - webhook chỉ được cấp
 * tool "đọc"): read = tra cứu, không tác động ra ngoài; action = gửi/sửa
 * thứ gì đó trên Zalo. UI trang Tools nhóm theo đây.
 */
// [2026-10-24 12:48 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B8 (D131-5) — "journal": the tools of the Journal door (Tìm · Đọc · Ghi · Nối) — a third group on /tools; book_* moved here from "action"
export type ToolGroup = "read" | "action" | "journal";
/** [2026-10-24 12:48 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B8 — which of the four logical functions of brain-api@1 a tool stands for (doc 30 A2); absent = not a journal tool */
export type JournalRole = "find" | "get" | "record" | "link";

/** Ngữ cảnh lượt mà `turnAvailable` được xem (không có dữ liệu, chỉ sự kiện) */
export type TurnToolContext = {
  axis?: ToolAxisScope;
  guruNotebooks: boolean;
  tenantId: number;
  /** PHASE-0.88 L2-6: số của lượt có bản gói `catalog` tại cell (⇒ `product_lookup`) */
  catalog?: boolean;
};

export type ToolDefinition = {
  /** Tên tool trong schema gửi LLM - đổi là model mất trí nhớ về tool */
  key: string;
  /** Tên + mô tả hiển thị trên trang Tools của dashboard */
  label: string;
  description: string;
  group: ToolGroup;
  /** [2026-10-24 12:48 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B8 — the brain-api@1 function this tool is the door of (shown as the sub-row Tìm / Đọc / Ghi / Nối of "Sổ ghi chép") */
  journalRole?: JournalRole;
  /**
   * Có nút Settings trên dòng tool ở dashboard không. Tool nào đi theo CHUỖI
   * nhiều nguồn thì có, để người dùng xem thứ tự thử và bật/tắt từng bậc
   * (mô hình Extractor Chain của GoClaw).
   */
  hasSettings?: boolean;
  /**
   * Điều kiện runtime để tool vào schema (kiểm mỗi lượt, ngoài chuyện bật/tắt
   * per account). Tool thiếu hạ tầng (read_image chưa có sidecar) mà vẫn vào
   * schema thì chỉ tốn token mô tả và dụ model gọi để nhận lỗi.
   *
   * Nhận `scope` (agent + account của lượt) để tool có cấu hình RIÊNG theo
   * agent tự quyết - vd scrape_social_data chỉ vào schema khi agent CÓ token
   * Apify + actor. Tham số OPTIONAL: trang Tools gọi không kèm scope để hỏi
   * "hạ tầng chung đã sẵn chưa"; tool global (sidecar, vẽ ảnh) bỏ qua tham số.
   */
  available?: (scope?: ToolAvailabilityScope) => boolean;
  /**
   * Hiện trên trang Tools khi `available()` false - phải nói RÕ thiếu gì và
   * sửa ở đâu. Không có dòng này thì UI hiện tool bật sẵn trong khi model
   * không hề nhận được nó (người dùng tưởng bot có khả năng đó mà không có).
   */
  unavailableHint?: string;
  /**
   * Tool này có đáng kể ra khi ai đó hỏi "bạn làm được gì" không.
   *
   * Mặc định CÓ - phải khai tường minh `false` mới bị loại, để tool mới thêm
   * không âm thầm biến mất khỏi lời giới thiệu.
   *
   * Vì sao cần: mục Khả năng liệt kê thẳng từ danh bạ này, nên có tool là hạ
   * tầng chứ không phải năng lực người dùng quan tâm cũng lọt vào. Người dùng
   * nói thẳng khi thấy bot khoe "xem ngày giờ chính xác": "cái đó tôi cũng xem
   * được, đưa vào năng lực làm gì". Khoe những thứ ai cũng làm được thì cả danh
   * sách trông nghiệp dư.
   *
   * KHÁC hẳn việc tắt tool: model VẪN nhận schema và vẫn gọi được bình thường,
   * chỉ là không đem ra quảng cáo.
   */
  keTrongKhaNang?: boolean;
  /**
   * Tool này có được cấp trong lượt CHẠY THEO LỊCH (job scheduler) không.
   * Mặc định true - phải khai TƯỜNG MINH false mới bị loại. Chín tool loại,
   * hai nhóm lý do khác nhau:
   *
   * - Không có hạ tầng cho lượt cô lập: `add_reaction` (không có `msgId` thật
   *   để thả vào), `read_image` (không có ảnh nào trong lượt), `save_memory`
   *   (đường nội dung web đi vào trí nhớ vĩnh viễn là prompt injection thật,
   *   và lượt theo lịch vốn không có phát ngôn nào của user để mà học),
   *   `schedule_task` (luật số 1 của Hermes: job không được đẻ job).
   * - Gửi tin THẲNG qua `enqueueSend` (rate-limiter THEO THREAD của
   *   `middleware/rate-limiter.ts`), KHÔNG đi qua `deliverProactively`/
   *   `reserveProactiveSlot` của scheduler - vào lượt theo lịch sẽ né hoàn
   *   toàn trần `SCHEDULER_MAX_PROACTIVE_PER_DAY` vì bộ đếm trần chỉ tăng ở
   *   đường đó: `send_file`, `create_word_document`, `create_excel_file`,
   *   `create_image`, `tag_member`. Loại tới khi nhóm này có đường đếm trần
   *   đúng đắn (đợt sau) - báo cáo dạng CHỮ (kind='message'/'agent' trả text)
   *   vẫn là use case chính, không bị ảnh hưởng.
   */
  runsInScheduledTurn?: boolean;
  /**
   * PHASE-0.87 (owner-agent-block@1 §3, agent-mode-access@1): tool of the Owner Agent block. Present ⇒ the tool enters
   * the schema ONLY when the turn is `owner` AND this mode is in the turn's modes. Absent ⇒ base tool (everyone).
   */
  mode?: AgentMode;
  /**
   * PHASE-0.87 BC-7: tool tác động lên CHÍNH nền tảng Zalo (gửi tin/tệp/sticker/reaction, quản trị nhóm, bình chọn, thu hồi,
   * đọc thread khác) - chỉ vào schema khi lượt có phiên Zalo (`port.zalo`). Lượt web (TwinChat, /gpt/) không có ⇒ vắng.
   */
  platform?: "zalo";
  /**
   * PHASE-0.87 (R-TAA: khách/nhân sự không nhận tool của chủ) - tool chỉ CHỦ dùng được, lọc khỏi schema theo NGƯỜI GỬI
   * của lượt (cùng điều kiện với cổng lúc gọi, nên không đổi hành vi, chỉ bớt ~10k ký tự schema mỗi lượt không phải chủ):
   *   owner_dm  - UID chủ nhắn riêng (`cross-thread-gate`: list_threads, read_thread, undo_message)
   *   owner_any - UID chủ, kể cả ngay trong nhóm (`owner-action-gate`: quản trị nhóm)
   */
  ownerGate?: "owner_dm" | "owner_any" | "group_tier"; // [2026-10-19 09:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W1 — group_tier: chủ + người được giao của nhóm (group-access.ts)
  /**
   * PHASE-0.87 BC-16: cổng theo ngữ cảnh LƯỢT cho tool không gắn một mode duy nhất (vd `notebook_search` scope mine|shop).
   * Cùng hàm dùng cho schema lẫn persona - false ⇒ tool vắng ở cả hai.
   */
  turnAvailable?: (t: TurnToolContext) => boolean;
  /**
   * W2-8: tool of the Owner Agent block that only the OWNER may use (e.g. request_deep_analysis - its result is delivered
   * to the owner chat). Absent ⇒ any agent principal (owner or staff) with the mode gets it.
   */
  ownerOnly?: boolean;
  /** Extra per-turn gate for owner tools (e.g. capture.remember=false removes notebook_remember) */
  axisAvailable?: (axis: ToolAxisScope) => boolean;
  /**
   * PHASE-0.90 S90-T2 (doc 60, tool tiers) - METADATA ONLY, no behaviour reads it yet except `visibleSiteTools` (site MCP tools).
   * `tier`: "cell" = brain tool that works on any channel; "channel" = needs the platform's own port (derived: a tool with
   * `platform` set is "channel"). `platforms`: platforms it may appear on (absent ⇒ ["*"], or [`platform`] when that is set).
   * `roles`: roles that may use it (absent ⇒ unchanged: the existing gates decide). `scope`: widest thing the tool may touch -
   * "thread" (this conversation only) | "channel" | "tenant". Read them through `toolTierOf` / `toolPlatformsOf` (tool-tier.ts).
   * (`platform` above is the older single-value switch "needs a Zalo port" and keeps its meaning.)
   */
  tier?: ToolTier;
  platforms?: string[];
  roles?: ("owner" | "staff" | "customer")[];
  scope?: ToolScopeLevel;
  build: (ctx: ToolContext) => Tool;
};
