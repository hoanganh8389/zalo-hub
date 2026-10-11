import type { Tool } from "ai";
import type { AccountConfig } from "../../config/account-store.js";
import type { AgentProfile } from "../../config/agent-store.js";
import { TOOL_DEFINITIONS, TOOL_KEYS, type ToolContext, type ToolDefinition } from "./tool-catalog.js";
import { siteToolDefinitions } from "./site-tool-definitions.js";
import { ownerModeAllowedForTenant, toolDecisionForTenant } from "./tenant-tool-policy.js";
import { isOwnerSender } from "../owner-sender.js";
import type { ToolAxisScope } from "../turn-axis.js";
import { isAgentRole } from "../turn-role.js";

/**
 * Logic lọc + dựng tool cho 1 lượt agent. Hình dạng dữ liệu (type + catalog
 * `TOOL_DEFINITIONS`) nằm ở `tool-catalog.ts` - tách ra để file này không vượt
 * ngưỡng 200 dòng. Re-export lại để mọi nơi import từ "tool-registry.js" (hoặc
 * gián tiếp qua "index.js") như cũ, không phải sửa call site nào khác.
 */
export { TOOL_DEFINITIONS, TOOL_KEYS, type ToolContext, type ToolDefinition, type ToolGroup } from "./tool-catalog.js";

/**
 * Hai lớp cùng quyết định một tool có được cấp hay không.
 *
 * - `agent` khai NĂNG LỰC: agent này biết làm những việc gì.
 * - `account` áp CHÍNH SÁCH: nick Zalo này được phép làm gì.
 *
 * Cả hai đều lưu danh sách TẮT, và kết quả là phần KHÔNG bên nào tắt. Không bên
 * nào bật ngược lại được bên kia - nhờ vậy thêm một agent mới không bao giờ nới
 * rộng được quyền của một nick, kể cả khi agent đó được tạo cẩu thả.
 */
export type ToolScope = {
  // apify* để `available(scope)` của scrape_social_data quyết theo cấu hình
  // RIÊNG của agent - tool chỉ vào schema khi agent này có token + ít nhất 1 actor
  // PHASE-0.85 §Z1: khớp `ProviderScope["agent"]` (registry.ts) - `available()`
  // của tool media/Apify đi qua registry, cần đủ field kể cả field không tự
  // gate (vd `ttsFormat`) vì registry gộp chung 1 Pick cho cả 5 resolver.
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
  account: Pick<AccountConfig, "disabledTools"> & Partial<Pick<AccountConfig, "tenantId">>;
};

/**
 * Bộ tool đưa vào lượt agent, đã bỏ tool agent tắt, tool account tắt trên
 * dashboard, và (với lượt theo lịch) tool có `runsInScheduledTurn: false`.
 * Tool bị tắt không xuất hiện trong schema -> model không biết nó tồn tại,
 * không tốn token mô tả, không thể bị prompt injection dụ gọi.
 */
export function buildAgentTools(ctx: ToolContext): Record<string, Tool> {
  const tools: Record<string, Tool> = {};
  for (const def of listAvailableTools(
    { agent: ctx.agent, account: ctx.account },
    { isolated: ctx.isolated, axis: ctx.axis, noZalo: ctx.port.zalo === null, guruNotebooks: (ctx.guruNotebookIds?.length ?? 0) > 0, catalog: ctx.catalogPack === true, sender: turnSenderOf(ctx.account, ctx.message) },
  )) {
    const built = def.build(ctx);
    tools[def.key] = ctx.simulate && (def.group === "action" || SIMULATED_READS.has(def.key))
      ? simulateTool(def.key, built, ctx.simulate)
      : built;
  }
  return tools;
}

/** Tool nhóm "read" nhưng gọi thẳng API Zalo - trong lượt thử cũng giả lập (không có phiên Zalo thật). */
const SIMULATED_READS = new Set(["get_group_info", "list_pending_group_members"]);

/** OB-7: giữ nguyên mô tả + schema (model thấy y như lượt thật), chỉ thay phần thực thi. */
function simulateTool(key: string, tool: Tool, sim: NonNullable<ToolContext["simulate"]>): Tool {
  return {
    ...tool,
    execute: async (input: unknown) => {
      sim.record(key, input);
      return `[chạy thử] ${key}: đã giả lập thành công, không thực thi thật.`;
    },
  } as Tool;
}

/**
 * Tool agent THỰC SỰ nhận được trong lượt này. Dùng chung bộ lọc với
 * `buildAgentTools` (chính nó gọi hàm này) vì system prompt cũng cần danh sách
 * để trả lời câu "bạn làm được gì" - hai nơi tự lọc riêng là sớm muộn cũng
 * lệch, và lệch nghĩa là bot hứa một tool mà model không hề nhận được.
 *
 * Nhận nguyên cụm `scope` thay vì hai tham số rời: thêm lớp lọc mới sau này chỉ
 * phải sửa type, không phải sờ lại từng call site. Và để cụm là BẮT BUỘC (không
 * optional) nên quên truyền `agent` là lỗi biên dịch, không phải lỗi âm thầm
 * cấp thừa tool.
 *
 * `context.isolated` mặc định false: CẢ `buildAgentTools` LẪN `buildSystemPrompt`
 * (persona-prompt.ts) đều truyền `isolated` THẬT xuống đây - lượt theo lịch
 * (isolated:true) phải thấy ĐÚNG danh sách tool đã lọc ở CẢ 2 nơi, không chỉ
 * ở schema gửi model. Lệch nhau nghĩa là persona hứa 1 tool mà model không hề
 * nhận được (đúng lỗi persona-prompt.test.ts đang canh bằng bất biến riêng).
 */
/** Người gửi của lượt, theo đúng điều kiện của owner-action-gate / cross-thread-gate */
export type TurnSender = { isOwner: boolean; isGroup: boolean };

export function turnSenderOf(account: { ownerUserId?: string }, message: { senderId?: string; isGroup?: boolean } | undefined): TurnSender | undefined {
  if (!message) return undefined;
  return { isOwner: isOwnerSender(account.ownerUserId, message.senderId), isGroup: message.isGroup === true };
}

const NATIVE_KEYS: ReadonlySet<string> = new Set(TOOL_KEYS);

export function listAvailableTools(
  scope: ToolScope,
  context: { isolated?: boolean; axis?: ToolAxisScope; noZalo?: boolean; guruNotebooks?: boolean; catalog?: boolean; sender?: TurnSender } = {},
): ToolDefinition[] {
  // Gộp hai danh sách TẮT thành một tập: tool nằm trong tập là bị loại, bất kể
  // bên nào tắt nó. Đây chính là phép giao của hai tập BẬT, viết theo chiều
  // danh sách tắt cho khớp cách lưu ở DB.
  const disabled = new Set([...scope.agent.disabledTools, ...scope.account.disabledTools]);
  // PHASE-0.88 L1-1: tool MCP của website cho đúng người của lượt (chỉ lượt chủ/nhân sự mới có `siteTools`) - đi qua
  // CÙNG mọi cổng bên dưới; key trùng tool gốc của cell thì bỏ (site-tool-definitions.ts)
  const defs = context.axis?.siteTools?.length ? [...TOOL_DEFINITIONS, ...siteToolDefinitions(context.axis.siteTools, NATIVE_KEYS)] : TOOL_DEFINITIONS;
  return defs.filter((def) => {
    if (disabled.has(def.key)) return false;
    // PHASE-0.87 BC-7: lượt không có phiên Zalo (web) ⇒ không có tool tác động lên nền tảng Zalo
    if (context.noZalo && def.platform === "zalo") return false;
    // PHASE-0.87: tool chỉ-chủ vắng khỏi schema khi người gửi không phải UID chủ (hoặc owner_dm mà đang ở nhóm).
    // Không có `sender` (trang Tools, test cũ) ⇒ giữ như trước.
    if (def.ownerGate && context.sender) {
      if (!context.sender.isOwner) return false;
      if (def.ownerGate === "owner_dm" && context.sender.isGroup) return false;
    }
    // PHASE-0.87 BC-16: cổng theo ngữ cảnh lượt (vd notebook_search: mine khi có mode notebook, shop khi Guru có notebook tại cell)
    if (def.turnAvailable && !def.turnAvailable({ axis: context.axis, guruNotebooks: context.guruNotebooks === true, tenantId: scope.account.tenantId ?? 0, catalog: context.catalog === true })) return false;
    // PHASE-0.87: tool của khối Owner Agent chỉ có trong lượt CHỦ và đúng mode site cấp (cell không tính quyền)
    if (def.mode) {
      const ax = context.axis;
      if (!ax || !isAgentRole(ax.role) || !ax.modes.includes(def.mode)) return false;
      // W2-8: nhân sự chỉ có tool theo mode của chính họ; tool chỉ-chủ (ownerOnly) không bao giờ vào lượt staff
      if (def.ownerOnly && ax.role !== "owner") return false;
      if (def.axisAvailable && !def.axisAvailable(ax)) return false;
      // BC-4: gói của tenant loại mode này (snapshot `owner_agent.<mode>.allowed:false`) ⇒ tool vắng
      if (!ownerModeAllowedForTenant(def.mode, scope.account.tenantId ?? 0)) return false;
    }
    // Lớp thứ BA cho account của tenant (PHASE-0.85 §Z2, thay lớp cứng của 0.80):
    // cổng capability theo gói (snapshot C85-1) + nhà cung cấp nền tảng đã cấu
    // hình chưa (registry Z1) - xem tenant-tool-policy.ts
    if (!toolDecisionForTenant(def.key, scope.account.tenantId ?? 0, scope.agent).ok) return false;
    if (context.isolated && def.runsInScheduledTurn === false) return false;
    // Kiểm mỗi lượt: cấu hình từ dashboard ăn ngay không cần restart. Truyền
    // `scope` để tool có cấu hình RIÊNG theo agent (vd Apify) tự quyết được -
    // tool global (sidecar, vẽ ảnh) bỏ qua tham số này.
    return !def.available || def.available(scope);
  });
}
