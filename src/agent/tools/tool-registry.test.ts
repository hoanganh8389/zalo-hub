import assert from "node:assert/strict";
import type { ToolAxisScope } from "../turn-axis.js";
import { after, before, describe, it, mock } from "node:test";
import type { API } from "zca-js";
import { fakeAgentProfile } from "../../shared/fake-agent-profile.js";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

// Kéo theo env + DB nên phải setupTestEnv trước, import động sau
let dataDir: string;
let registry: typeof import("./tool-registry.js");
let visionStore: typeof import("../../config/runtime-vision-settings.js");
let imageStore: typeof import("../../config/runtime-image-settings.js");
let tuning: typeof import("../../config/runtime-tuning-settings.js");

before(async () => {
  dataDir = setupTestEnv();
  registry = await import("./tool-registry.js");
  visionStore = await import("../../config/runtime-vision-settings.js");
  imageStore = await import("../../config/runtime-image-settings.js");
  tuning = await import("../../config/runtime-tuning-settings.js");
});

after(async () => {
  const { closeDatabase } = await import("../../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

/**
 * build() không gọi API lúc dựng schema nên stub rỗng là đủ.
 *
 * Hai danh sách tắt RỜI NHAU vì đó chính là thứ cần kiểm: `disabledTools` là
 * chính sách của nick Zalo, `agentDisabled` là năng lực của agent, và tool dùng
 * được là phần không bên nào tắt.
 */
function makeContext(
  disabledTools: string[],
  agentDisabled: string[] = [],
  ttsConfigured = false,
  musicConfigured = false,
  videoConfigured = false,
) {
  return {
    port: { surface: "zalo_personal" as const, zalo: {} as API },
    account: {
      id: "acc-test",
      label: "Test",
      enabled: true,
      agentId: "agent-test",
      allowlist: { mode: "all" as const, userIds: [] },
      groupRequireMention: true,
      respondToGroups: true,
      groupPassiveListen: true,
      autoReactEnabled: true,
      autoReactIcon: "heart",
      typingIndicatorEnabled: true,
      disabledTools,
      // PHASE-0.87: lượt của chủ nhắn riêng ⇒ đủ catalog (tool chỉ-chủ có cổng ownerGate theo người gửi)
      ownerUserId: "owner-1",
      autoKickFloodEnabled: false,
      tenantId: 0,
      mode: "auto" as const,
      officeHours: null,
      pauseOnManualReply: false,
      aiEnabled: true,
      status: "connected" as const,
      zaloUid: "",
      draining: false,
    },
    // Dùng fixture chung thay vì chép literal: thêm trường mới vào AgentProfile
    // thì chỉ sửa một chỗ, và không có file nào âm thầm thiếu trường.
    // `ttsConfigured`/`musicConfigured`/`videoConfigured` bật cấu hình RIÊNG
    // của agent để create_voice/create_music/create_video thoát gate available
    // (mặc định tắt -> cả ba nằm trong GATED_TOOLS).
    agent: fakeAgentProfile({
      disabledTools: agentDisabled,
      ...(ttsConfigured
        ? { ttsBaseUrl: "https://tts.test", ttsModel: "tts-1", ttsApiKey: "sk-tts" }
        : {}),
      ...(musicConfigured ? { musicModel: "google/lyria-3-pro-preview", musicApiKey: "sk-or-x" } : {}),
      ...(videoConfigured ? { videoModel: "bytedance/seedance-2.0-mini", videoApiKey: "sk-or-x" } : {}),
    }),
    message: { threadId: "t-1", threadType: 0, senderId: "owner-1", isGroup: false } as never,
    batch: [],
  };
}

async function unconfigureSidecar(): Promise<void> {
  await visionStore.updateVisionSettings({ sidecarBaseUrl: "", sidecarModel: "", sidecarApiKey: "" });
}

async function configureSidecar(): Promise<void> {
  await visionStore.updateVisionSettings({
    sidecarBaseUrl: "https://gemini.test/v1beta/openai",
    sidecarModel: "gemini-3.5-flash-lite",
    sidecarApiKey: "AIza-x",
  });
}

/** Các tool chỉ vào schema khi hạ tầng riêng của chúng đã sẵn sàng
 * (scrape_social_data + create_voice gate theo cấu hình RIÊNG của agent) */
const GATED_TOOLS = [
  "biz_query", // [2026-11-13 08:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 7 — chỉ có khi CORE_TOOLSET=on + có mode biz
  "read_image",
  "create_image",
  "scrape_social_data",
  "create_voice",
  "create_music",
  "create_video",
  "create_photo_video", // [2026-10-14 10:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B4: chỉ vào schema khi MoneyPrinter bật (MONEYPRINTER_API_KEY) — mặc định test không có
];

/** PHASE-0.87: tool nền (không có `mode`) - tool của khối Owner Agent chỉ vào schema ở lượt chủ + đúng mode */
// Tool theo ngữ cảnh lượt (mode của chủ, notebook Guru tại cell) không có trong context mặc định của các test này
const baseKeys = (): string[] => registry.TOOL_DEFINITIONS.filter((d) => !d.mode && !d.turnAvailable).map((d) => d.key);

async function configureImageGen(): Promise<void> {
  await imageStore.updateImageSettings({
    baseUrl: "https://router.test",
    model: "cx/gpt-5.5-image",
    apiKey: "sk-x",
  });
}

describe("tool-registry", () => {
  it("mặc định (không tắt gì) build đủ catalog TRỪ các tool chưa có hạ tầng", async () => {
    await unconfigureSidecar();
    await imageStore.clearImageSettings();
    const tools = registry.buildAgentTools(makeContext([]));
    const expected = baseKeys().filter((k) => !GATED_TOOLS.includes(k));
    assert.deepEqual(Object.keys(tools).sort(), expected.sort());
    // Các tool cốt lõi phải có mặt - đổi key là model "mất trí nhớ" về tool
    for (const key of ["get_datetime", "web_search", "web_fetch", "add_reaction", "send_file"]) {
      assert.ok(tools[key], `thiếu tool ${key}`);
    }
  });

  it("read_image chỉ vào schema khi sidecar đã cấu hình (kiểm mỗi lượt, không cần restart)", async () => {
    await configureSidecar();
    assert.ok(registry.buildAgentTools(makeContext([])).read_image, "có sidecar phải có tool");
    await unconfigureSidecar();
    assert.equal(registry.buildAgentTools(makeContext([])).read_image, undefined);
  });

  it("read_image bị tắt per account thì kể cả có sidecar cũng không vào schema", async () => {
    await configureSidecar();
    const tools = registry.buildAgentTools(makeContext(["read_image"]));
    assert.equal(tools.read_image, undefined);
    await unconfigureSidecar();
  });

  it("tool bị tắt biến mất khỏi schema - model không biết nó tồn tại", async () => {
    const tools = registry.buildAgentTools(makeContext(["web_search", "send_file"]));
    assert.equal(tools.web_search, undefined);
    assert.equal(tools.send_file, undefined);
    assert.ok(tools.get_datetime, "tool không tắt vẫn phải còn");
  });

  it("create_image chỉ vào schema khi đã cấu hình endpoint vẽ ảnh", async () => {
    await imageStore.clearImageSettings();
    assert.equal(registry.buildAgentTools(makeContext([])).create_image, undefined);
    await configureImageGen();
    assert.ok(registry.buildAgentTools(makeContext([])).create_image, "có cấu hình phải có tool");
    await imageStore.clearImageSettings();
  });

  it("create_image bị tắt per account thì kể cả đã cấu hình cũng không vào schema", async () => {
    await configureImageGen();
    assert.equal(registry.buildAgentTools(makeContext(["create_image"])).create_image, undefined);
    await imageStore.clearImageSettings();
  });

  it("schedule_task chỉ vào schema khi SCHEDULER_ENABLED bật (kiểm mỗi lượt, không cần restart)", async () => {
    assert.ok(registry.buildAgentTools(makeContext([])).schedule_task, "mặc định SCHEDULER_ENABLED=true phải có tool");
    await tuning.setTuning("SCHEDULER_ENABLED", false);
    assert.equal(registry.buildAgentTools(makeContext([])).schedule_task, undefined, "tắt cờ thì tool phải biến mất");
    await tuning.setTuning("SCHEDULER_ENABLED", null);
  });

  it("key lạ trong disabledTools không làm crash, không ảnh hưởng tool khác", async () => {
    await unconfigureSidecar();
    await imageStore.clearImageSettings();
    const tools = registry.buildAgentTools(makeContext(["khong-ton-tai"]));
    // 2 tool có điều kiện vắng vì chưa cấu hình, phần còn lại đủ
    assert.equal(Object.keys(tools).length, baseKeys().length - GATED_TOOLS.length);
  });

  // ===== Hai lớp lọc: agent khai năng lực, account áp chính sách =====
  // Bất biến: tool dùng được là phần KHÔNG BÊN NÀO tắt. Không bên nào bật ngược
  // lại được bên kia - nhờ vậy thêm một agent mới không bao giờ nới rộng được
  // quyền của một nick, kể cả khi agent đó được tạo cẩu thả.

  it("agent tắt tool thì mất, dù account bật", async () => {
    const tools = registry.buildAgentTools(makeContext([], ["web_search"]));
    assert.equal(tools.web_search, undefined, "agent tắt phải thắng");
    assert.ok(tools.web_fetch, "tool agent không tắt vẫn phải còn");
  });

  it("account tắt tool thì mất, dù agent bật", async () => {
    const tools = registry.buildAgentTools(makeContext(["web_search"], []));
    assert.equal(tools.web_search, undefined, "account tắt phải thắng");
  });

  it("cả hai cùng tắt một tool cũng chỉ mất một lần, không lỗi", async () => {
    const tools = registry.buildAgentTools(makeContext(["web_search"], ["web_search"]));
    assert.equal(tools.web_search, undefined);
    assert.ok(tools.get_datetime, "phần còn lại không bị ảnh hưởng");
  });

  it("hai bên tắt hai tool KHÁC nhau thì mất cả hai - đây là phép giao, không phải ghi đè", async () => {
    await unconfigureSidecar();
    await imageStore.clearImageSettings();
    const tools = registry.buildAgentTools(makeContext(["send_file"], ["web_search"]));
    assert.equal(tools.send_file, undefined, "account tắt send_file");
    assert.equal(tools.web_search, undefined, "agent tắt web_search");
    // Chứng minh không phải "bên này ghi đè bên kia": nếu ghi đè thì một trong
    // hai tool trên sẽ còn sống.
    assert.equal(
      Object.keys(tools).length,
      baseKeys().length - GATED_TOOLS.length - 2,
      "phải mất ĐÚNG 2 tool",
    );
  });

  it("không bên nào tắt thì đủ bộ - đối chứng cho 4 ca trên", async () => {
    await unconfigureSidecar();
    await imageStore.clearImageSettings();
    const tools = registry.buildAgentTools(makeContext([], []));
    assert.equal(Object.keys(tools).length, baseKeys().length - GATED_TOOLS.length);
  });

  it("key lạ trong danh sách tắt của AGENT cũng không làm crash", async () => {
    await unconfigureSidecar();
    await imageStore.clearImageSettings();
    const tools = registry.buildAgentTools(makeContext([], ["khong-ton-tai-2"]));
    assert.equal(Object.keys(tools).length, baseKeys().length - GATED_TOOLS.length);
  });

  // 30 tool bị loại khỏi lượt theo lịch, 4 nhóm lý do (xem tool-catalog-types.ts):
  // thiếu hạ tầng cho lượt cô lập (add_reaction, read_image, save_memory,
  // schedule_task), gửi thẳng qua enqueueSend nên né được trần ngày
  // (send_file, send_sticker, 3 tool Office (Word/Excel/PowerPoint), PDF, 4
  // tool file văn bản thuần, create_image, create_voice, create_music,
  // create_video, tag_member), không có chủ tài khoản nào đang chat để mà ra
  // lệnh (undo_message), và 10 tool quản trị nhóm cùng lý do (kick/chuyển
  // quyền/duyệt thành viên...).
  const TOOL_LOAI_KHOI_LICH = [
    "biz_query", // [2026-11-13 08:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 7
    "add_reaction",
    // [2026-10-17 11:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B5 — gửi thay chủ: mọi tin phải có lời duyệt của chủ ở một tin sau, job không tự gửi
    "approve_outbound",
    "broadcast_control", // PHASE-0.146 S146-B7
    "find_recipient",
    "send_to_contact",
    // [2026-10-17 11:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT1/CT2 — hợp đồng mẫu: chỉ chủ nhắn riêng; job không tự lưu mẫu / soạn hợp đồng
    // [2026-11-14 07:13 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-15 — contract tools removed
    // [2026-10-17 12:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L6 — ba tool Composio bỏ cổng mode `channel` (Gmail / Drive … là của chính người nối) nên nay là tool KHÔNG-mode: vẫn không chạy trong lượt lịch
    "connected_apps_approve",
    "connected_apps_draft",
    "connected_apps_read",
    // PHASE-0.87 BC-16: notebook_search (scope mine|shop) không gắn một mode - lượt lịch không có
    "notebook_search",
    // PHASE-0.119 S119-B3: read_file (lệch test từ trước PHASE-0.120 - bổ sung cho khớp catalog)
    "read_file",
    "read_image",
    "save_memory",
    "send_channel_card", // PHASE-0.109 S70-2: thẻ của kênh chat, không có trong lượt lịch
    "send_channel_media", // [2026-10-28 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 golden G: ảnh gốc từ Kho trên kênh chat
    "send_order_payment", // PHASE-0.109 S70-3b
    "place_order", // PHASE-0.115 S115-W3
    "schedule_task",
    "send_file",
    "send_sticker",
    "create_word_document",
    "create_excel_file",
    "create_powerpoint_file",
    "create_markdown_file",
    "kick_member",
    "transfer_group_owner",
    "set_group_deputy",
    "list_pending_group_members",
    "review_pending_member",
    "set_group_member_blocked",
    "set_group_invite_link",
    "rename_group",
    "change_group_avatar",
    "pin_group_note",
    "create_html_file",
    "create_csv_file",
    "create_text_file",
    "create_image",
    "create_voice",
    "create_music",
    "create_video",
    "tag_member",
    "undo_message",
    // [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-B4 — gửi thẳng qua enqueueSend như send_file
    "send_product_card",
    "send_site_media", // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.98 S98-M2
    "create_photo_video", // [2026-10-14 10:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B4: việc nền, bộ chạy riêng gửi kết quả — không vào lượt theo lịch
    "group_save", // PHASE-0.124 W2
    "group_compile", // PHASE-0.124 W4: gửi thẳng file (deliverFile)
    "group_track", // PHASE-0.124 W4
    "group_brief", // PHASE-0.124 W1: bậc quyền theo người đang ra lệnh
    "group_secretary", // [2026-10-19 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W1: cần người đang ra lệnh (bậc quyền theo người gửi) + gửi thẳng tin báo vào nhóm
  ];

  it("isolated:true (lượt theo lịch) loại đủ 30 tool kể cả khi hạ tầng/cấu hình đã sẵn sàng", async () => {
    // Cấu hình sidecar + vẽ ảnh + TTS + nhạc + video TRƯỚC để chứng minh các
    // tool đó bị loại vì runsInScheduledTurn, không phải vì thiếu cấu hình -
    // nếu không thì test không phân biệt được vắng do isolated hay do chưa sẵn sàng.
    await configureSidecar();
    await configureImageGen();
    const tools = registry.buildAgentTools({ ...makeContext([], [], true, true, true), isolated: true });
    for (const key of TOOL_LOAI_KHOI_LICH) {
      assert.equal(tools[key], undefined, `lượt theo lịch không được có tool ${key}`);
    }
    // Tool KHÔNG bị loại (vd get_datetime, web_search) vẫn phải còn nguyên
    assert.ok(tools.get_datetime, "tool không liên quan tới isolated vẫn phải có mặt");
    assert.ok(tools.web_search, "web_search không nằm trong danh sách loại");
    await unconfigureSidecar();
    await imageStore.clearImageSettings();
  });

  it("isolated không truyền (mặc định) hoặc false thì đủ cả 30 tool - hành vi lượt tin nhắn không đổi", async () => {
    await configureSidecar();
    await configureImageGen();
    const macDinh = registry.buildAgentTools({ ...makeContext([], [], true, true, true), guruNotebookIds: [1] });
    const roFalse = registry.buildAgentTools({ ...makeContext([], [], true, true, true), guruNotebookIds: [1], isolated: false });
    for (const tools of [macDinh, roFalse]) {
      // [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-B4 — send_product_card còn cần lượt có công cụ tìm sản phẩm của website (turnAvailable), kiểm ở site-tool-consult.test.ts
      for (const key of TOOL_LOAI_KHOI_LICH.filter((k) => !k.startsWith("connected_apps_") /* cần lượt có người (chủ / nhân sự), không có ở lượt không-axis */ && k !== "send_product_card" && k !== "send_channel_card" && k !== "send_channel_media" && k !== "send_order_payment" && k !== "place_order" && k !== "send_site_media" && k !== "create_photo_video" && k !== "biz_query" /* PHASE-001 nhóm 7: chỉ khi CORE_TOOLSET=on */)) {
        assert.ok(tools[key], `${key} phải còn khi không cô lập (đã cấu hình đủ hạ tầng)`);
      }
    }
    await unconfigureSidecar();
    await imageStore.clearImageSettings();
  });

  it("runsInScheduledTurn khai đúng false cho đúng các tool trong TOOL_LOAI_KHOI_LICH, còn lại mặc định undefined (coi như true)", async () => {
    // PHASE-0.87: tool của khối Owner Agent (có `mode`) cũng runsInScheduledTurn:false - kiểm riêng ở describe dưới
    const bịLoại = registry.TOOL_DEFINITIONS.filter((t) => t.runsInScheduledTurn === false && !t.mode).map((t) => t.key);
    assert.deepEqual(bịLoại.sort(), [...TOOL_LOAI_KHOI_LICH].sort());
  });

  it("catalog: key duy nhất, đủ metadata cho UI, nhóm hợp lệ", async () => {
    const keys = registry.TOOL_DEFINITIONS.map((t) => t.key);
    assert.equal(new Set(keys).size, keys.length, "key tool phải duy nhất");
    for (const def of registry.TOOL_DEFINITIONS) {
      assert.ok(def.label && def.description, `tool ${def.key} thiếu label/description cho UI`);
      assert.ok(["read", "action", "journal"].includes(def.group)); // [2026-10-24 12:48 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B8
    }
  });
});

/** PHASE-0.87 (owner-agent-block@1 §3): tool có `mode` chỉ vào schema khi lượt CHỦ + mode được cấp */
describe("tool-registry - khối Owner Agent", () => {
  const scope = () => ({ agent: { disabledTools: [] } as never, account: { disabledTools: [] } });
  const owner = { role: "owner" as const, modes: ["notebook" as const], capture: { files: true, remember: true } };
  const keys = (axis?: ToolAxisScope) =>
    registry.listAvailableTools(scope(), { axis }).map((t) => t.key);

  it("không axis / khách / chủ thiếu mode ⇒ không có tool của chủ; chủ có mode notebook ⇒ có", () => {
    for (const k of [keys(), keys({ ...owner, role: "customer" }), keys({ ...owner, modes: [] })]) {
      assert.ok(!k.includes("notebook_search") && !k.includes("notebook_remember"));
    }
    const o = keys(owner);
    assert.ok(o.includes("notebook_search") && o.includes("notebook_remember"));
  });

  it("capture.remember=false bỏ notebook_remember; lượt lịch (isolated) không bao giờ có tool của chủ", () => {
    assert.ok(!keys({ ...owner, capture: { files: true, remember: false } }).includes("notebook_remember"));
    const iso = registry.listAvailableTools(scope(), { axis: owner, isolated: true }).map((t) => t.key);
    assert.ok(!iso.includes("notebook_search") && !iso.includes("notebook_remember"));
  });

  // BC-4: mỗi mode đúng tool của nó; khách/nhóm không bao giờ có tool dữ liệu của chủ
  const MODE_TOOL = { sales: "biz_sales", orders: "biz_orders", customers: "biz_customer_find", stock: "biz_stock", astro_self: "astro_self" } as const;
  it("BC-4: mode nào ⇒ đúng tool đó; thiếu mode ⇒ tool vắng; khách có đủ mode vẫn không có tool nào", () => {
    const all = Object.values(MODE_TOOL);
    for (const [mode, tool] of Object.entries(MODE_TOOL)) {
      const k = keys({ ...owner, modes: [mode as keyof typeof MODE_TOOL] });
      assert.deepEqual(all.filter((t) => k.includes(t)), [tool], `mode ${mode}`);
    }
    const customer = keys({ ...owner, role: "customer", modes: [...Object.keys(MODE_TOOL), "notebook"] as never });
    assert.deepEqual(all.filter((t) => customer.includes(t)), []);
    for (const t of all) assert.equal(registry.TOOL_DEFINITIONS.find((d) => d.key === t)?.runsInScheduledTurn, false, t);
  });

  it("BC-16: notebook_search - mine khi chủ/nhân sự có mode notebook, shop khi Guru có notebook; khách chỉ shop; lượt lịch không có", async () => {
    const nb = await import("./owner-tools/notebook-search-tool.js");
    const has = (ctx: { guruNotebooks?: boolean; axis?: ToolAxisScope; isolated?: boolean }) =>
      registry.listAvailableTools(scope(), ctx).some((t) => t.key === "notebook_search");
    const customer = { ...owner, role: "customer" as const, modes: [] };
    assert.equal(has({}), false);
    assert.equal(has({ axis: customer }), false, "khách, Guru không có notebook ⇒ không có tool");
    assert.equal(has({ guruNotebooks: true, axis: customer }), true);
    assert.equal(has({ axis: owner }), true);
    assert.equal(has({ guruNotebooks: true, isolated: true }), false);
    const sc = (axis: ToolAxisScope | undefined, guruNotebooks: boolean) => nb.notebookScopes({ axis, guruNotebooks, tenantId: 0 });
    assert.deepEqual(sc(owner, true), ["mine", "shop"]);
    assert.deepEqual(sc(customer, true), ["shop"]);
    assert.deepEqual(sc({ ...customer, modes: ["notebook"] }, true), ["shop"], "khách có mode lạc vẫn không có mine");
    assert.deepEqual(sc({ ...owner, modes: [] }, false), []);
  });

  it("BC-4: gói tenant loại `owner_agent.sales` (allowed:false) ⇒ biz_sales vắng; khoá vắng trong snapshot ⇒ vẫn có", async () => {
    const store = await import("../../brain-core/entitlement/store.js");
    const schema = await import("../../brain-core/entitlement/schema.js");
    const s85 = await import("../../brain-core/s85-fixture.js");
    const KEY = 457;
    const tenantScope = { agent: { disabledTools: [] } as never, account: { disabledTools: [], tenantId: KEY } };
    const ax = { ...owner, modes: ["sales" as const, "stock" as const] };
    const base = s85.s85Body<{ capabilities: Record<string, unknown>; updated_at: string }>("tenant-snapshot.v11");
    await store.putSnapshot(schema.tenantSnapshotSchema.parse({ ...base, key_id: KEY }), Date.now());
    let k = registry.listAvailableTools(tenantScope, { axis: ax }).map((t) => t.key);
    assert.ok(k.includes("biz_sales") && k.includes("biz_stock"), "khoá owner_agent.* vắng ⇒ không chặn");
    const later = new Date(Date.parse(base.updated_at) + 1000).toISOString();
    const denied = { ...base, key_id: KEY, updated_at: later, capabilities: { ...base.capabilities, "owner_agent.sales": { allowed: false, reason: "plan_excludes_mode" } } };
    await store.putSnapshot(schema.tenantSnapshotSchema.parse(denied), Date.now());
    k = registry.listAvailableTools(tenantScope, { axis: ax }).map((t) => t.key);
    assert.ok(!k.includes("biz_sales") && k.includes("biz_stock"));
    await store.deleteSnapshot(KEY);
    store.resetSnapshotCache();
  });
});

/** PHASE-0.85 §Z2 (S85-A2): tenant qua cổng capability (snapshot C85-1) thay danh sách chặn cứng cũ. */
describe("tool-registry - tenant (Z2)", () => {
  const KEY_ID = 456;
  let store: typeof import("../../brain-core/entitlement/store.js");
  let schema: typeof import("../../brain-core/entitlement/schema.js");
  let platform: typeof import("../../config/runtime-platform-media-settings.js");
  let s85: typeof import("../../brain-core/s85-fixture.js");

  before(async () => {
    store = await import("../../brain-core/entitlement/store.js");
    schema = await import("../../brain-core/entitlement/schema.js");
    platform = await import("../../config/runtime-platform-media-settings.js");
    s85 = await import("../../brain-core/s85-fixture.js");
    // Fixture v11 hết hạn lúc 2026-10-01T08:00:00Z (dùng chung với PHP, có checksum - không sửa): ghim đồng hồ (chỉ Date)
    // vào trong hạn của snapshot thay vì để test tự hỏng khi ngày thật trôi qua expires_at
    mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-09-30T09:00:00Z") });
  });

  after(() => {
    mock.timers.reset();
  });

  function tenantContext() {
    const ctx = makeContext([]);
    return { ...ctx, account: { ...ctx.account, tenantId: KEY_ID } };
  }

  it("snapshot v11 (create_image allowed) + registry đã cấu hình ⇒ create_image có trong schema", async () => {
    await configureImageGen();
    const snap = schema.tenantSnapshotSchema.parse({ ...s85.s85Body("tenant-snapshot.v11"), key_id: KEY_ID });
    await store.putSnapshot(snap, Date.now());
    const tools = registry.buildAgentTools(tenantContext());
    assert.ok(tools.create_image, "create_image phải vào schema khi gói cho phép + đã cấu hình vẽ ảnh");
    await imageStore.clearImageSettings();
    await store.deleteSnapshot(KEY_ID);
    store.resetSnapshotCache();
  });

  it("snapshot v11.no-image (create_image.allowed=false) ⇒ create_image KHÔNG có trong schema dù registry đã cấu hình", async () => {
    await configureImageGen();
    const snap = schema.tenantSnapshotSchema.parse({ ...s85.s85Body("tenant-snapshot.v11.no-image"), key_id: KEY_ID });
    await store.putSnapshot(snap, Date.now());
    const tools = registry.buildAgentTools(tenantContext());
    assert.equal(tools.create_image, undefined, "gói free không cho create_image - phải bị chặn trước cả khi xét registry");
    await imageStore.clearImageSettings();
    await store.deleteSnapshot(KEY_ID);
    store.resetSnapshotCache();
  });

  it("chưa từng nhận snapshot nào ⇒ mọi tool có capability đều vắng mặt, tool đọc thường (không capability) vẫn còn", async () => {
    const tools = registry.buildAgentTools(tenantContext());
    assert.equal(tools.create_image, undefined);
    assert.equal(tools.web_search, undefined);
    assert.ok(tools.get_datetime, "tool không tốn phí nhà cung cấp không cần chờ snapshot");
  });

  it("gói cho create_voice (TTS) + đã cấu hình platform_tts_* ⇒ có trong schema, dùng khoá NỀN TẢNG chứ không phải khoá agent", async () => {
    const snap = schema.tenantSnapshotSchema.parse({ ...s85.s85Body("tenant-snapshot.v11"), key_id: KEY_ID });
    await store.putSnapshot(snap, Date.now());
    await platform.updatePlatformTtsSettings({ provider: "openai-compatible", baseUrl: "https://tts.test", model: "tts-1", apiKey: "sk-platform-tts" });
    // Agent CÓ khoá riêng nhưng tenant KHÔNG được dùng khoá đó (D-L12(a)/R-PF-9) - context vẫn build không cấu hình agent.ttsApiKey.
    const tools = registry.buildAgentTools(tenantContext());
    assert.ok(tools.create_voice, "create_voice phải vào schema qua khoá nền tảng, không cần agent.ttsApiKey");
    await platform.clearPlatformTtsSettings();
    await store.deleteSnapshot(KEY_ID);
    store.resetSnapshotCache();
  });
});

/** PHASE-0.87 (R-TAA): tool chỉ-chủ (ownerGate) vắng khỏi schema của mọi lượt không phải chủ - cùng điều kiện cổng lúc gọi */
describe("tool-registry - ownerGate theo người gửi", () => {
  const scope = () => ({ agent: { disabledTools: [] } as never, account: { disabledTools: [] } });
  const gated = () => registry.TOOL_DEFINITIONS.filter((d) => d.ownerGate).map((d) => d.key);
  const keys = (sender: { isOwner: boolean; isGroup: boolean } | undefined) => registry.listAvailableTools(scope(), { sender }).map((t) => t.key);

  it("20 tool có cổng: owner_dm = list_threads/read_thread/undo_message/create_photo_video + 3 tool gửi thay (3 tool hợp đồng mẫu đã bỏ, PHASE-001 S001-15); owner_any = quản trị nhóm", () => {
    const dm = registry.TOOL_DEFINITIONS.filter((d) => d.ownerGate === "owner_dm").map((d) => d.key).sort();
    assert.deepEqual(dm, ["approve_outbound", "broadcast_control", "create_photo_video", "find_recipient", "list_threads", "read_thread", "send_to_contact", "undo_message"] /* [2026-11-14 07:13 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-15 — contract tools removed */); // [2026-10-14 10:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B4
    assert.equal(registry.TOOL_DEFINITIONS.filter((d) => d.ownerGate === "owner_any").length, 11); // PHASE-0.124: + group_secretary (lệnh chủ)
  });

  it("khách 1-1 / người khác trong nhóm ⇒ không tool chỉ-chủ; chủ trong nhóm ⇒ chỉ quản trị nhóm; chủ nhắn riêng ⇒ đủ", () => {
    for (const s of [{ isOwner: false, isGroup: false }, { isOwner: false, isGroup: true }]) {
      assert.deepEqual(keys(s).filter((k) => gated().includes(k)), [], JSON.stringify(s));
    }
    const ownerGroup = keys({ isOwner: true, isGroup: true });
    assert.ok(ownerGroup.includes("kick_member") && !ownerGroup.includes("list_threads") && !ownerGroup.includes("undo_message"));
    const ownerDm = keys({ isOwner: true, isGroup: false });
    assert.ok(ownerDm.includes("list_threads") && ownerDm.includes("kick_member"));
    assert.ok(keys(undefined).includes("list_threads"), "không có người gửi (trang Tools) ⇒ như cũ");
  });

  it("turnSenderOf: UID trống ⇒ không ai là chủ (fail closed như cổng)", () => {
    // [2026-10-19 09:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W1 — + groupAccess (cổng group_tier): chủ luôn có, UID trống thì không
    assert.deepEqual(registry.turnSenderOf({ ownerUserId: "" }, { senderId: "", isGroup: false }), { isOwner: false, isGroup: false, groupAccess: false });
    assert.deepEqual(registry.turnSenderOf({ ownerUserId: "u1" }, { senderId: "u1", isGroup: true }), { isOwner: true, isGroup: true, groupAccess: true });
  });

  it("schema của lượt khách trong nhóm nhỏ hơn rõ rệt (bằng chứng bớt token)", () => {
    const ctx = { ...makeContext([]), account: { ...makeContext([]).account, ownerUserId: "owner-1" }, message: { threadId: "g1", threadType: 1, senderId: "khach-9", isGroup: true } as never };
    const built = registry.buildAgentTools(ctx);
    for (const k of gated()) assert.equal(built[k], undefined, k);
  });
});

/** [2026-10-21 09:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B3 (G127-12) — vì sao tool vắng: một mã cổng cho mỗi lần loại, gộp theo cổng cho trace lượt */
describe("tool-registry - lý do loại tool (PHASE-0.127 S127-B3)", () => {
  const scope = (off: string[] = []) => ({ agent: { disabledTools: [] } as never, account: { disabledTools: off } });
  const owner = { role: "owner" as const, modes: ["notebook" as const], capture: { files: true, remember: true } };

  it("không truyền drops ⇒ kết quả y như trước; có drops ⇒ mỗi tool vắng có đúng một cổng", () => {
    const plain = registry.listAvailableTools(scope(["get_datetime"]), { axis: owner }).map((t) => t.key);
    const drops: import("./tool-registry.js").ToolDrop[] = [];
    const withDrops = registry.listAvailableTools(scope(["get_datetime"]), { axis: owner, drops }).map((t) => t.key);
    assert.deepEqual(withDrops, plain);
    assert.ok(drops.some((d) => d.key === "get_datetime" && d.gate === "deny"));
    const all = registry.TOOL_DEFINITIONS.map((t) => t.key);
    assert.equal(withDrops.length + drops.length, all.length, "mỗi tool hoặc có mặt hoặc có đúng một lý do");
    for (const d of drops) assert.ok((registry.TOOL_DROP_GATES as readonly string[]).includes(d.gate));
  });

  it("quest allow / lượt lịch / thiếu mode ra đúng mã cổng", () => {
    const d1: import("./tool-registry.js").ToolDrop[] = [];
    registry.listAvailableTools(scope(), { axis: { ...owner, quest: { allow: ["get_datetime"] } } as never, drops: d1 });
    assert.ok(d1.some((d) => d.gate === "quest_allow"));
    const d2: import("./tool-registry.js").ToolDrop[] = [];
    registry.listAvailableTools(scope(), { axis: { ...owner, modes: [] }, drops: d2 });
    // notebook_search còn có turnAvailable (cổng "turn" đứng trước "mode") — một tool chỉ mang lý do của cổng ĐẦU TIÊN loại nó
    assert.ok(["turn", "mode"].includes(d2.find((d) => d.key === "notebook_search")?.gate ?? ""));
    assert.ok(d2.some((d) => d.gate === "mode"));
  });

  it("summarizeToolDrops gộp theo cổng, ≤ 5 tên, không nêu tên tool site", () => {
    const s = registry.summarizeToolDrops([
      ...Array.from({ length: 7 }, (_, k) => ({ key: `t${k}`, gate: "mode" as const, native: true })),
      { key: "site.secret.tool", gate: "mcp_site", native: false },
    ]);
    assert.deepEqual(s.map((r) => [r.gate, r.n, r.keys.length]), [["mode", 7, 5], ["mcp_site", 1, 0]]);
  });
});
