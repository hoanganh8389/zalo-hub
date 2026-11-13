/** Fetch wrapper: JSON + cookie session; 401 thì đẩy về trang login */

/**
 * Giữ KHỚP TAY với LLM_PROVIDER_KINDS ở src/config/llm-provider-kind.ts.
 * Dashboard build riêng, không import được module backend - thêm nhà cung cấp
 * mới thì phải sửa cả hai chỗ.
 */
export type LlmProviderKind = "openai-compatible" | "anthropic" | "google";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", ...init.headers },
  });
  if (res.status === 401 && !path.startsWith("/api/auth/")) {
    // Ngoài React tree nên không dùng được navigate() - đổi URL trực tiếp
    if (window.location.pathname !== "/login") window.location.assign("/login");
    throw new ApiError(401, "Chưa đăng nhập");
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string | { message?: string; hint?: string } };
  // [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U5 — R-ERROR-UX envelope {error:{message,hint}} shows message + hint instead of "[object Object]"
  if (!res.ok) {
    const e = data.error;
    const text = typeof e === "string" ? e : e && e.message ? (e.hint ? `${e.message} ${e.hint}` : e.message) : `Lỗi ${res.status}`;
    throw new ApiError(res.status, text);
  }
  return data as T;
}

// ===== Types khớp response server =====

export type AccountInfo = { id: string; label: string; enabled: boolean; online: boolean };
export type DailyUsage = { day: string; turns: number; inputTokens: number; outputTokens: number };
export type AccountStats = {
  threads: number;
  contacts: number;
  memories: number;
  messagesTotal: number;
  messagesToday: number;
};
export type OverviewData = {
  accounts: AccountInfo[];
  usageByAccount: { accountId: string; daily: DailyUsage[] }[];
  statsByAccount: { accountId: string; stats: AccountStats }[];
  system: {
    uptimeSeconds: number;
    nodeVersion: string;
    llm: { provider: string; model: string; hasOverride: boolean; daCauHinh: boolean };
    /** Driver CSDL thật của cell + ping sống */
    store: { driver: "sqlite" | "mysql"; ok: boolean };
  };
  /** Khóa ngày "hôm nay" theo BOT_TIMEZONE - server tính, frontend dùng nguyên
   *  thay vì tự suy từ giờ trình duyệt (dễ lệch với giờ VN của bot). */
  todayKey: string;
  /** Tên timezone IANA của bot, vd Asia/Ho_Chi_Minh */
  timezone: string;
  /** Số ngày của cửa sổ biểu đồ ĐANG hiệu lực (server đã kẹp về giá trị hợp lệ) */
  days: number;
  /** [2026-10-13 03:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C1 — hôm nay theo sổ cái token (vắng ở cell cũ) */
  ledgerToday?: import("./ledger-api-client").LedgerTotals;
};

export type ThreadItem = {
  accountId: string;
  threadId: string;
  threadType: number;
  displayName: string;
  botEnabled: boolean;
  messageCount: number;
  lastMessageAt: string | null;
  lastSenderName: string | null;
  usage: { turns: number; totalTokens: number };
  summary: string;
  /** Agent gán riêng cho thread này, null = dùng agent của account */
  agentId: string | null;
};

export type MessageItem = {
  id: number;
  role: "user" | "assistant";
  senderName?: string;
  content: string;
  createdAt: string;
};

export type ContactItem = {
  accountId: string;
  userId: string;
  displayName: string;
  firstSeen: string;
  lastSeen: string;
  messageCount: number;
};

// [2026-10-17 01:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-C1 - giữ KHỚP TAY với src/outreach/ui-shape.ts (dashboard build riêng)
export type OutreachDirectoryRow = { name: string; kind: "friend" | "group"; hasMessaged: boolean; uid: string; members: number };
export type OutreachLogItem = {
  code: string;
  status: string;
  requestedBy: string;
  recipients: { name: string; uid: string; kind: "friend" | "group"; body: string }[];
  body: string;
  signature: string;
  attachment: string;
  sendAt: string;
  results: { name: string; uid: string; status: string; reason: string; at: string }[];
  errorCode: string;
  createdAt: string;
  decidedAt: string;
};
export type OutreachSettings = { signatureName: string; signatureEnabled: boolean; ownerConfigured: boolean; maxPerDay: number };

export type ExportedMemoryFact = {
  subjectId: string;
  content: string;
  learnedInThreadId: string;
  learnedInGroup: boolean;
};

export type ExportedGroupSummary = {
  threadId: string;
  threadType: number;
  displayName: string;
  summary: string;
};

// ===== API calls =====

export type TenantPersonaValue = { instruction: string; greeting: string; faq: { q: string; a: string }[] };
export type TenantPersonaState = { value: TenantPersonaValue & { version?: number }; is_builtin: boolean; effective_from: "platform" | "cell_setting" | "builtin" };

export const api = {
  login: (password: string) =>
    request<{ ok: true }>("/api/auth/login", { method: "POST", body: JSON.stringify({ password }) }),
  logout: () => request<{ ok: true }>("/api/auth/logout", { method: "POST" }),
  me: () => request<{ ok: true }>("/api/auth/me"),
  // Đổi xong server cấp cookie mới ngay trong response - không phải đăng nhập lại
  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok: true }>("/api/auth/password", {
      method: "POST",
      body: JSON.stringify({ currentPassword, newPassword }),
    }),

  overview: (days?: number) =>
    request<OverviewData>(`/api/overview${days ? `?days=${days}` : ""}`),

  threads: (accountId: string, q: string, page: number) =>
    request<{ items: ThreadItem[]; hasMore: boolean }>(
      `/api/threads?accountId=${encodeURIComponent(accountId)}&q=${encodeURIComponent(q)}&page=${page}`,
    ),
  threadMessages: (accountId: string, threadId: string, beforeId?: number) =>
    request<{ items: MessageItem[] }>(
      `/api/threads/${encodeURIComponent(threadId)}/messages?accountId=${encodeURIComponent(accountId)}` +
        (beforeId ? `&beforeId=${beforeId}` : ""),
    ),
  setBotEnabled: (accountId: string, threadId: string, botEnabled: boolean) =>
    request<{ ok: true }>(`/api/threads/${encodeURIComponent(threadId)}`, {
      method: "PATCH",
      body: JSON.stringify({ accountId, botEnabled }),
    }),
  /** agentId = null gỡ gán, thread quay về dùng agent của account */
  setThreadAgent: (accountId: string, threadId: string, agentId: string | null) =>
    request<{ ok: true; agentId: string | null }>(`/api/threads/${encodeURIComponent(threadId)}/agent`, {
      method: "PATCH",
      body: JSON.stringify({ accountId, agentId }),
    }),
  xoaTomTatThread: (accountId: string, threadId: string) =>
    request<{ ok: true }>(
      `/api/threads/${encodeURIComponent(threadId)}/summary?accountId=${encodeURIComponent(accountId)}`,
      { method: "DELETE" },
    ),
  /** Xóa sạch ngữ cảnh; `xoaTriNho` mới đụng tới fact bền đã học trong thread */
  xoaNguCanhThread: (accountId: string, threadId: string, xoaTriNho: boolean) =>
    request<{ ok: true; tinNhan: number; anh: number; triNho: number }>(
      `/api/threads/${encodeURIComponent(threadId)}/history` +
        `?accountId=${encodeURIComponent(accountId)}&xoaTriNho=${xoaTriNho}`,
      { method: "DELETE" },
    ),
  /**
   * "Backup sâu": tóm tắt lại TOÀN BỘ hội thoại từ đầu (1 lượt gọi model),
   * không dùng bản tóm tắt cuộn hiện có làm gốc. Ném ApiError khi backlog
   * rỗng hoặc model lỗi (502) - caller bắt để hiện lý do.
   */
  backupThreadDeep: (accountId: string, threadId: string) =>
    request<{ ok: true; savedTo: "memory" | "thread-summary"; summary: string }>(
      `/api/threads/${encodeURIComponent(threadId)}/backup-deep?accountId=${encodeURIComponent(accountId)}`,
      { method: "POST" },
    ),

  outreach: {
    directory: (accountId: string) =>
      request<{ enabled: boolean; syncedAt: string; items: OutreachDirectoryRow[] }>(`/api/outreach/directory?accountId=${encodeURIComponent(accountId)}`),
    sync: (accountId: string) =>
      request<{ ok: true; friends: number; groups: number; syncedAt: string }>(`/api/outreach/directory/sync?accountId=${encodeURIComponent(accountId)}`, { method: "POST" }),
    log: (accountId: string) => request<{ items: OutreachLogItem[] }>(`/api/outreach/log?accountId=${encodeURIComponent(accountId)}`),
    settings: (accountId: string) => request<OutreachSettings>(`/api/outreach/settings?accountId=${encodeURIComponent(accountId)}`),
    saveSettings: (accountId: string, patch: { signatureName?: string; signatureEnabled?: boolean }) =>
      request<{ ok: true }>(`/api/outreach/settings?accountId=${encodeURIComponent(accountId)}`, { method: "PUT", body: JSON.stringify(patch) }),
  },

  contacts: (accountId: string, q: string, page: number) =>
    request<{ items: ContactItem[]; hasMore: boolean }>(
      `/api/contacts?accountId=${encodeURIComponent(accountId)}&q=${encodeURIComponent(q)}&page=${page}`,
    ),

  accountsAdmin: {
    list: () => request<{ items: ManagedAccount[] }>("/api/accounts"),
    reactionIcons: () => request<{ items: ReactionIcon[] }>("/api/accounts/reaction-icons"),
    create: (input: { id: string; label: string; agentId?: string }) =>
      request<{ account: ManagedAccount }>("/api/accounts", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    update: (id: string, patch: Partial<Omit<ManagedAccount, "id" | "running" | "hasCredentials">>) =>
      request<{ account: ManagedAccount; warning?: string }>(
        `/api/accounts/${encodeURIComponent(id)}`,
        { method: "PATCH", body: JSON.stringify(patch) },
      ),
    remove: (id: string) =>
      request<{ ok: true }>(`/api/accounts/${encodeURIComponent(id)}`, { method: "DELETE" }),
    /** "Sao lưu" 1-click (rẻ, không LLM): thăng cấp summary mọi chat 1-1 của account thành memories */
    backupMemory: (id: string) =>
      request<{ promoted: number; unchanged: number; skippedGroups: number; skippedEmpty: number }>(
        `/api/accounts/${encodeURIComponent(id)}/backup-memory`,
        { method: "POST" },
      ),
    /** Toàn bộ trí nhớ (chat 1-1 + nhóm) của account, gọn thành file JSON mang đi được - dùng với `taiXuongJson` */
    exportMemory: (id: string) =>
      request<{
        format: string;
        version: number;
        accountId: string;
        exportedAt: string;
        facts: ExportedMemoryFact[];
        groups: ExportedGroupSummary[];
      }>(`/api/accounts/${encodeURIComponent(id)}/export-memory`),
    /** Nạp file đã xuất ở trên vào 1 account (thường là account MỚI sau đổi SIM) */
    importMemory: (
      id: string,
      body: { format: string; version: number; facts: ExportedMemoryFact[]; groups?: ExportedGroupSummary[] },
    ) =>
      request<{ imported: number; unchanged: number; total: number; groupsCreated: number; groupsMerged: number; groupsTotal: number }>(
        `/api/accounts/${encodeURIComponent(id)}/import-memory`,
        { method: "POST", body: JSON.stringify(body) },
      ),
  },

  tuning: {
    get: () =>
      request<{ groups: TuningGroup[]; defs: Record<string, TuningDef>; values: TuningValue[] }>("/api/tuning"),
    save: (values: Record<string, number | boolean | string | null>) =>
      request<{ values: TuningValue[] }>("/api/tuning", { method: "PUT", body: JSON.stringify({ values }) }),
    /** Z8-7: nhóm "documents" đè riêng cho một account - trần kích thước file/giờ */
    accountGet: (accountId: string) =>
      request<{ accountId: string; group: string; defs: Record<string, TuningDef>; items: AccountTuningItem[] }>(
        `/api/tuning/account/${encodeURIComponent(accountId)}`,
      ),
    accountSave: (accountId: string, values: Record<string, number | boolean | string | null>) =>
      request<{ accountId: string; group: string; items: AccountTuningItem[] }>(
        `/api/tuning/account/${encodeURIComponent(accountId)}`,
        { method: "PUT", body: JSON.stringify({ values }) },
      ),
  },

  agentsAdmin: {
    list: () => request<{ items: ManagedAgent[] }>("/api/agents"),
    // Cùng lý do với `update` bên dưới: POST trả bản ghi THÔ, `accountCount`
    // chỉ có ở `list()`. Khai dư thì TypeScript im lặng cho tới lúc ai đó đọc
    // trường không tồn tại.
    create: (input: { id: string; name: string; icon?: string; persona?: string }) =>
      request<{ agent: Omit<ManagedAgent, "accountCount"> }>("/api/agents", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    update: (
      id: string,
      patch: Partial<
        Pick<
          ManagedAgent,
          | "name"
          | "icon"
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
        >
      > & {
        /** "" hoặc vắng mặt = giữ nguyên key riêng đang lưu */
        modelApiKey?: string;
        /** "" hoặc vắng mặt = giữ nguyên token Apify đang lưu */
        apifyToken?: string;
        /** Key MỚI cần thêm vào danh sách đang lưu (mỗi dòng 1 key) - "" hoặc
         * vắng mặt = không thêm gì. KHÔNG PHẢI toàn bộ danh sách. */
        ttsApiKey?: string;
        /** true = xóa SẠCH toàn bộ danh sách key TTS đang lưu */
        ttsApiKeyClearAll?: boolean;
        /** "" hoặc vắng mặt = giữ nguyên key OpenRouter (tạo nhạc) đang lưu */
        musicApiKey?: string;
        /** "" hoặc vắng mặt = giữ nguyên key OpenRouter (tạo video) đang lưu */
        videoApiKey?: string;
        /** "" hoặc vắng mặt = giữ nguyên key STT đang lưu */
        sttApiKey?: string;
      },
    ) =>
      // KHÔNG phải `ManagedAgent`: route PATCH trả bản ghi THÔ, còn
      // `accountCount` chỉ có ở `list()` (tính bằng subquery). Khai đúng hình
      // dạng thật để caller buộc phải tự giữ lại `accountCount` - khai dư thì
      // TypeScript im lặng và giao diện hiện "chưa tài khoản nào dùng" sau khi lưu.
      request<{ agent: Omit<ManagedAgent, "accountCount"> }>(`/api/agents/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      }),
    remove: (id: string) =>
      request<{ ok: true }>(`/api/agents/${encodeURIComponent(id)}`, { method: "DELETE" }),
    // Test provider RIÊNG của agent: gửi giá trị đang gõ trên form (chưa cần
    // lưu). modelApiKey rỗng + agentId -> server lấy key đã lưu của agent.
    // Ném ApiError khi kết nối hỏng (502) - caller bắt để hiện lý do.
    testProvider: (body: {
      modelProvider?: LlmProviderKind;
      modelName?: string;
      modelBaseUrl?: string;
      modelApiKey?: string;
      agentId?: string;
    }) =>
      request<{ ok: boolean; reply?: string }>("/api/agents/test", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    // Test TTS: sinh thử audio, báo số KB. Ném ApiError khi endpoint hỏng.
    testTts: (body: {
      ttsProvider?: string;
      ttsBaseUrl?: string;
      ttsModel?: string;
      ttsVoice?: string;
      ttsFormat?: string;
      ttsApiKey?: string;
      ttsVbeeAppId?: string;
      agentId?: string;
    }) =>
      request<{ ok: boolean; kb?: number; ext?: string }>("/api/agents/test-tts", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    // Test tạo nhạc: sinh THẬT 1 đoạn nhạc, báo số KB. TỐN TIỀN THẬT (~$0,08) và
    // mất 40-60 giây - UI phải nói trước. Ném ApiError khi endpoint hỏng.
    testMusic: (body: {
      musicProvider?: string;
      musicModel?: string;
      musicVoice?: string;
      musicFormat?: string;
      musicApiKey?: string;
      agentId?: string;
    }) =>
      request<{ ok: boolean; kb?: number; ext?: string }>("/api/agents/test-music", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    // Test tạo video: sinh THẬT 1 video ngắn, báo số KB. TỐN TIỀN THẬT và có
    // thể mất vài phút - UI phải nói trước. Ném ApiError khi endpoint hỏng.
    testVideo: (body: { videoModel?: string; videoApiKey?: string; agentId?: string }) =>
      request<{ ok: boolean; kb?: number; ext?: string }>("/api/agents/test-video", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    // Test STT: phiên âm THẬT 1 đoạn ghi âm micro. KHÔNG đi qua `request()` -
    // body là FormData (multipart), mà `request()` LUÔN ép content-type
    // application/json (đè cả boundary multipart trình duyệt tự sinh).
    testStt: async (form: FormData): Promise<{ ok: boolean; text?: string; error?: string }> => {
      const res = await fetch("/api/agents/test-stt", { method: "POST", body: form });
      if (res.status === 401) {
        if (window.location.pathname !== "/login") window.location.assign("/login");
        throw new ApiError(401, "Chưa đăng nhập");
      }
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; text?: string; error?: string };
      if (!res.ok) throw new ApiError(res.status, data.error ?? `Lỗi ${res.status}`);
      return data as { ok: boolean; text?: string; error?: string };
    },
  },

  memories: (accountId: string, q: string, page: number) =>
    request<{ items: MemoryFactItem[]; hasMore: boolean }>(
      `/api/memories?accountId=${encodeURIComponent(accountId)}&q=${encodeURIComponent(q)}&page=${page}`,
    ),
  // [2026-10-08 07:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-MEM-H4
  memorySiteStatus: (accountId: string) => request<MemorySiteStatus>(`/api/memories/site-status?accountId=${encodeURIComponent(accountId)}`),
  deleteMemory: (accountId: string, id: number) =>
    request<{ ok: true }>(`/api/memories/${id}?accountId=${encodeURIComponent(accountId)}`, {
      method: "DELETE",
    }),

  tools: () =>
    request<{ items: ToolCatalogItem[]; search: SearchSettings; fetch: FetchSettings }>(
      "/api/tools",
    ),
  // [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U1 — khung phạm vi: lĩnh vực (thứ tự second brain) · luồng (trần) · vai
  scopeFrame: () =>
    request<{
      domains: { id: string; label: string }[];
      flows: { id: string; cap: number; domains: string[] | "*"; role_cut?: unknown }[];
      roles: { id: string; domains: string[] | null }[];
    }>("/api/tools/scope-frame"),
  // [2026-10-24 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-C2 — cửa Journal của website cho một số (đọc cache cell; refresh = đọc lại tools/list)
  journalDoor: (accountId: string, refresh = false) =>
    request<JournalDoorView>(`/api/tools/journal-door?account=${encodeURIComponent(accountId)}${refresh ? "&refresh=1" : ""}`),
  // [2026-10-24 01:35 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-C3 — 7 ngày lời gọi Brain API của một số (sheet chi tiết)
  journalUsage: (accountId: string) =>
    request<{ ok: true; account_id: string; usage: JournalUsageView }>(`/api/tools/journal-usage?account=${encodeURIComponent(accountId)}`),
  updateSearchSettings: (update: {
    provider?: "duckduckgo" | "brave";
    braveApiKey?: string;
    /** Key MỚI cần thêm vào danh sách Tavily đang lưu (mỗi dòng 1 key) - KHÔNG PHẢI toàn bộ danh sách */
    tavilyApiKey?: string;
    tavilyApiKeyClearAll?: boolean;
    exaApiKey?: string;
    exaApiKeyClearAll?: boolean;
    linkupApiKey?: string;
    linkupApiKeyClearAll?: boolean;
  }) =>
    request<{ ok: true; search: SearchSettings }>("/api/tools/search", {
      method: "PATCH",
      body: JSON.stringify(update),
    }),
  updateFetchSettings: (update: { fallbackEnabled?: boolean }) =>
    request<{ ok: true; fetch: FetchSettings }>("/api/tools/fetch", {
      method: "PATCH",
      body: JSON.stringify(update),
    }),

  // PHASE-0.81 A5.3b - persona mặc định cho tenant zalo-hub chưa cấu hình (C-9)
  tenantPersona: {
    get: () => request<TenantPersonaState>("/api/tenant-persona"),
    save: (value: TenantPersonaValue) => request<TenantPersonaState>("/api/tenant-persona", { method: "PUT", body: JSON.stringify(value) }),
  },
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B7 — thẻ Tools → Harness
  harness: {
    status: () => request<HarnessState>("/api/harness"),
    resume: () => request<{ ok: true; status: string }>("/api/harness/resume", { method: "POST" }),
    tenants: () => request<{ since: string; tenants: HarnessTenantRow[] }>("/api/harness/tenants"), // [2026-10-11 06:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B25
    tryRun: (accountId: string) => request<{ ok: boolean; job_id?: string; code?: string; message?: string; hint?: string }>("/api/harness/try", { method: "POST", body: JSON.stringify({ account_id: accountId }) }),
  },
  vision: () => request<VisionSettings>("/api/vision"),
  updateVision: (update: {
    mode?: "auto" | "on" | "off";
    sidecarBaseUrl?: string;
    sidecarModel?: string;
    sidecarApiKey?: string;
  }) =>
    request<VisionSettings & { ok: true }>("/api/vision", {
      method: "PATCH",
      body: JSON.stringify(update),
    }),
  testVisionSidecar: () =>
    request<{ ok: boolean; reply?: string; error?: string }>("/api/vision/test", {
      method: "POST",
    }),
  clearVisionSidecar: () =>
    request<VisionSettings & { ok: true }>("/api/vision/sidecar", { method: "DELETE" }),

  // Log toàn hệ thống đọc từ file - chỉ đọc, không có đường xóa
  logs: (q: {
    level?: string;
    scope?: string;
    search?: string;
    limit?: number;
    /** Con trỏ "Xem thêm" - lấy từ `nextCursor` của lần gọi trước */
    before?: string;
  }) => {
    const p = new URLSearchParams();
    if (q.level) p.set("level", q.level);
    if (q.scope) p.set("scope", q.scope);
    if (q.search) p.set("search", q.search);
    if (q.limit) p.set("limit", String(q.limit));
    if (q.before) p.set("before", q.before);
    return request<LogsResponse>(`/api/logs?${p.toString()}`);
  },

  // Trace từng step của lượt agent - chỉ đọc, không có đường sửa/xóa
  traceAll: (before?: number) =>
    request<{ turns: TraceTurnAcrossThreads[]; nextCursor: number | null }>(
      `/api/traces${before ? `?before=${before}` : ""}`,
    ),
  traceTurns: (accountId: string, threadId: string, before?: number) =>
    request<{ turns: TraceTurn[]; nextCursor: number | null }>(
      `/api/traces/${encodeURIComponent(accountId)}/${encodeURIComponent(threadId)}${
        before ? `?before=${before}` : ""
      }`,
    ),
  // [2026-10-08 11:38 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C8 — kèm `meta` (gợi ý kịch bản, gói đã đọc, thang tóm tắt); null với lượt cũ
  traceSteps: (turnId: number) => request<{ steps: TraceStep[]; meta?: TraceTurnMeta | null }>(`/api/traces/turn/${turnId}`),

  imageGen: () => request<ImageGenSettings>("/api/image-gen"),
  updateImageGen: (update: { baseUrl?: string; model?: string; apiKey?: string }) =>
    request<ImageGenSettings & { ok: true }>("/api/image-gen", {
      method: "PATCH",
      body: JSON.stringify(update),
    }),
  // Vẽ thật 1 ảnh nên chậm (~1 phút) và tốn tiền - UI phải nói trước
  testImageGen: () =>
    request<{ ok: boolean; kb?: number; ext?: string; error?: string }>("/api/image-gen/test", {
      method: "POST",
    }),
  clearImageGen: () => request<ImageGenSettings & { ok: true }>("/api/image-gen", { method: "DELETE" }),

  // PHASE-0.85 §Z1.7 - cấu hình nhà cung cấp nền tảng cho TTS/STT/nhạc/video/Apify khi phục vụ tenant
  // S107-C11 — `piapi` đi route riêng (GET /api/platform-media/piapi) để không đổi hợp đồng fixture; client gộp lại thành một view
  // [2026-10-13 09:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C13 — thêm `astrology` (route riêng /astrology như piapi)
  platformMedia: async (): Promise<PlatformMediaView> => ({ ...(await request<Omit<PlatformMediaView, "piapi" | "astrology">>("/api/platform-media")), ...(await request<Pick<PlatformMediaView, "piapi">>("/api/platform-media/piapi")), ...(await request<Pick<PlatformMediaView, "astrology">>("/api/platform-media/astrology")) }),
  toolKeys: () => request<{ rows: ToolKeyRow[] }>("/api/tool-keys"), // [2026-10-13 09:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C13
  platformGatewayStatus: () => request<{ areas: GatewayAreaStatus[] }>("/api/platform-media/gateway-status"), // S107-C11
  updatePlatformMedia: async (section: PlatformMediaSection, update: Record<string, string>) => {
    const r = await request<Omit<PlatformMediaView, "piapi" | "astrology"> & { ok: true; piapi?: PlatformMediaView["piapi"]; astrology?: PlatformMediaView["astrology"] }>(`/api/platform-media/${section}`, {
      method: "PATCH",
      body: JSON.stringify(update),
    });
    return { ...r, piapi: r.piapi ?? (await request<Pick<PlatformMediaView, "piapi">>("/api/platform-media/piapi")).piapi, astrology: r.astrology ?? (await request<Pick<PlatformMediaView, "astrology">>("/api/platform-media/astrology")).astrology } as PlatformMediaView & { ok: true };
  },
  clearPlatformMedia: async (section: PlatformMediaSection) => {
    const r = await request<Omit<PlatformMediaView, "piapi" | "astrology"> & { ok: true; piapi?: PlatformMediaView["piapi"]; astrology?: PlatformMediaView["astrology"] }>(`/api/platform-media/${section}`, { method: "DELETE" });
    return { ...r, piapi: r.piapi ?? (await request<Pick<PlatformMediaView, "piapi">>("/api/platform-media/piapi")).piapi, astrology: r.astrology ?? (await request<Pick<PlatformMediaView, "astrology">>("/api/platform-media/astrology")).astrology } as PlatformMediaView & { ok: true };
  },
  // D85-10 Z8-2/Z8-3 - tạo THẬT 1 mẫu bằng cấu hình nền tảng ĐÃ LƯU. Tốn tiền +
  // chậm (nhạc 40-60 giây, video vài phút) - UI phải nói trước.
  // TTS: đọc 1 câu ngắn (phí theo ký tự). STT: phiên âm 1 giây im lặng sinh tại
  // chỗ (phí 1 giây audio). Apify: chỉ kiểm token + actor MIỄN PHÍ, không chạy actor.
  testPlatformMedia: (section: PlatformMediaSection) =>
    request<PlatformMediaTestResult>(`/api/platform-media/${section}/test`, {
      method: "POST",
    }),

  schedule: {
    list: (accountId: string) =>
      request<{ items: ScheduledJobItem[]; timezone: string }>(
        `/api/schedule?accountId=${encodeURIComponent(accountId)}`,
      ),
    create: (input: {
      accountId: string;
      threadId: string;
      threadType: number;
      name: string;
      kind: ScheduledJobKind;
      payload: string;
      schedule: ScheduleInputPayload;
    }) =>
      request<{ job: ScheduledJobItem; timezone: string }>("/api/schedule", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    update: (
      id: string,
      accountId: string,
      threadId: string,
      patch: { name?: string; payload?: string; schedule?: ScheduleInputPayload; enabled?: boolean },
    ) =>
      request<{ job: ScheduledJobItem; timezone: string }>(`/api/schedule/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ accountId, threadId, ...patch }),
      }),
    remove: (id: string, accountId: string, threadId: string) =>
      request<{ ok: true }>(
        `/api/schedule/${encodeURIComponent(id)}?accountId=${encodeURIComponent(accountId)}&threadId=${encodeURIComponent(threadId)}`,
        { method: "DELETE" },
      ),
    run: (id: string, accountId: string, threadId: string) =>
      request<{ run: ScheduledJobRunItem | null }>(`/api/schedule/${encodeURIComponent(id)}/run`, {
        method: "POST",
        body: JSON.stringify({ accountId, threadId }),
      }),
    runs: (id: string, accountId: string, threadId: string) =>
      request<{ runs: ScheduledJobRunItem[] }>(
        `/api/schedule/${encodeURIComponent(id)}/runs?accountId=${encodeURIComponent(accountId)}&threadId=${encodeURIComponent(threadId)}`,
      ),
  },

  provider: () => request<ProviderSettings>("/api/provider"),
  // `baseUrl: null` = XÓA base URL đang lưu; bỏ trường đi = giữ nguyên. Phải
  // Omit trước rồi mới khai lại: giao với `Partial<ProviderSettings>` thì
  // `string & (string | null)` rút về `string` và `null` bị chặn.
  updateProvider: (
    update: Omit<Partial<ProviderSettings>, "baseUrl"> & { apiKey?: string; baseUrl?: string | null },
  ) =>
    request<ProviderSettings & { ok: true }>("/api/provider", {
      method: "PATCH",
      body: JSON.stringify(update),
    }),
  clearProvider: () => request<{ ok: true }>("/api/provider", { method: "DELETE" }),
  testProvider: () =>
    request<{ ok: boolean; reply?: string; error?: string }>("/api/provider/test", {
      method: "POST",
    }),
};

export type ManagedAccount = {
  id: string;
  label: string;
  enabled: boolean;
  agentId: string;
  allowlist: { mode: "all" | "list"; userIds: string[] };
  groupRequireMention: boolean;
  respondToGroups: boolean;
  groupPassiveListen: boolean;
  autoReactEnabled: boolean;
  autoReactIcon: string;
  typingIndicatorEnabled: boolean;
  disabledTools: string[];
  running: boolean;
  hasCredentials: boolean;
  /** UID Zalo của chủ tài khoản - gate cho tool đọc chéo thread. Rỗng = chưa cấu hình */
  ownerUserId: string;
  /** Cho phép bot TỰ ĐỘNG kick tài khoản nghi spam dồn dập trong nhóm. Mặc định tắt */
  autoKickFloodEnabled: boolean;
};

// [2026-10-24 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-C2 — GET /api/tools/journal-door
export type JournalDoorState = "ready" | "missing" | "old" | "unread";
export type JournalDoorView = {
  ok: true;
  account_id: string;
  owner_agent: boolean;
  door: { state: JournalDoorState; reason: string | null; as_of: string | null; from_site: boolean };
  say: string;
  jobs_7d: number;
  checked_at: string;
};

// [2026-10-24 01:35 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-C3 — GET /api/tools/journal-usage
export type JournalUsageView = {
  days: number;
  turns: number;
  by_fn: Record<string, { calls: number; refused: number; from_pack: number; rows: number; avg_ms: number }>;
  last_error: { fn: string; code: string | null; door: string; at: string } | null;
  truncated: boolean;
};

export type ToolCatalogItem = {
  key: string;
  label: string;
  description: string;
  group: "read" | "action" | "journal"; // [2026-10-24 12:48 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B8
  /** [2026-10-24 12:48 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B8 — brain-api@1 function of a journal tool (Tìm · Đọc · Ghi · Nối) */
  journalRole?: "find" | "get" | "record" | "link";
  // [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U1 — tool-scope@1 view (null = tool chưa có phạm vi)
  scope?: { domain: string; domainLabel: string; flows: string[]; surfaces: string[]; skills: string[] } | null;
  /** [2026-11-13 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-14 B4 — ô của từng ngữ cảnh (ok · na = không áp dụng · owner_only = khoá chỉ chủ) + bậc R0–R3 */
  contexts?: Partial<Record<"zalo.owner" | "zalo.customer" | "zalo.group" | "channel.customer", "ok" | "na" | "owner_only">>;
  risk?: "R0" | "R1" | "R2" | "R3" | null;
  /** Có nút Settings mở modal chuỗi nguồn không */
  hasSettings: boolean;
  /** Hạ tầng đã sẵn sàng chưa (khác bật/tắt per account) - false = model không nhận được tool */
  available: boolean;
  /** Thiếu gì và sửa ở đâu - chỉ có khi available = false */
  unavailableHint?: string;
};

export type SearchSettings = {
  provider: "duckduckgo" | "brave";
  braveApiKeyMasked: string;
  hasBraveApiKey: boolean;
  tavilyApiKeyMasked: string;
  hasTavilyApiKey: boolean;
  /** Che TỪNG key riêng (field nhận nhiều key, mỗi dòng 1 key) - dùng để hiện danh sách đã lưu */
  tavilyApiKeyMaskedList: string[];
  exaApiKeyMasked: string;
  hasExaApiKey: boolean;
  exaApiKeyMaskedList: string[];
  linkupApiKeyMasked: string;
  hasLinkupApiKey: boolean;
  linkupApiKeyMaskedList: string[];
};

export type FetchSettings = { fallbackEnabled: boolean };

export type ReactionIcon = { key: string; emoji: string; label: string };

export type ReasoningEffort = "off" | "low" | "medium" | "high" | "xhigh";

/** Một tham số chỉnh được, mô tả lấy thẳng từ backend nên web không chép lại danh mục */
export type TuningDef = {
  group: string;
  label: string;
  hint: string;
  /** [2026-10-24 03:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-C1 — shown, never written from the dashboard (TURN_CONTEXT_DIAG_REDACT v1) */
  readOnly?: boolean;
} & (
  | { kind: "number"; min: number; max: number; unit?: string }
  | { kind: "boolean" }
  | { kind: "enum"; options: string[] }
  // Danh sách chọn dựng ở trình duyệt bằng Intl.supportedValuesOf("timeZone")
  // thay vì gửi 418 tên zone qua JSON mỗi lần mở trang
  | { kind: "timezone" }
);

export type TuningGroup = { id: string; title: string; hint: string; navHint: string };

export type TuningValue = {
  key: string;
  value: number | boolean | string;
  /** Giá trị khi KHÔNG có dòng đè - dùng để biết lúc nào nên xóa dòng đè thay vì ghi trùng */
  macDinh: number | boolean | string;
  fromEnv: boolean;
};

/** Z8-7: một tham số nhóm "documents", hiệu lực RIÊNG cho một account */
export type AccountTuningItem = {
  key: string;
  /** Giá trị cell-wide hiện tại (trang Cấu hình chung), dùng khi account không đè */
  cellValue: number | boolean | string;
  /** Giá trị hiệu lực của account này (= cellValue nếu không đè) */
  value: number | boolean | string;
  overridden: boolean;
};

export type ManagedAgent = {
  id: string;
  /** exact key_id chủ agent; 0 = agent của cell. > 0 = agent của tenant - nhạc/video/TTS
   *  của agent này đọc cấu hình NỀN TẢNG (trang Tools), không đọc các mục riêng (D85-10) */
  tenantId: number;
  icon: string;
  name: string;
  persona: string;
  modelProvider: LlmProviderKind | null;
  modelName: string | null;
  /** Chỉ có nghĩa khi hasModelApiKey - override provider khác cấu hình chung mới an toàn khi có key riêng */
  modelBaseUrl: string | null;
  /** "sk-abc...xyz" hoặc "chưa cấu hình" - KHÔNG BAO GIỜ là key thật */
  modelApiKeyMasked: string;
  hasModelApiKey: boolean;
  maxSteps: number | null;
  /** Mức suy nghĩ riêng; null = theo mức mặc định ở trang Cấu hình */
  reasoningEffort: ReasoningEffort | null;
  /** Tool agent này KHÔNG dùng - GIAO với danh sách tắt của account */
  disabledTools: string[];
  /** Trần token phần input; null = theo LLM_CONTEXT_WINDOW ở trang Cấu hình */
  contextWindow: number | null;
  /** Apify RIÊNG của agent (tool scrape_social_data). Token che, actor thô */
  apifyTokenMasked: string;
  hasApifyToken: boolean;
  apifyActorFacebook: string;
  apifyActorTiktok: string;
  apifyActorYoutube: string;
  apifyActorShopee: string;
  /** TTS RIÊNG của agent (tool create_voice). Key che, còn lại thô */
  ttsProvider: string;
  ttsBaseUrl: string;
  ttsModel: string;
  ttsVoice: string;
  ttsFormat: string;
  ttsApiKeyMasked: string;
  hasTtsApiKey: boolean;
  /** Che TỪNG key riêng (field nhận nhiều key, mỗi dòng 1 key) - dùng để hiện
   * danh sách đã lưu, không phải bản che của cả chuỗi nhiều dòng dồn lại */
  ttsApiKeyMaskedList: string[];
  /** Chỉ có nghĩa khi ttsProvider="vbee" - header "App-Id" */
  ttsVbeeAppId: string;
  /** Tạo nhạc RIÊNG của agent (tool create_music) - "openrouter" (mặc định,
   *  google/lyria-3-pro-preview, key riêng) hoặc "google-ai-studio"
   *  (lyria-3-clip-preview|lyria-3.5, DÙNG CHUNG key với TTS - không có
   *  musicApiKeyMasked/hasMusicApiKey riêng cho nhánh này) */
  musicProvider: string;
  musicModel: string;
  musicVoice: string;
  musicFormat: string;
  musicApiKeyMasked: string;
  hasMusicApiKey: boolean;
  /** Tạo video RIÊNG của agent (tool create_video, bytedance/seedance-2.0-mini qua OpenRouter). Key che, còn lại thô */
  videoModel: string;
  videoApiKeyMasked: string;
  hasVideoApiKey: boolean;
  /** STT RIÊNG của agent (phiên âm tin nhắn thoại ĐẾN, không phải tool). Key che, còn lại thô */
  sttBaseUrl: string;
  sttModel: string;
  sttApiKeyMasked: string;
  hasSttApiKey: boolean;
  /** Nút gạt RIÊNG - tắt thì KHÔNG xoá base URL/model/key đã lưu, chỉ tạm ngưng */
  sttEnabled: boolean;
  isDefault: boolean;
  accountCount: number;
};

export type MemoryFactItem = {
  id: number;
  accountId: string;
  subjectId: string;
  content: string;
  learnedInThreadId: string;
  learnedInGroup: boolean;
  createdAt: string;
  /** [2026-10-08 07:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-MEM-H4 — chờ đẩy lên website */
  pendingPush?: boolean;
};

/** [2026-10-08 07:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-MEM-H4 — trạng thái ghi nhớ dài hạn ở website của một số */
export type MemorySiteStatus = {
  ownerAgent: boolean;
  uidVerified: boolean;
  listing: "ok" | "failed" | "no_owner";
  tools: { save: boolean; recall: boolean; forget: boolean };
  pending: number;
  onCell: number;
};

export type ProviderSettings = {
  provider: LlmProviderKind;
  baseUrl: string;
  model: string;
  apiKeyMasked: string;
  hasOverride: boolean;
};

// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B7 — /api/harness (không bao giờ có giá trị bí mật, chỉ cờ "đã đặt")
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B14 — reason (lý do partial).
export type HarnessRunView = { job_id: string; account_id?: string; kind?: string; mode?: string; status: string; ladder?: string; error_code?: string; code?: string | null; cap_reason?: string; reason?: string | null; created_at?: string; duration_s?: number; tool_calls?: number; cost_usd?: number; case_id?: string };
// [2026-10-11 06:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B25 — bảng theo doanh nghiệp (số liệu hôm nay)
export type HarnessTenantRow = {
  tenant_id: number;
  jobs: Record<string, number>;
  cost_usd: number;
  tokens: { in: number; out: number };
  duration_s: { p50: number | null; p95: number | null };
  top_errors: { code: string; n: number }[];
  queue: { running: number; queued: number };
  paused_until: string | null;
  limits: { jobs_per_day: number; cost_per_day_usd: number; source: "cell" | "plan" };
};
export type HarnessState = {
  status: "ready" | "paused" | "off";
  enabled: boolean;
  runner: boolean;
  runner_kind?: "native" | "openclaw"; // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B14 (D101-17)
  ops_paused_until: string | null;
  container: { base_url_set: boolean; gateway_token_set: boolean; mcp_token_set: boolean; model: string };
  queue: { running: number; queued: number; concurrency: number; queue_max: number };
  // [2026-10-11 04:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B18 — + trần gốc theo tenant (gói Hub chỉ hạ thấp hơn)
  caps: { jobs_per_day: number; job_timeout_s: number; cost_per_job_usd: number; cost_per_day_usd: number; vps_fails_per_hour: number; tenant_jobs_per_day?: number; tenant_cost_per_day_usd?: number };
  vps_fails_last_hour: number;
  recent: HarnessRunView[];
};

export type VisionSettings = {
  /** Model chính có đọc được ảnh không: auto = tự hỏi router */
  mode: "auto" | "on" | "off";
  sidecar: {
    baseUrl: string;
    model: string;
    apiKeyMasked: string;
    /** apiKeyMasked trống vẫn ra chuỗi "chưa cấu hình" nên phải có cờ riêng */
    hasApiKey: boolean;
    configured: boolean;
  };
  /**
   * Chế độ ảnh đang hiệu lực: native = model tự đọc, describe = sidecar mô tả,
   * hybrid = combo nhận cả pixel + mô tả, blind = bỏ ảnh
   */
  imageMode: "native" | "describe" | "hybrid" | "blind";
};

/** Một lượt agent trong danh sách trace */
export type TraceTurn = {
  id: number;
  totalTokens: number;
  steps: number;
  /** Số step THỰC SỰ có trace - lệch với `steps` nghĩa là trace bị tắt giữa chừng */
  stepCount: number;
  createdAt: string;
};

/** Một dòng log. `level` là SỐ theo quy ước pino: 20 debug, 30 info, 40 warn, 50 error */
export type LogEntry = {
  time: number;
  level: number;
  scope: string;
  msg: string;
  /** Trường phụ (threadId, accountId, err...) - chỗ chứa ngữ cảnh */
  fields: Record<string, unknown>;
};

export type LogsResponse = {
  entries: LogEntry[];
  /** Scope có trong log - dựng ô lọc từ đây, không hardcode */
  scopes: string[];
  /** Con trỏ cho lần "Xem thêm" kế tiếp; `null` = đã hết log */
  nextCursor: string | null;
  /** true khi LOG_FILE_ENABLED tắt: không có file để đọc */
  disabled: boolean;
  hint?: string;
};

/** Lượt agent kèm thông tin hội thoại - cho trang Trace gộp mọi hội thoại */
export type TraceTurnAcrossThreads = TraceTurn & {
  accountId: string;
  threadId: string;
  /** Tên hội thoại, rơi về threadId khi chưa có tên */
  displayName: string;
};

/** Một step trong lượt agent: model nói gì, gọi tool nào với tham số gì */
export type TraceStep = {
  stepNumber: number;
  /**
   * Lần chạy thứ mấy trong cùng lượt. > 1 nghĩa là bot đã phải chạy lại (router
   * trả rỗng, hoặc dựng lại input không kèm ảnh) - step đánh số lại từ 1 nên
   * không có trường này thì trace đọc ra 1,1,2,2,3,3 trông như model lặp.
   */
  attempt: number;
  text: string;
  /** Rỗng với model không phơi chuỗi suy nghĩ (OpenAI); có với DeepSeek */
  reasoning: string;
  toolCalls: { name: string; input: string }[];
  /** `hong` do `summarizeStep` gắn - nhánh HỎNG của tool, không phải kết quả thường */
  toolResults: { name: string; output: string; hong?: boolean }[];
  /** Tool chạy lỗi - SDK để ở content, không vào toolResults nên từng bị mù hẳn */
  toolErrors: { name: string; error: string }[];
  finishReason: string;
  /** Nhà cung cấp báo tham số bị bỏ qua - chỗ hay lộ lỗi âm thầm */
  warnings: string[];
  inputTokens: number;
  outputTokens: number;
};

/**
 * Cấu hình tool vẽ ảnh. Không có trường "mode" như vision vì không tự dò được:
 * /v1/models của router chỉ liệt kê model chat, model vẽ ảnh nằm ở registry
 * riêng nên người dùng phải tự gõ tên model.
 */
export type ImageGenSettings = {
  baseUrl: string;
  model: string;
  apiKeyMasked: string;
  /** apiKeyMasked trống vẫn ra chuỗi "chưa cấu hình" nên phải có cờ riêng */
  hasApiKey: boolean;
  configured: boolean;
};

/**
 * PHASE-0.85 §Z1.7 - cấu hình nhà cung cấp NỀN TẢNG cho TTS/STT/nhạc/video/
 * Apify khi phục vụ TENANT (D-L12(a), R-PF-9: tenant không mang khoá nhà cung
 * cấp riêng). Khác các mục Agents (khoá theo từng "nhân sự"), đây là MỘT bộ
 * khoá dùng chung cho MỌI tenant - chỉ chủ cell (trang dashboard này) sửa được.
 */
/** Kết quả nút Test ở Settings dòng tool (D85-10) - trường nào có tuỳ mục */
export type PlatformMediaTestResult = {
  ok: boolean;
  kb?: number;
  ext?: string;
  error?: string;
  /** STT: transcript (rỗng là hợp lệ với mẫu im lặng) */
  text?: string;
  /** Apify: tài khoản của token */
  username?: string;
  actors?: { platform: string; actorId: string; ok: boolean; status: number }[];
};

// [2026-10-13 07:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C11 — khoá PiAPI + bảng trạng thái cổng cell
export type PlatformMediaSection = "tts" | "stt" | "music" | "video" | "piapi" | "apify" | "astrology"; // [2026-10-13 09:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C13

export type GatewayAreaStatus = { area: string; label: string; ready: boolean; fill: string };

export type PlatformMediaView = {
  tts: { provider: string; baseUrl: string; model: string; voice: string; format: string; apiKeyMasked: string; hasApiKey: boolean; configured: boolean };
  stt: { baseUrl: string; model: string; apiKeyMasked: string; hasApiKey: boolean; configured: boolean };
  music: { provider: string; model: string; voice: string; format: string; apiKeyMasked: string; hasApiKey: boolean; configured: boolean };
  video: { model: string; apiKeyMasked: string; hasApiKey: boolean; configured: boolean };
  piapi: { apiKeyMasked: string; hasApiKey: boolean; configured: boolean };
  astrology: { faa2ApiKeyMasked: string; hasFaa2ApiKey: boolean; faaApiKeyMasked: string; hasFaaApiKey: boolean; hasApiKey: boolean; configured: boolean }; // [2026-10-13 09:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C13
  apify: { tokenMasked: string; hasToken: boolean; actorFacebook: string; actorTiktok: string; actorYoutube: string; actorShopee: string; configured: boolean };
};

// ===== Lịch hẹn (scheduler) =====

export type ScheduledJobKind = "message" | "agent";
export type ScheduleKind = "once" | "every" | "cron";
export type JobRunStatus = "running" | "ok" | "silent" | "skipped" | "error" | "interrupted";

/** Khớp 1-1 với `ScheduleInput` phía server (`schedule-parser.ts`) - gửi thẳng, không chuyển đổi */
export type ScheduleInputPayload =
  | { kind: "once"; date: string; time: string }
  | { kind: "once"; inMinutes: number }
  | { kind: "every"; minutes: number }
  | { kind: "cron"; expr: string };

export type ScheduledJobItem = {
  id: string;
  accountId: string;
  threadId: string;
  threadType: number;
  name: string;
  kind: ScheduledJobKind;
  payload: string;
  scheduleKind: ScheduleKind;
  runAt: string | null;
  everyMinutes: number | null;
  cronExpr: string | null;
  timezone: string;
  enabled: boolean;
  nextRunAt: string | null;
  lastRunAt: string | null;
  /** Gồm cả 'blocked' (chặn ở preflight: account rớt phiên, bot tắt cho thread) - không nằm trong JobRunStatus */
  lastStatus: string | null;
  lastError: string | null;
  runCount: number;
  maxRuns: number | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type ScheduledJobRunItem = {
  id: number;
  jobId: string;
  /** Link sang trang Trace khi có giá trị (chỉ job kind='agent' mới có) */
  turnId: number | null;
  status: JobRunStatus;
  detail: string;
  deliveredChars: number;
  startedAt: string;
  finishedAt: string | null;
};

// ===== [2026-10-08 11:38 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C1…C8 — Client & MCP (khớp tay với src/server/routes/client-mcp-routes.ts) =====

/** Meta một lượt cho trang Trace (S94-C8) - không nội dung, không id */
export type TraceTurnMeta = {
  // [2026-10-11 06:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B23 — việc nghiên cứu sâu lượt này đã mở
  harness_jobs?: { job_id: string; status: string; kind: string | null; code: string | null }[];
  scenario_hint?: { pack_version: string; would: string; publish_intent: boolean; channels: string[]; matches: { slug: string; score: number; strength: string; status: string }[] };
  ladder?: { chars: number; levels: Record<string, boolean>; dropped: string[] };
  packs_read?: { kind: string; version: string; as_of: string }[];
  scenario_pack?: { version: string; fetched_at: string | null; site_newer_after_turn: boolean; site_newer_at: string | null };
  /** [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-CU2 — bước "Tư vấn" (meta.consult) */
  consult?: TraceConsultMeta;
};

/** [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-CU2 — khớp tay với ConsultMetaTrace (src/brain-core/trace/turn-meta.ts) */
export type TraceConsultMeta = {
  domain: string;
  step_reached: number;
  questions_asked: number;
  restated: boolean;
  tool: string;
  ms: number;
  candidates: { ref: string; score: number; basis: string; excluded: boolean }[];
  threshold: number;
  picked: string[];
  next_tool: string;
};

export type ClientMcpNumber = { account_id: string; platform: "zalo" | "wp"; group: string; label: string };
export type ClientMcpAttention = "site_newer" | "mcp_error" | "capped" | "owner_mismatch" | "not_configured" | "pack_error";
export type ClientMcpRow = {
  tenant_id: number;
  client: { domain: string; key: string; key_id: number; plan: string };
  numbers: ClientMcpNumber[];
  mcp: { ok: boolean | null; tools: number | null; last_list_at: string | null; last_error_code: string | null; failures_5m: number };
  packs: { ok: boolean | null; total: number; bytes: number; cap: number; capped: boolean };
  scenarios: { count: number; not_configured: number; compare: "site_newer" | "match" | "none" };
  last_sync_at: string | null;
  attention: ClientMcpAttention[];
};
export type ClientMcpList = {
  totals: { clients: number; numbers: number; mcp_5m: number; failures_5m: number; timeouts_5m: number; packs: number; pack_bytes: number; pack_cap: number; scenarios: number; not_configured: number; attention: number };
  clients: ClientMcpRow[];
};
export type ClientMcpDetail = {
  tenant_id: number;
  client: ClientMcpRow["client"];
  numbers: ClientMcpNumber[];
  account: ClientMcpNumber;
  owner: { has_principal: boolean; staff: number };
  totals: {
    mcp: { calls_5m: number; failures_5m: number; timeouts_5m: number; list_failures_5m: number; /** [2026-10-08 07:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-11 — chỉ số này */ number?: { calls_5m: number; failures_5m: number; timeouts_5m: number; last_error_code: string | null } };
    tools: { owner: number | null; system: number; guest: number; listed_at: string | null; reachable: boolean | null; last_error_code: string | null };
    packs: { count: number; bytes: number; cap: number };
    scenarios: { count: number; not_configured: number; version: string; site_newer: boolean };
    matches_24h: { total: number; ran: number; ignored: number };
  };
  last: { invalidate: string | null; pack_sync: string | null; tools_list: string | null };
};
export type ClientMcpPrincipal = "owner" | "staff" | "guest";
// [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-CU1 — + group (knowledge/action), roles (vai site khai), input_schema
export type ClientMcpTool = { name: string; title: string; kind: "read" | "write"; visible: "model" | "system"; params: { name: string; required: boolean }[]; calls_24h: number; confirm: string; can_test: boolean; group?: string; roles?: string[]; input_schema?: Record<string, unknown> };
export type ClientMcpTools = { principal: ClientMcpPrincipal; available: boolean; reason?: string; ok: boolean | null; code?: string; listed_at: string | null; cached: boolean; ttl_ms?: number; tools: ClientMcpTool[] };
export type ClientMcpPackStatus = "ok" | "not_modified" | "capped" | "owner_mismatch" | "hub_unreachable" | "site_has_no_source" | "site_newer" | "never_pulled";
// [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-CU1 — + cap (trần riêng của loại, catalog_map 32 KB)
export type ClientMcpPack = { kind: string; mode: string; scope: "number" | "owner" | "person" | "base"; version: string; as_of: string; fetched_at: string; items: number; bytes: number; status: ClientMcpPackStatus; cap?: number };
export type ClientMcpPacks = { cap_bytes: number; tenant_bytes: number; last_sync_at: string | null; items: ClientMcpPack[]; missing: { kind: string; mode: string; status: ClientMcpPackStatus }[] };
export type ClientMcpScenario = {
  slug: string;
  name: string;
  one_line: string;
  status: "usable" | "not_configured";
  missing: { key: string; label: string; who_fixes: string }[];
  roles: string[];
  audience: string;
  keywords: string[];
  inputs: { name: string; required: boolean; label?: string; type?: string; source?: string; ask?: string }[];
  effects: string[];
  item_rev: string;
  target: { kind: string; label: string } | null;
  matches_24h: number;
};
export type ClientMcpScenarios = { pack: { version: string; as_of: string; fetched_at: string; stale: boolean } | null; site_newer: boolean; items: ClientMcpScenario[]; code?: string };
export type ClientMcpDryRun = {
  ok: boolean;
  account_id: string;
  pack: { version: string; as_of: string };
  publish_intent: boolean;
  channels: string[];
  matches: { slug: string; score: number; strength: string; status: string; target: string | null }[];
  would: string;
  asks: string[];
  hint_block: string;
  say: string;
  code?: string;
};
export type ClientMcpLogKind = "invalidate" | "pack_sync" | "tools_list" | "job_result" | "job_due" | "scenario_match"; // [2026-10-08 07:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-11
export type ClientMcpLogRow = { at: string; kind: ClientMcpLogKind; ok: boolean; detail: Record<string, unknown> };
export type ClientMcpLog = { tenant_id: number; client: string; account_id: string; kind: string; kinds: ClientMcpLogKind[]; items: ClientMcpLogRow[] };

const accQ = (accountId?: string) => (accountId ? `account_id=${encodeURIComponent(accountId)}` : "");

export const clientMcpApi = {
  list: () => request<ClientMcpList>("/api/client-mcp"),
  detail: (tenantId: number, accountId?: string) => request<ClientMcpDetail>(`/api/client-mcp/${tenantId}?${accQ(accountId)}`),
  pull: (tenantId: number, accountId: string) =>
    request<{ ok: boolean; report: { code: string; pulled: string[]; unchanged: string[]; errors: { kind: string; code: string }[]; capped: boolean }; tools_invalidated: number }>(
      `/api/client-mcp/${tenantId}/pull`,
      { method: "POST", body: JSON.stringify({ account_id: accountId }) },
    ),
  tools: (tenantId: number, accountId: string, principal: ClientMcpPrincipal, refresh = false) =>
    request<ClientMcpTools>(`/api/client-mcp/${tenantId}/tools?${accQ(accountId)}&principal=${principal}${refresh ? "&refresh=1" : ""}`),
  callTest: (tenantId: number, accountId: string, name: string, args: Record<string, unknown>, principal: ClientMcpPrincipal) =>
    request<{ ok: boolean; ms: number; code?: string; message?: string; result?: unknown; redacted?: boolean; bytes?: number }>(`/api/client-mcp/${tenantId}/tools/call-test`, {
      method: "POST",
      body: JSON.stringify({ account_id: accountId, name, args, principal }),
    }),
  packs: (tenantId: number, accountId: string) => request<ClientMcpPacks>(`/api/client-mcp/${tenantId}/packs?${accQ(accountId)}`),
  packSample: (tenantId: number, accountId: string, kind: string) =>
    request<{ kind: string; version: string; total: number; redacted: boolean; items: unknown[] }>(`/api/client-mcp/${tenantId}/packs/${encodeURIComponent(kind)}/sample?${accQ(accountId)}`),
  scenarios: (tenantId: number, accountId: string) => request<ClientMcpScenarios>(`/api/client-mcp/${tenantId}/scenarios?${accQ(accountId)}`),
  dryRun: (tenantId: number, accountId: string, text: string, role: ClientMcpPrincipal) =>
    request<ClientMcpDryRun>(`/api/client-mcp/${tenantId}/dry-run`, { method: "POST", body: JSON.stringify({ account_id: accountId, text, role }) }),
  log: (tenantId: number, accountId: string, kind: ClientMcpLogKind | "", limit = 100) =>
    request<ClientMcpLog>(`/api/client-mcp/${tenantId}/log?${accQ(accountId)}${kind ? `&kind=${kind}` : ""}&limit=${limit}`),
  // [2026-10-12 01:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P26/P27 — lần gọi gần nhất · lượt gần đây · việc MPR
  calls: (tenantId: number, accountId: string, tool?: string) =>
    request<ClientMcpCalls>(`/api/client-mcp/${tenantId}/calls?${accQ(accountId)}${tool ? `&tool=${encodeURIComponent(tool)}` : ""}`),
  turns: (tenantId: number, accountId: string, limit = 20) => request<ClientMcpTurns>(`/api/client-mcp/${tenantId}/turns?${accQ(accountId)}&limit=${limit}`),
  deepJobs: (tenantId: number, accountId: string) => request<ClientMcpDeepJobs>(`/api/client-mcp/${tenantId}/deep-jobs?${accQ(accountId)}`),
};

// [2026-10-12 01:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P26/P27
export type ClientMcpCall = {
  at: string; tool: string; turnId: string; guest: boolean; ms: number;
  args: Record<string, string | number | boolean | number[] | string[] | null>;
  result: { ok: boolean; code?: string; items?: number; bytes: number; as_of?: string };
  sample?: string; redacted: boolean;
};
export type ClientMcpCalls = { account_id: string; tool: string | null; samples_enabled: boolean; max: number; items: ClientMcpCall[] };
export type ClientMcpTurn = {
  id: number; at: string; thread: string; role: string;
  chain: { tool: string; input: string; output: string; hong: boolean }[];
  mcp_calls: { tool: string; ms: number; ok: boolean; degraded: boolean; args?: Record<string, unknown>; items?: number; bytes?: number; code?: string; as_of?: string }[];
};
export type ClientMcpTurns = { account_id: string; items: ClientMcpTurn[] };
export type ClientMcpDeepJob = {
  jobId: string; tenantId: number; accountId: string; vertical: string; question: string; notebookIds: number[]; routeRule: string; via: string;
  status: "queued" | "done" | "failed" | "cancelled" | "lost"; traceId: string; citations: number; answerChars: number; durationS: number; errorCode: string;
  createdAt: string; finishedAt: string | null; overdue: boolean; waitingS: number;
};
export type ClientMcpDeepJobs = { account_id: string; overdue_s: number; summary: { queued: number; done: number; failed: number; cancelled: number; lost: number; overdue: number }; items: ClientMcpDeepJob[] };

// ===== [2026-10-08 11:38 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-10 — trang Memory theo cây client › kênh › tầng =====

export type MemoryScopeKey = "client" | "channel" | "group" | "thread" | "person";
export type MemoryLevelCount = Record<MemoryScopeKey, { rows: number; bytes: number }>;
export type MemoryCellBytes = { chunks: number; memories: number; packs: number; summaries: number; ladder: number; mcpCache: number; total: number };
export type MemorySummaryTiles = {
  tenants: number;
  ladder: { rows: number; bytes: number };
  facts: number;
  packBytes: number;
  grounded24h: { grounded: number; total: number; percent: number | null };
  guidePercent: number;
  maxChars: Record<MemoryScopeKey, number>;
};
export type MemoryTenantRow = { tenantId: number; client?: { tenantId: number; key: string; domain: string; label: string }; channels: number; cell: MemoryCellBytes; ladder: MemoryLevelCount };
export type MemoryChannelRow = { accountId: string; label: string; platform: string; levels: MemoryLevelCount; facts: number; threads: { total: number; summarized: number; bytes: number } };
export type MemoryLadderItem = { scope: MemoryScopeKey; scopeLabel: string; chars: number; cap: number; asOf: string; updatedAt: string; summary: string; redacted: boolean };
export type MemoryAllocation = { tenantId: number; cell: MemoryCellBytes; ladder: MemoryLevelCount; guidePercent: number; siteBytes?: number | null; percent?: number | null; overGuide?: boolean };

export const memoryTreeApi = {
  summary: () => request<MemorySummaryTiles>("/api/memories/summary"),
  tenants: (page = 0) => request<{ items: MemoryTenantRow[]; hasMore: boolean; total: number }>(`/api/memories/tenants?page=${page}`),
  channels: (tenantId: number) =>
    request<{ client?: MemoryTenantRow["client"]; groups: { group: string; label: string; channels: MemoryChannelRow[] }[] }>(`/api/memories/channels?tenantId=${tenantId}`),
  ladder: (accountId: string) => request<{ items: MemoryLadderItem[] }>(`/api/memories/ladder?accountId=${encodeURIComponent(accountId)}`),
  allocation: (tenantId: number, site = false) => request<MemoryAllocation>(`/api/memories/allocation?tenantId=${tenantId}${site ? "&site=1" : ""}`),
};

// [2026-10-13 09:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C13 — dòng của bảng Cấu hình › Khoá công cụ (khớp ToolKeyRow ở src/llm-gateway/ops/tool-keys-overview.ts)
export type ToolKeyEditor =
  | { kind: "link"; to: string }
  | { kind: "search" }
  | { kind: "image" }
  | { kind: "vision" }
  | { kind: "platform"; tab: PlatformMediaSection };
export type ToolKeyRow = {
  id: string;
  label: string;
  configured: boolean;
  masked: string[];
  areas: GatewayAreaStatus[];
  note: string;
  editor: ToolKeyEditor;
};
