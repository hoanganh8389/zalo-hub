// @axis twin-agent-axis@1 seam SEAM-9
import { Hono } from "hono";
import { z } from "zod";
import { extractDocumentText, isSupportedDocumentExtension } from "../../documents/extract-document-text.js";
import { downloadDocument } from "../../shared/download-document.js";
import { fail } from "../errors.js";
import { logWp, type WpEnv } from "../middleware.js";

/**
 * PHASE-0.99 S99-P36…P38 (doc 80 §4) / SEAM-9 — `POST /wp/doc/extract` (Hub → cell, Bearer cell secret +
 * X-BizCity-Key-Id). The site's own PHP has no real PDF/Office engine on production (G1 in doc 80): it mints the
 * attachment's own URL (public WP media, or a signed `force_remote_evidence` URL for the few private cases - same
 * URL `class-twinchat-sources-service.php::resolve_attachment_local_path()` already trusts) and asks the cell to
 * read it instead, reusing `extractDocumentText` (the same engine already reading files the owner sends on Zalo).
 *
 * Stateless, synchronous, tenant-scoped only - no account/thread/owner involved (unlike `notebook-learned`). The
 * Hub relay (`class-router-zalo-hub-doc-extract-relay-s99.php`) resolves which cell to call from the `account_id`
 * the site names (the number that owns the ingest), but the route itself never touches that account's session.
 *
 * Image pages (scanned PDF) are NOT auto-described here (`imageDescribeAllowed=false`): this path runs on a
 * background KG-ingest tick with no `VisionIdentity`/tenant-budget context to charge, unlike the Zalo capture path.
 */

const bodySchema = z.object({
  contract: z.literal("doc-extract@1"),
  url: z.string().url(),
  ext: z.string().min(1).max(10),
  job_id: z.string().max(64).optional(),
});

function docExtractOn(): boolean {
  return (process.env.DOC_EXTRACT_ENABLED ?? "").toLowerCase() !== "off";
}

export const docExtractRoutes = new Hono<WpEnv>().post("/doc/extract", async (c) => {
  if (!docExtractOn()) return fail(c, 404, "doc_extract_off", "Trích chữ qua cell đang tắt", "Bỏ DOC_EXTRACT_ENABLED=off trên cell.");

  const parsed = bodySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return fail(c, 400, "invalid_param", "Yêu cầu trích chữ không đúng doc-extract@1", "Cần {contract, url, ext}.");
  const { url, ext, job_id } = parsed.data;

  const extLower = ext.trim().toLowerCase().replace(/^\./, "");
  if (!isSupportedDocumentExtension(extLower)) {
    return fail(c, 422, "unsupported_ext", `Định dạng ".${extLower}" chưa hỗ trợ đọc`, "Chỉ pdf/docx/xlsx/pptx.");
  }

  const file = await downloadDocument(url);
  if (!file) return fail(c, 502, "download_failed", "Cell không tải được file từ URL site đưa", "Kiểm URL còn công khai/còn hạn không.");

  try {
    const text = await extractDocumentText(file.data, extLower, undefined, false);
    logWp(c, "doc_extract", { job_id: job_id ?? "", ext: extLower, chars: text.length });
    return c.json({ ok: true, text, engine: "cell", ext: extLower });
  } catch (err) {
    return fail(c, 502, "extract_failed", "Cell đọc được file nhưng trích chữ lỗi", err instanceof Error ? err.message : String(err));
  }
});
