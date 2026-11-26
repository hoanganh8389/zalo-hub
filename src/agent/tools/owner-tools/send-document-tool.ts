/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-17 06:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-L5 — gửi lại bản gốc một tài liệu đã lưu (Bộ não thứ hai) theo mã TL-…
//
// Chủ: "gửi lại hợp đồng thuê nhà" ⇒ notebook_search thấy nguồn "hop-dong-thue.pdf (TL-123)" ⇒ send_document("TL-123"):
//   1. site MCP `document.file.link` (mode notebook, chủ/nhân sự) kiểm quyền (Q121-8) và trả link ký 15 phút;
//   2. cell tải file qua bộ tải an toàn (≤ 20 MB) rồi gửi FILE THẬT vào chính chat này (`deliverFile`: ghi history + kho thread
//      ⇒ lượt sau `send_to_contact` đính kèm được, `read_file` đọc lại được);
//   3. một hàng sổ `document.file.send` (R-EXEC-4).
// Model chỉ đưa MÃ, không bao giờ đưa URL; link ký không bao giờ nằm trong câu trả về cho model (không dán ra chat được).
// Gửi cho NGƯỜI KHÁC không đi đường này: send_document rồi send_to_contact (0.120: nháp + duyệt + chặn gửi lạnh).
// [2026-11-14 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B3 (R-VAULT-FIRST) — user-facing "Bộ não thứ hai" ⇒ "Kho tri thức" in this file (files go Vault-first, S149-C3)
import { tool } from "ai";
import { z } from "zod";
import { callSiteTool, turnSiteScopeOf } from "../../../brain-core/mcp/site-tools.js";
import type { HubMcpResult } from "../../../brain-core/mcp/hub-mcp-client.js";
import { downloadDocument, type DownloadedDocument } from "../../../shared/download-document.js";
import { isAgentRole } from "../../turn-role.js";
import { deliverFile, type DeliverCtx } from "../deliver-generated-file.js";
import { interpretMcpResult, toolErrorText, failText } from "../mcp-result.js";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";
import { recordSiteCall } from "../site-call-ledger.js";

/** mode notebook như notebook_search; gửi file vào chính chat của người hỏi ⇒ nhóm hành động (executor R1, phạm vi thread) */
export const SEND_DOCUMENT_GATE = { mode: "notebook", group: "action" } as const;
export const SEND_DOCUMENT_SITE_TOOL = "document.file.link";
/** id executor-registry@1 trên hàng sổ */
export const DOCUMENT_FILE_SEND = "document.file.send";

/** "TL-123" / "tl 123" / "123" ⇒ "TL-123"; "" khi không phải mã. THUẦN (cùng luật `id_of_code` của site). */
export function normalizeDocCode(raw: string): string {
  const m = /^\s*(?:tl[\s\-_]*)?(\d{1,12})\s*$/i.exec(raw);
  return m ? `TL-${Number(m[1])}` : "";
}

export type SendDocumentDeps = {
  scopeOf?: typeof turnSiteScopeOf;
  callSite?: (scope: NonNullable<ReturnType<typeof turnSiteScopeOf>>, name: string, args: Record<string, unknown>) => Promise<HubMcpResult>;
  download?: (url: string) => Promise<DownloadedDocument | null>;
  deliver?: (ctx: DeliverCtx, fileName: string, data: Buffer, caption: string | undefined) => Promise<string>;
};

type Ctx = Pick<ToolContext, "axis" | "isolated" | "port" | "account" | "message" | "ghiNhanDaGui">;

export function createSendDocumentTool(ctx: Ctx, deps: SendDocumentDeps = {}) {
  return tool({
    // [2026-10-27 09:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B1 — find files with journal_find (split words, mime), not notebook_search; several files ⇒ send_documents
    description:
      "Gửi lại FILE GỐC của MỘT tài liệu đã lưu vào chính cuộc trò chuyện này, theo mã TL-…. Chưa biết mã thì TÌM bằng journal_find (terms = các từ người dùng nói, split \"words\", mime khi họ nói ảnh / Word / PDF); notebook_search chỉ để đọc nội dung. Nhiều tệp khớp: liệt kê đủ và hỏi một lần rồi dùng send_documents, không gọi công cụ này lặp lại. Chỉ gửi cho người đang hỏi; muốn gửi cho người khác thì gửi về đây trước rồi dùng send_to_contact kèm file.",
    inputSchema: z.object({
      doc_code: z.string().trim().min(1).max(24).describe("Mã tài liệu dạng TL-123"),
    }),
    execute: async ({ doc_code }) => {
      const axis = ctx.axis;
      if (!axis || !isAgentRole(axis.role)) return ketQuaLoi("Chỉ chủ tài khoản hoặc nhân sự mới lấy lại được tài liệu đã lưu.");
      const code = normalizeDocCode(doc_code);
      // [2026-10-27 09:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B1 — the code is found with journal_find (not notebook_search)
      if (!code) return ketQuaLoi(`"${doc_code}" không phải mã tài liệu. Tìm tệp bằng journal_find (terms = các từ người dùng nói, split "words"), mã TL-… ở đầu mỗi dòng kết quả.`);
      const scope = (deps.scopeOf ?? turnSiteScopeOf)(axis, ctx.isolated === true, SEND_DOCUMENT_SITE_TOOL);
      if (!scope || !(axis.siteTools ?? []).some((d) => d.name === SEND_DOCUMENT_SITE_TOOL)) {
        return ketQuaLoi(SEND_DOCUMENT_NOT_READY);
      }
      const got = await fetchAndDeliverDocument(ctx, axis, scope, code, deps);
      if (!got.ok) return ketQuaLoi(got.error);
      // [2026-10-24 06:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-E3 — pin sha ⇒ TL-…@v<n> (a later send_to_contact of these bytes records delivery-evidence@1);
      // a staff member receiving the file = a delivery to another principal ⇒ document.sent now (the owner fetching their own file is not a delivery). Detached.
      void import("../../../brain-api/evidence-record.js").then(async (ev) => {
        const version = await ev.versionRefOf(scope, code);
        const sha = ev.sha256Of(got.data);
        ev.rememberSentDoc(sha, version);
        const to = axis.contact?.person_ref ?? axis.contact?.platform_ref ?? "";
        if (axis.role === "staff" && to) await ev.bizcityRecordDelivery(scope, { versionRef: version, recipientRef: to, sha256: sha });
      }).catch(() => false);
      return `${got.note} Đây là bản gốc tài liệu ${code} lấy lại từ Kho tri thức.`;
    },
  });
}

export const SEND_DOCUMENT_NOT_READY = "Website chưa có công cụ lấy lại tài liệu (PHASE-0.121 chưa triển khai, hoặc chưa cấp quyền sổ ghi chú) - chưa gửi lại được file.";
export type SiteScope = NonNullable<ReturnType<typeof turnSiteScopeOf>>;
export type DocumentFetchResult =
  | { ok: true; code: string; fileName: string; data: Buffer; note: string; site: Record<string, unknown> }
  | { ok: false; code: string; error: string };

/**
 * [2026-10-27 09:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B5 — ONE file, the exact path send_document always took (site `document.file.link` ⇒ safe download ⇒
 * `deliverFile` into this chat ⇒ one ledger call row), shared with send_documents. Never throws; the signed link never leaves this function.
 */
export async function fetchAndDeliverDocument(ctx: Ctx, axis: NonNullable<Ctx["axis"]>, scope: SiteScope, code: string, deps: SendDocumentDeps = {}, caption?: (fileName: string) => string): Promise<DocumentFetchResult> {
  const t0 = Date.now();
  const r = await (deps.callSite ?? ((s, n, a) => callSiteTool(s, n, a, { readOnly: true })))(scope, SEND_DOCUMENT_SITE_TOOL, { doc_code: code }).catch(
    (err: unknown) => ({ ok: false, kind: "network", code: "transport_error", status: 0, message: err instanceof Error ? err.message : String(err), hint: "" }) as const,
  );
  const o = interpretMcpResult(r);
  if (o.kind !== "ok") {
    recordSiteCall(axis, DOCUMENT_FILE_SEND, r, t0, false);
    return { ok: false, code, error: (o.kind === "fail" ? failText(o, false) : toolErrorText(o)).loi };
  }
  const url = typeof o.data.url === "string" ? o.data.url : "";
  const fileName = typeof o.data.file_name === "string" && o.data.file_name ? o.data.file_name : `${code}.bin`;
  if (!url) {
    recordSiteCall(axis, DOCUMENT_FILE_SEND, r, t0, false);
    return { ok: false, code, error: `Website không trả link cho ${code} - chưa gửi lại được.` };
  }
  const file = await (deps.download ?? downloadDocument)(url).catch(() => null);
  if (!file || file.data.length === 0) {
    recordSiteCall(axis, DOCUMENT_FILE_SEND, r, t0, false);
    return { ok: false, code, error: `Không tải được file ${fileName} (${code}) từ website (quá 20 MB hoặc mạng lỗi) - nói thật với người dùng và nhờ thử lại sau.` };
  }
  const note = await (deps.deliver ?? deliverFile)(ctx, fileName, file.data, caption ? caption(fileName) : `📎 ${fileName} (${code})`);
  recordSiteCall(axis, DOCUMENT_FILE_SEND, r, t0, true);
  const { url: _signed, ...site } = o.data;
  return { ok: true, code, fileName, data: file.data, note, site };
}
