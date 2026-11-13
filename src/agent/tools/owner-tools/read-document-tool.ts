// @axis twin-agent-axis@1 tool read_document
/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-18 12:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A1-4 (S121-A4, I-3, doc 76 T3) — đọc NGUYÊN VĂN một tài liệu trong sổ theo mã.
//
// T3 của thang trả lời: sổ (T0) và tìm theo mã (T2) chưa đủ ⇒ đọc thẳng chữ của tài liệu:
//   1. site MCP `document.text.read` (mode notebook, chủ/nhân sự, Q121-8) trả chữ đã trích lúc lưu, từng trang ≤ 6000 ký tự;
//   2. site chưa có chữ (file chưa học) ⇒ `text_ready:false` + link ký 15 phút ⇒ cell tải bằng bộ tải an toàn và tự trích bằng bộ
//      trích của nó (site không gọi model, không gọi ngược cell); trang tiếp đọc từ bộ nhớ đệm 10 phút;
//   3. một hàng sổ `document.text.read` (R0).
// Model chỉ đưa MÃ; link ký không bao giờ nằm trong câu trả về cho model.
import { tool } from "ai";
import { z } from "zod";
import { MAX_FULL_READ_CHARS, extractDocumentText, isSupportedDocumentExtension } from "../../../documents/extract-document-text.js";
import { callSiteTool, turnSiteScopeOf } from "../../../brain-core/mcp/site-tools.js";
import type { HubMcpResult } from "../../../brain-core/mcp/hub-mcp-client.js";
import { downloadDocument, type DownloadedDocument } from "../../../shared/download-document.js";
import { isAgentRole } from "../../turn-role.js";
import { interpretMcpResult, toolErrorText, failText } from "../mcp-result.js";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";
import { recordSiteCall } from "../site-call-ledger.js";
import { normalizeRegistryCode } from "./notebook-search-tool.js";
import { docExtOf } from "../../../scheduler/auto-summary.js";
import { ocrToolHint } from "../core-toolset.js"; // [2026-11-13 07:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 6 — nêu đúng tool đọc chữ ảnh đang có

/** mode notebook như notebook_search; chỉ đọc ⇒ nhóm read (executor R0) */
export const READ_DOCUMENT_GATE = { mode: "notebook", group: "read" } as const;
export const READ_DOCUMENT_SITE_TOOL = "document.text.read";
export const DOCUMENT_TEXT_READ = "document.text.read";
export const READ_DOCUMENT_PAGE = 6000;
const CACHE_TTL_MS = 10 * 60_000;
const CACHE_MAX = 4;

export type ReadDocumentDeps = {
  scopeOf?: typeof turnSiteScopeOf;
  callSite?: (scope: NonNullable<ReturnType<typeof turnSiteScopeOf>>, name: string, args: Record<string, unknown>) => Promise<HubMcpResult>;
  download?: (url: string) => Promise<DownloadedDocument | null>;
  extract?: typeof extractDocumentText;
  now?: () => number;
};

/** Text the cell extracted itself (site had none yet), per tenant + code, for the next pages. */
const cache = new Map<string, { at: number; title: string; text: string }>();
export function resetReadDocumentCacheForTest(): void {
  cache.clear();
}

/** One page of `text` from `offset` — same shape as the site's answer. Pure. */
export function pageOf(text: string, offset: number, limit = READ_DOCUMENT_PAGE): { text: string; offset: number; next_offset: number | null; total_chars: number } {
  const total = text.length;
  const from = Math.max(0, Math.min(offset, total));
  const slice = text.slice(from, from + Math.max(1, Math.min(limit, READ_DOCUMENT_PAGE)));
  const end = from + slice.length;
  return { text: slice, offset: from, next_offset: end < total ? end : null, total_chars: total };
}

function siteArgs(code: string, offset: number): Record<string, unknown> {
  return code.startsWith("JE-") ? { entry_id: Number(code.slice(3)), offset, limit: READ_DOCUMENT_PAGE } : { doc_code: code, offset, limit: READ_DOCUMENT_PAGE };
}

function answer(code: string, title: string, p: ReturnType<typeof pageOf>, source: "site" | "cell"): Record<string, unknown> {
  return {
    doc_code: code,
    title,
    ...p,
    read_by: source,
    ...(p.next_offset !== null
      ? { note: `Còn ${p.total_chars - p.next_offset} ký tự. Cần đọc tiếp thì gọi lại read_document với offset=${p.next_offset}; tóm tắt cả tài liệu thì đọc hết các trang trước khi kết luận.` }
      : {}),
  };
}

type Ctx = Pick<ToolContext, "axis" | "isolated">;

export function createReadDocumentTool(ctx: Ctx, deps: ReadDocumentDeps = {}) {
  const now = deps.now ?? Date.now;
  return tool({
    description:
      'ĐỌC NGUYÊN VĂN một tài liệu trong "Sổ tài liệu của Boss" theo mã (TL-123 / JE-45), từng trang ≤ 6000 ký tự. Dùng khi sổ và notebook_search (với doc_codes) chưa đủ: cần trích đúng điều khoản, đọc toàn bộ để tóm tắt, hay đối chiếu số liệu. Tài liệu dài: gọi lại với offset=next_offset. Không đoán mã; không có mã trong sổ thì tìm bằng notebook_search trước.',
    inputSchema: z.object({
      doc_code: z.string().trim().min(2).max(24).describe("Mã tài liệu trong sổ, dạng TL-123 hoặc JE-45"),
      offset: z.number().int().min(0).max(5_000_000).optional().describe("Vị trí ký tự bắt đầu (lấy từ next_offset của lần trước)"),
    }),
    execute: async ({ doc_code, offset }) => {
      const axis = ctx.axis;
      if (!axis || !isAgentRole(axis.role)) return ketQuaLoi("Chỉ chủ tài khoản hoặc nhân sự mới đọc được tài liệu đã lưu.");
      const code = normalizeRegistryCode(doc_code);
      if (!code || code.startsWith("OUT-")) return ketQuaLoi(`"${doc_code}" không phải mã tài liệu trong sổ (dạng TL-123 / JE-45). Xem "Sổ tài liệu của Boss" hoặc gọi notebook_search để tìm mã.`);
      const at = offset ?? 0;
      const key = `${axis.tenantId}|${axis.accountId}|${axis.userHash}|${code}`;
      const hit = cache.get(key);
      if (hit && now() - hit.at <= CACHE_TTL_MS && at > 0) return answer(code, hit.title, pageOf(hit.text, at), "cell");

      const scope = (deps.scopeOf ?? turnSiteScopeOf)(axis, ctx.isolated === true, READ_DOCUMENT_SITE_TOOL);
      if (!scope || !(axis.siteTools ?? []).some((d) => d.name === READ_DOCUMENT_SITE_TOOL)) {
        return ketQuaLoi("Website chưa có công cụ đọc tài liệu đã lưu (PHASE-0.121 chưa triển khai, hoặc chưa cấp quyền sổ ghi chú) - nói thật là chưa đọc được.");
      }
      const t0 = Date.now();
      const r = await (deps.callSite ?? ((s, n, a) => callSiteTool(s, n, a, { readOnly: true })))(scope, READ_DOCUMENT_SITE_TOOL, siteArgs(code, at)).catch(
        (err: unknown) => ({ ok: false, kind: "network", code: "transport_error", status: 0, message: err instanceof Error ? err.message : String(err), hint: "" }) as const,
      );
      const o = interpretMcpResult(r);
      if (o.kind !== "ok") {
        recordSiteCall(axis, DOCUMENT_TEXT_READ, r, t0, false);
        return o.kind === "fail" ? failText(o, false) : toolErrorText(o);
      }
      const d = o.data;
      const title = typeof d.title === "string" ? d.title : code;
      if (d.text_ready !== false) {
        recordSiteCall(axis, DOCUMENT_TEXT_READ, r, t0, true);
        const text = typeof d.text === "string" ? d.text : "";
        const total = typeof d.total_chars === "number" ? d.total_chars : text.length;
        const off = typeof d.offset === "number" ? d.offset : at;
        const next = typeof d.next_offset === "number" ? d.next_offset : null;
        return answer(code, title, { text, offset: off, next_offset: next, total_chars: total }, "site");
      }
      // Site has no text yet: fetch the original through the signed link and extract here.
      const url = typeof d.url === "string" ? d.url : "";
      if (!url) {
        recordSiteCall(axis, DOCUMENT_TEXT_READ, r, t0, false);
        return ketQuaLoi(`${code} chưa có chữ trên website và không có bản gốc để đọc - nói thật với người dùng.`);
      }
      const file = await (deps.download ?? downloadDocument)(url);
      if (!file || file.data.length === 0) {
        recordSiteCall(axis, DOCUMENT_TEXT_READ, r, t0, false);
        return ketQuaLoi(`Không tải được bản gốc ${code} (quá 20 MB hoặc mạng lỗi) - nói thật và nhờ thử lại sau.`);
      }
      // [2026-10-24 09:57 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — case TL-7251 09:41 ("công cụ không trích xuất được chữ"): downloadDocument never returns an empty name
      // ("tai-lieu" when the link has none), so `file.fileName || title` never reached the title ⇒ ext "" ⇒ refused a plain .docx. Name first, then the register title.
      const ext = docExtOf(file.fileName, title);
      if (!isSupportedDocumentExtension(ext)) {
        recordSiteCall(axis, DOCUMENT_TEXT_READ, r, t0, false);
        return ketQuaLoi(`${code} là file .${ext || "?"} - chưa đọc chữ được (ảnh/scan thì dùng ${ocrToolHint()}; muốn nhận file thì send_document).`);
      }
      let text = "";
      try {
        text = (await (deps.extract ?? extractDocumentText)(file.data, ext, undefined, false, MAX_FULL_READ_CHARS)).trim();
      } catch (err) {
        recordSiteCall(axis, DOCUMENT_TEXT_READ, r, t0, false);
        return ketQuaLoi(`Không đọc được nội dung ${code}: ${err instanceof Error ? err.message : String(err)} - file có thể hỏng hoặc đặt mật khẩu.`);
      }
      recordSiteCall(axis, DOCUMENT_TEXT_READ, r, t0, true);
      if (!text) return ketQuaLoi(`${code} không có chữ đọc được (có thể là bản scan) - nói thật; muốn nhận file thì send_document.`);
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
      cache.set(key, { at: now(), title, text });
      return answer(code, title, pageOf(text, at), "cell");
    },
  });
}
