// @axis twin-agent-axis@1 tool learn_document
/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-18 02:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A3-1 (S121-K7, I-7) — "học kỹ tài liệu này" / "ngừng học sâu" theo mã.
//
// Mức học (R-JN-20): sổ theo số Zalo dừng ở L1 (Q121-22). Chủ muốn hiểu sâu MỘT tài liệu ⇒ L2 (site dựng đồ thị kiến thức qua cổng L2 duy nhất);
// "ngừng học sâu" ⇒ về L1 (vẫn tìm theo nội dung). Cho Guru dùng trả lời khách (L3) KHÔNG có ở đây — chỉ bật ở Bot Studio (Q121-23,
// R-GURU-CONTEXT-SOURCE); site cũng từ chối `l3_in_bot_studio`. Tài liệu nhạy cảm: site từ chối L2.
import { tool } from "ai";
import { z } from "zod";
import { callSiteTool, turnSiteScopeOf } from "../../../brain-core/mcp/site-tools.js";
import type { HubMcpResult } from "../../../brain-core/mcp/hub-mcp-client.js";
import { isAgentRole } from "../../turn-role.js";
import { interpretMcpResult, toolErrorText, failText } from "../mcp-result.js";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";
import { recordSiteCall } from "../site-call-ledger.js";
import { normalizeRegistryCode } from "./notebook-search-tool.js";

/** mode notebook; đổi mức học một dòng sổ ⇒ nhóm hành động (executor R1, phạm vi tài khoản) */
export const LEARN_DOCUMENT_GATE = { mode: "notebook", group: "action" } as const;
export const LEARN_DOCUMENT_SITE_TOOL = "document.learn.set";
export const DOCUMENT_LEARN_SET = "document.learn.set";

export type LearnDocumentDeps = {
  scopeOf?: typeof turnSiteScopeOf;
  callSite?: (scope: NonNullable<ReturnType<typeof turnSiteScopeOf>>, name: string, args: Record<string, unknown>) => Promise<HubMcpResult>;
};

type Ctx = Pick<ToolContext, "axis" | "isolated">;

export function createLearnDocumentTool(ctx: Ctx, deps: LearnDocumentDeps = {}) {
  return tool({
    description:
      'Đổi MỨC HỌC của MỘT tài liệu trong sổ theo mã (TL-123 / JE-45): level "L2" = học kỹ (dựng đồ thị kiến thức, khi chủ nói "học kỹ / hiểu sâu tài liệu này"), level "stop" = ngừng học sâu (vẫn tìm theo nội dung). Không dùng để cho Guru trả lời khách - việc đó chỉ bật ở Bot Studio › Guru › Kiến thức.',
    inputSchema: z.object({
      doc_code: z.string().trim().min(2).max(24).describe("Mã tài liệu trong sổ, dạng TL-123 hoặc JE-45"),
      level: z.enum(["L2", "stop"]).describe('"L2" = học kỹ; "stop" = ngừng học sâu'),
    }),
    execute: async ({ doc_code, level }) => {
      const axis = ctx.axis;
      if (!axis || !isAgentRole(axis.role)) return ketQuaLoi("Chỉ chủ tài khoản hoặc nhân sự mới đổi được mức học tài liệu.");
      const code = normalizeRegistryCode(doc_code);
      if (!code || code.startsWith("OUT-")) return ketQuaLoi(`"${doc_code}" không phải mã tài liệu trong sổ (dạng TL-123 / JE-45).`);
      const scope = (deps.scopeOf ?? turnSiteScopeOf)(axis, ctx.isolated === true, LEARN_DOCUMENT_SITE_TOOL);
      if (!scope || !(axis.siteTools ?? []).some((d) => d.name === LEARN_DOCUMENT_SITE_TOOL)) {
        return ketQuaLoi("Website chưa có công cụ đổi mức học (PHASE-0.121 chưa triển khai, hoặc chưa cấp quyền sổ ghi chú) - nói thật là chưa đổi được.");
      }
      const args = code.startsWith("JE-") ? { entry_id: Number(code.slice(3)), level } : { doc_code: code, level };
      const t0 = Date.now();
      const r = await (deps.callSite ?? ((s, n, a) => callSiteTool(s, n, a, { readOnly: false })))(scope, LEARN_DOCUMENT_SITE_TOOL, args).catch(
        (err: unknown) => ({ ok: false, kind: "network", code: "transport_error", status: 0, message: err instanceof Error ? err.message : String(err), hint: "" }) as const,
      );
      const o = interpretMcpResult(r);
      if (o.kind !== "ok") {
        recordSiteCall(axis, DOCUMENT_LEARN_SET, r, t0, false);
        return o.kind === "fail" ? failText(o, false) : toolErrorText(o);
      }
      recordSiteCall(axis, DOCUMENT_LEARN_SET, r, t0, true);
      const lv = typeof o.data.level === "string" ? o.data.level : level;
      const requeued = typeof o.data.requeued === "number" ? o.data.requeued : 0;
      return lv === "L2"
        ? `Đã đặt ${code} ở mức học kỹ (L2)${requeued > 0 ? `; ${requeued} đoạn được xếp hàng học lại` : ""}. Việc dựng đồ thị chạy nền, vài phút sau mới xong - nói rõ là đang học, chưa xong ngay.`
        : `Đã ngừng học sâu ${code} (mức ${lv}); vẫn tìm được theo nội dung.`;
    },
  });
}
