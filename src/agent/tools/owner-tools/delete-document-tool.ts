/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-18 07:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.122 S122-K1 (D122-14, doc 20 §7) — "xoá tài liệu JE-2" = XOÁ THẬT (chủ chốt 2026-10-18), hai bước:
//   1. delete_document({ref}) ⇒ site MCP `journal.purge` xem trước + mã 4 số ⇒ trợ lý hỏi chủ "Trả lời XOÁ 7302";
//   2. delete_document({ref, confirm_code}) CHỈ chạy khi TIN CỦA CHÍNH CHỦ ở lượt này có "xoá <mã>" — model không tự xác nhận thay chủ được.
// Không hoàn tác: file gốc, bản tách chữ, chỉ mục đi hẳn; dòng sổ còn lại là bia không nội dung.
// [2026-11-14 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B3 (R-VAULT-FIRST) — user-facing "Bộ não thứ hai" ⇒ "Kho tri thức" in this file (files go Vault-first, S149-C3)
import { tool } from "ai";
import { z } from "zod";
import { turnSiteScopeOf } from "../../../brain-core/mcp/site-tools.js";
import type { HubMcpResult } from "../../../brain-core/mcp/hub-mcp-client.js";
import { brainApi, JOURNAL_TOOL, type BrainCall } from "../../../brain-api/index.js"; // [2026-10-24 12:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B2
import { interpretMcpResult, toolErrorText, failText } from "../mcp-result.js";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";
import { recordSiteCall } from "../site-call-ledger.js";

export const DELETE_DOCUMENT_GATE = { mode: "notebook", group: "action" } as const;
export const PURGE_SITE_TOOL = JOURNAL_TOOL.purge;

/** Bỏ dấu + chữ thường. THUẦN. */
function fold(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "d").toLowerCase();
}

/** Chủ đã tự gõ "xoá 7302" (có/không dấu, hoa/thường) trong tin của lượt này? THUẦN. */
export function ownerTypedConfirm(text: string, code: string): boolean {
  if (!/^\d{4}$/.test(code)) return false;
  return new RegExp(`(^|\\W)xoa\\s*:?\\s*${code}(\\D|$)`).test(fold(text));
}

/** "JE-15" / "TL-123" / "15". THUẦN. */
export function normalizeRef(raw: string): string {
  const m = /^\s*(je|tl)?[\s\-_]*(\d{1,12})\s*$/i.exec(raw);
  if (!m) return "";
  return `${(m[1] ?? "JE").toUpperCase()}-${Number(m[2])}`;
}

type Ctx = Pick<ToolContext, "axis" | "isolated" | "message">;
export type DeleteDocumentDeps = {
  scopeOf?: typeof turnSiteScopeOf;
  callSite?: (scope: NonNullable<ReturnType<typeof turnSiteScopeOf>>, name: string, args: Record<string, unknown>) => Promise<HubMcpResult>;
};

export function createDeleteDocumentTool(ctx: Ctx, deps: DeleteDocumentDeps = {}) {
  return tool({
    description:
      "XOÁ HẲN một mục trong Kho tri thức (tài liệu, ghi chú, ảnh) theo mã JE-… hoặc TL-…: file gốc, bản tách chữ và chỉ mục mất hẳn, không khôi phục. Hai bước: gọi không có confirm_code ⇒ nhận mã 4 số, hỏi chủ \"Trả lời XOÁ <mã> để xoá hẳn <tên>\"; chỉ khi CHỦ tự trả lời đúng câu đó mới gọi lại kèm confirm_code. Không tự xác nhận thay chủ.",
    inputSchema: z.object({
      ref: z.string().trim().min(1).max(24).describe("Mã mục: JE-15 hoặc TL-123"),
      confirm_code: z.string().trim().regex(/^\d{4}$/).optional().describe("Mã 4 số chủ vừa tự gõ sau chữ XOÁ"),
    }),
    execute: async ({ ref, confirm_code }) => {
      const axis = ctx.axis;
      if (!axis || axis.role !== "owner") return ketQuaLoi("Chỉ chủ tài khoản mới xoá hẳn được tài liệu.");
      const code = normalizeRef(ref);
      if (!code) return ketQuaLoi(`"${ref}" không phải mã mục. Tìm mã (JE-… hoặc TL-…) bằng notebook_search hoặc sổ tài liệu trước.`);
      if (confirm_code && !ownerTypedConfirm(ctx.message?.text ?? "", confirm_code)) {
        return ketQuaLoi(`CHƯA xoá: chủ chưa tự gõ "XOÁ ${confirm_code}". Hỏi chủ trả lời đúng câu đó; không tự xác nhận thay.`);
      }
      const scope = (deps.scopeOf ?? turnSiteScopeOf)(axis, ctx.isolated === true, PURGE_SITE_TOOL);
      if (!scope || !(axis.siteTools ?? []).some((d) => d.name === PURGE_SITE_TOOL)) return ketQuaLoi("Website chưa có chức năng xoá hẳn (PHASE-0.122 chưa triển khai).");
      const t0 = Date.now();
      // [2026-10-24 12:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B2 — journal.purge through brain-api (the raw result keeps the site-call ledger + failText/toolErrorText as before)
      const call: BrainCall | undefined = deps.callSite ? (s, n, a) => deps.callSite!(s, n, a) : undefined;
      const p = await brainApi.purge(scope, confirm_code ? { ref: code, confirm_code } : { ref: code }, { call, axis });
      const r: HubMcpResult = p.ok ? p.raw : (p.raw ?? { ok: false, kind: "site", code: p.code, status: 0, message: p.message, hint: p.hint });
      const o = interpretMcpResult(r);
      if (o.kind !== "ok") {
        recordSiteCall(axis, PURGE_SITE_TOOL, r, t0, false);
        return o.kind === "fail" ? failText(o, false) : toolErrorText(o);
      }
      const d = o.data as { code?: string; title?: string; confirm_code?: string; has_file?: boolean; derived_count?: number; summary?: string };
      if (!confirm_code) {
        recordSiteCall(axis, `${PURGE_SITE_TOOL}.preview`, r, t0, true);
        const extra = d.derived_count ? ` Mục này là nguồn của ${d.derived_count} mục khác (các mục đó còn, chỉ mất liên kết nguồn).` : "";
        return `CHƯA xoá. Hỏi chủ đúng một câu: Xoá hẳn "${d.title || d.code}" (${d.code})${d.has_file ? ", gồm cả file gốc" : ""}? Không khôi phục được.${extra} Trả lời XOÁ ${d.confirm_code} để xoá (mã hết hạn sau 10 phút).`;
      }
      recordSiteCall(axis, PURGE_SITE_TOOL, r, t0, true);
      return `${d.code}: ${d.summary ?? "Đã xoá hẳn."} Báo chủ đúng như vậy.`;
    },
  });
}
