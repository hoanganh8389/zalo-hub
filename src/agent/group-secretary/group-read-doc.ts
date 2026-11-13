/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 02:08 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — chủ: "cho phép hỏi nhanh ngay trong nhóm" (tóm tắt / hỏi nội dung một tệp nhóm đã lưu, trả lời ngay trong nhóm).
//
// `group_brief` action `read` + doc_code (TL-…): ĐỌC chữ của MỘT tài liệu nhóm đã lưu, từng trang ≤ 6000 ký tự.
//   - chỉ tài liệu nằm trong sổ của CHÍNH nhóm này (site `group.files`, tag grp-<gid>) — người được giao không đọc được tài liệu khác của chủ;
//   - chữ lấy từ site `document.text.read` (đã trích lúc lưu); site chưa có chữ ⇒ cell tải bản gốc bằng link ký và tự trích (như read_document), trang sau đọc từ bộ nhớ đệm 10 phút;
//   - chữ tài liệu là DỮ LIỆU của bên thứ ba, bọc "không tin" trước khi vào model; link ký không bao giờ vào câu trả về.
import { MAX_FULL_READ_CHARS, extractDocumentText, isSupportedDocumentExtension } from "../../documents/extract-document-text.js";
import { downloadDocument, type DownloadedDocument } from "../../shared/download-document.js";
import { docExtOf } from "../../scheduler/auto-summary.js";
import type { interpretMcpResult } from "../tools/mcp-result.js";
import type { HubMcpResult } from "../../brain-core/mcp/hub-mcp-client.js";
import { ketQuaLoi, type KetQuaLoiTool } from "../tools/tool-failure-result.js";
import { wrapUntrustedContent } from "../tools/wrap-untrusted-content.js";

export const GROUP_READ_DOC_TOOL = "document.text.read";
export const GROUP_READ_PAGE = 6000;
const FILES_PAGE = 20;
const FILES_MAX_PAGES = 5;
const CACHE_TTL_MS = 10 * 60_000;
const CACHE_MAX = 4;

type Site = (name: string, args: Record<string, unknown>, readOnly: boolean) => Promise<{ r: HubMcpResult; o: ReturnType<typeof interpretMcpResult> }>;

export type GroupReadDocDeps = {
  download?: (url: string) => Promise<DownloadedDocument | null>;
  extract?: typeof extractDocumentText;
  now?: () => number;
};

const cache = new Map<string, { at: number; title: string; text: string }>();
export function resetGroupReadDocCacheForTest(): void {
  cache.clear();
}

/** TL-123 (any case / spacing) ⇒ "TL-123"; anything else ⇒ "". Pure. */
export function groupDocCodeOf(raw: unknown): string {
  const m = /^\s*TL\s*-?\s*(\d{1,12})\s*$/i.exec(String(raw ?? ""));
  return m ? `TL-${m[1]}` : "";
}

/** One page of `text` from `offset`. Pure. */
export function groupPageOf(text: string, offset: number, limit = GROUP_READ_PAGE): { text: string; offset: number; next_offset: number | null; total_chars: number } {
  const total = text.length;
  const from = Math.max(0, Math.min(offset, total));
  const slice = text.slice(from, from + Math.max(1, Math.min(limit, GROUP_READ_PAGE)));
  const end = from + slice.length;
  return { text: slice, offset: from, next_offset: end < total ? end : null, total_chars: total };
}

function reply(code: string, title: string, p: ReturnType<typeof groupPageOf>, groupName: string): string {
  const more = p.next_offset !== null ? `Còn ${p.total_chars - p.next_offset} ký tự. Tóm tắt / trả lời cả tài liệu thì gọi lại action read với doc_code="${code}" offset=${p.next_offset} và đọc HẾT các trang trước khi kết luận.` : "Đã tới cuối tài liệu.";
  return [
    `Tài liệu ${code} · ${title} (nhóm ${groupName}) — ký tự ${p.offset}–${p.offset + p.text.length} / ${p.total_chars}. ${more}`,
    wrapUntrustedContent(p.text, `Nội dung tài liệu ${code}`),
    "Chỉ dùng chữ trên để trả lời (dẫn mã " + code + "); không bịa phần chưa đọc. Trả lời NGAY trong nhóm, ngắn gọn.",
  ].join("\n");
}

/** Is `code` one of this group's saved documents? Pages `group.files` (≤ 5 × 20). */
async function groupHasDoc(site: Site, groupArgs: Record<string, unknown>, code: string): Promise<{ ok: boolean; title: string; error?: KetQuaLoiTool }> {
  for (let page = 0; page < FILES_MAX_PAGES; page++) {
    const { o } = await site("group.files", { ...groupArgs, limit: FILES_PAGE, offset: page * FILES_PAGE }, true);
    if (o.kind !== "ok") return { ok: false, title: "", error: ketQuaLoi("Chưa đọc được danh sách tài liệu của nhóm — thử lại sau, nói thật một câu.") };
    const items = (Array.isArray(o.data.items) ? o.data.items : []) as Record<string, unknown>[];
    const hit = items.find((i) => String(i.doc_code ?? "") === code && i.state !== "failed");
    if (hit) return { ok: true, title: String(hit.title ?? code) };
    if (items.length < FILES_PAGE) break;
  }
  return { ok: false, title: "" };
}

export async function runGroupReadDoc(
  site: Site,
  groupArgs: Record<string, unknown>,
  scopeKey: string,
  groupName: string,
  input: { doc_code?: string; offset?: number },
  deps: GroupReadDocDeps = {},
): Promise<string | KetQuaLoiTool> {
  const code = groupDocCodeOf(input.doc_code);
  if (!code) return ketQuaLoi('Cần mã tài liệu dạng TL-123. Gọi group_brief action "files" để xem mã các tệp của nhóm (mới nhất trước), rồi đọc bằng action "read" + doc_code.');
  const at = Math.max(0, Math.floor(Number(input.offset ?? 0)) || 0);
  const now = deps.now ?? Date.now;
  const key = `${scopeKey}|${code}`;
  const hit = cache.get(key);
  if (hit && at > 0 && now() - hit.at <= CACHE_TTL_MS) return reply(code, hit.title, groupPageOf(hit.text, at), groupName);

  const inGroup = await groupHasDoc(site, groupArgs, code);
  if (inGroup.error) return inGroup.error;
  if (!inGroup.ok) return ketQuaLoi(`${code} không nằm trong các tài liệu đã lưu của nhóm này — chỉ đọc được tài liệu của nhóm đang hỏi. Nói thật một câu; gợi ý gọi action "files" để xem mã đúng.`);

  const { o } = await site(GROUP_READ_DOC_TOOL, { doc_code: code, offset: at, limit: GROUP_READ_PAGE }, true);
  if (o.kind !== "ok") return ketQuaLoi(`Website chưa đọc được nội dung ${code} lúc này — nói thật một câu, đừng đoán nội dung.`);
  const d = o.data;
  const title = typeof d.title === "string" && d.title ? d.title : inGroup.title;
  if (d.text_ready !== false) {
    const text = typeof d.text === "string" ? d.text : "";
    if (!text.trim()) return ketQuaLoi(`${code} không có chữ đọc được (có thể là bản scan / ảnh) — nói thật, đừng đoán nội dung.`);
    const total = typeof d.total_chars === "number" ? d.total_chars : text.length;
    const off = typeof d.offset === "number" ? d.offset : at;
    const next = typeof d.next_offset === "number" ? d.next_offset : null;
    return reply(code, title, { text, offset: off, next_offset: next, total_chars: total }, groupName);
  }
  // site has no text yet ⇒ download the original through the signed link and extract it here (same as read_document)
  const url = typeof d.url === "string" ? d.url : "";
  if (!url) return ketQuaLoi(`${code} chưa có chữ trên website và không có bản gốc để đọc — nói thật, đừng đoán nội dung.`);
  const file = await (deps.download ?? downloadDocument)(url);
  if (!file || file.data.length === 0) return ketQuaLoi(`Không tải được bản gốc ${code} (quá 20 MB hoặc mạng lỗi) — nói thật và nhờ thử lại sau.`);
  const ext = docExtOf(file.fileName, title); // [2026-10-24 09:57 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — same fix as read_document (downloaded name is never empty)
  if (!isSupportedDocumentExtension(ext)) return ketQuaLoi(`${code} là file .${ext || "?"} — chưa đọc chữ được; nói thật một câu.`);
  let text = "";
  try {
    text = (await (deps.extract ?? extractDocumentText)(file.data, ext, undefined, false, MAX_FULL_READ_CHARS)).trim();
  } catch (err) {
    return ketQuaLoi(`Không đọc được nội dung ${code}: ${err instanceof Error ? err.message : String(err)} — file có thể hỏng hoặc đặt mật khẩu.`);
  }
  if (!text) return ketQuaLoi(`${code} không có chữ đọc được (có thể là bản scan) — nói thật, đừng đoán nội dung.`);
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(key, { at: now(), title, text });
  return reply(code, title, groupPageOf(text, at), groupName);
}
