/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-12 09:46 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B5 — tool MỎNG: chủ/nhân sự nói chuyện với cell, cell chuyển qua site qua MCP profile.*
import { tool } from "ai";
import { z } from "zod";
import { callSiteTool, turnSiteScopeOf } from "../../../brain-core/mcp/site-tools.js";
import { isAgentRole } from "../../turn-role.js";
import { interpretMcpResult, mcpDataText, toolErrorText, failText } from "../mcp-result.js";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";
import { recordSiteCall } from "../site-call-ledger.js"; // [2026-10-16 03:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-B5

/**
 * PHASE-0.100 S100-B5 (INTERFACES I-5) — ba tool MỎNG chỉ gọi thẳng site qua Hub (`profile.propose` / `profile.set_policy`
 * / `profile.list`), không giữ state gì ở cell. Cùng mode `notebook` như `journal_note`/`notebook_remember` (chưa có mode
 * riêng cho "profile" ở owner-agent-block.ts - thêm mode mới là việc của lane site/UI, ngoài phạm vi lane cell). Site
 * CHƯA cài 3 tool này (lane site-profile chạy song song) ⇒ cell trả "chưa sẵn sàng", không chặn build; lên site là chạy
 * ngay vì cổng đọc thẳng `axis.siteTools` của lượt (tools/list), không cache riêng.
 */
export const PROFILE_TOOLS_GATE = { mode: "notebook", group: "action" } as const;
// [2026-10-16 06:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-B8: xem mẫu hồ sơ Guru không ghi gì ⇒ R0 / "read"; propose / set_policy giữ "action"
export const PROFILE_LIST_GATE = { mode: "notebook", group: "read" } as const;

const PROFILE_PROPOSE_TOOL = "profile.propose";
const PROFILE_SET_POLICY_TOOL = "profile.set_policy";
const PROFILE_LIST_TOOL = "profile.list";

const STAFF_REFUSAL = "Chỉ chủ tài khoản mới soạn/đổi hồ sơ Guru được. Nhờ chủ thực hiện việc này giúp bạn.";

/** Site chưa niêm yết tool này cho lượt (chưa cài, hoặc đang tắt theo quyền) - KHÔNG gọi site, trả câu trung thực */
function notReady(toolName: string): ReturnType<typeof ketQuaLoi> {
  return ketQuaLoi(`Website chưa có công cụ ${toolName} (lane hồ sơ Guru có thể chưa triển khai xong, hoặc chưa được cấp quyền) - chưa làm được việc này.`);
}

function textOf(toolKey: string, title: string, r: Parameters<typeof interpretMcpResult>[0]): string | ReturnType<typeof ketQuaLoi> {
  const o = interpretMcpResult(r);
  if (o.kind === "fail") return failText(o, false);
  if (o.kind === "tool_error") return toolErrorText(o);
  return mcpDataText(title, o.data);
}

export function createProfileProposeTool(ctx: Pick<ToolContext, "axis" | "isolated">) {
  return tool({
    description:
      "Soạn một bản NHÁP hồ sơ Guru (persona + chương trình + lịch) từ mẫu có sẵn, CHƯA bật - chủ xem và bật tay trên trang quản trị. Chỉ chủ tài khoản gọi được.",
    inputSchema: z.object({
      family: z.enum(["education", "commerce", "astro", "nutrition", "nanny", "tasks"]),
      name: z.string().trim().min(1).max(120),
      // [2026-10-12 10:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 D100-25 owner-only — đã gỡ `audience_guest`: hồ sơ chỉ phục vụ chủ
      persona_text: z.string().trim().max(4000).optional(),
      skills: z.array(z.string().trim().max(60)).max(20).default([]),
      schedule: z.array(z.string().trim().max(120)).max(10).default([]).describe("Mô tả ngắn các lịch muốn kèm (vd 'nhắc 7h sáng mỗi ngày')"),
      threshold: z.number().int().min(40).max(90).optional().describe("Ngưỡng hỏi lại trước khi hành động (40-90), bỏ trống dùng mặc định của mẫu"),
    }),
    execute: async ({ family, name, persona_text, skills, schedule, threshold }) => {
      const axis = ctx.axis;
      if (!axis || !isAgentRole(axis.role)) return ketQuaLoi("Chỉ chủ tài khoản hoặc nhân sự mới dùng được công cụ này.");
      if (axis.role !== "owner") return ketQuaLoi(STAFF_REFUSAL);
      const scope = turnSiteScopeOf(axis, ctx.isolated === true, PROFILE_PROPOSE_TOOL);
      if (!scope || !(axis.siteTools ?? []).some((d) => d.name === PROFILE_PROPOSE_TOOL)) return notReady(PROFILE_PROPOSE_TOOL);
      const t0 = Date.now();
      const r = await callSiteTool(scope, PROFILE_PROPOSE_TOOL, { family, name, ...(persona_text ? { persona_text } : {}), skills, schedule, ...(threshold !== undefined ? { threshold } : {}) }, { readOnly: false }).catch(
        (err: unknown) => ({ ok: false, kind: "network", code: "transport_error", status: 0, message: err instanceof Error ? err.message : String(err), hint: "" }) as const,
      );
      recordSiteCall(axis, PROFILE_PROPOSE_TOOL, r, t0); // [2026-10-16 03:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-B5
      const out = textOf(PROFILE_PROPOSE_TOOL, "Nháp hồ sơ Guru", r);
      if (typeof out !== "string") return out;
      return `Đã soạn nháp hồ sơ "${name}" - CHƯA bật. ${out}`;
    },
  });
}

export function createProfileSetPolicyTool(ctx: Pick<ToolContext, "axis" | "isolated">) {
  return tool({
    description:
      "Đổi ngưỡng hỏi lại của Guru trước khi hành động: 'hỏi kỹ hơn' (tăng ngưỡng, hỏi lại nhiều hơn khi còn thiếu thông tin) hoặc 'làm nhanh hơn' (giảm ngưỡng, ít hỏi lại hơn). Chủ/nhân sự được cấp quyền mới gọi.",
    inputSchema: z.object({
      direction: z.enum(["hoi_ky_hon", "lam_nhanh_hon"]),
      guru_ref: z.string().trim().max(40).optional().describe("Mã Guru cần đổi (bỏ trống = Guru đang trả lời số này)"),
    }),
    execute: async ({ direction, guru_ref }) => {
      const axis = ctx.axis;
      if (!axis || !isAgentRole(axis.role)) return ketQuaLoi("Chỉ chủ tài khoản hoặc nhân sự mới dùng được công cụ này.");
      const scope = turnSiteScopeOf(axis, ctx.isolated === true, PROFILE_SET_POLICY_TOOL);
      if (!scope || !(axis.siteTools ?? []).some((d) => d.name === PROFILE_SET_POLICY_TOOL)) return notReady(PROFILE_SET_POLICY_TOOL);
      const curThreshold = axis.policy?.ask.threshold ?? 60;
      const next = direction === "hoi_ky_hon" ? Math.min(90, curThreshold + 15) : Math.max(40, curThreshold - 15);
      const t0 = Date.now();
      const r = await callSiteTool(scope, PROFILE_SET_POLICY_TOOL, { threshold: next, ...(guru_ref ? { guru_ref } : {}) }, { readOnly: false }).catch(
        (err: unknown) => ({ ok: false, kind: "network", code: "transport_error", status: 0, message: err instanceof Error ? err.message : String(err), hint: "" }) as const,
      );
      recordSiteCall(axis, PROFILE_SET_POLICY_TOOL, r, t0); // [2026-10-16 03:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-B5
      const out = textOf(PROFILE_SET_POLICY_TOOL, "Ngưỡng hỏi lại", r);
      if (typeof out !== "string") return out;
      return direction === "hoi_ky_hon" ? `Đã đặt trợ lý hỏi kỹ hơn trước khi làm (ngưỡng ${next}). ${out}` : `Đã đặt trợ lý làm nhanh hơn, ít hỏi lại (ngưỡng ${next}). ${out}`;
    },
  });
}

export function createProfileListTool(ctx: Pick<ToolContext, "axis" | "isolated">) {
  return tool({
    description: "Xem tối đa 3 mẫu/hồ sơ Guru gợi ý (tên + một câu mô tả + đường dẫn mở trên trang quản trị) - không nạp, chỉ để chủ/nhân sự chọn.",
    inputSchema: z.object({}),
    execute: async () => {
      const axis = ctx.axis;
      if (!axis || !isAgentRole(axis.role)) return ketQuaLoi("Chỉ chủ tài khoản hoặc nhân sự mới dùng được công cụ này.");
      const scope = turnSiteScopeOf(axis, ctx.isolated === true, PROFILE_LIST_TOOL);
      if (!scope || !(axis.siteTools ?? []).some((d) => d.name === PROFILE_LIST_TOOL)) return notReady(PROFILE_LIST_TOOL);
      const t0 = Date.now();
      const r = await callSiteTool(scope, PROFILE_LIST_TOOL, {}, { readOnly: true }).catch(
        (err: unknown) => ({ ok: false, kind: "network", code: "transport_error", status: 0, message: err instanceof Error ? err.message : String(err), hint: "" }) as const,
      );
      recordSiteCall(axis, PROFILE_LIST_TOOL, r, t0); // [2026-10-16 03:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-B5
      return textOf(PROFILE_LIST_TOOL, "Mẫu/hồ sơ Guru gợi ý", r);
    },
  });
}
