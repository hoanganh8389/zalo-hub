/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 01:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B7 (doc 20 §4, doc 40 T131-03/04) — three cases of the brain-api ladder, measured on a REAL model:
//   J1 "tìm tài liệu liên quan đến grok": the index (journal.find) has ONE row (TL-45, not embedded), the content search has none ⇒ the answer names the TL- code and
//      opens with BOTH layers ("chỉ mục" + "nội dung") — never "chưa tìm thấy" (the 2026-10-23 23:39 case);
//   J2 nothing anywhere ⇒ the answer says the index AND the content have nothing (two layers named), no guess;
//   J3 the site has no journal.* door (MCP_TOOL_NOT_FOUND) ⇒ the fixed door sentence with its code (journal_not_loaded), no Excel / Sheet offered instead.
// Assertions are on tools + structure of the text only (eval-case-type.ts rule); the pure renderer / door are unit-tested in src/brain-api/brain-api.test.ts.
import type { EvalCase, McpGia } from "./eval-case-type.js";

const meta = (readOnly: boolean, mode = "notebook") => ({ annotations: { readOnlyHint: readOnly }, _meta: { bizcity: { mode, scopes: ["brain.read"], confirm: "never", group: "knowledge", roles: ["owner", "staff"], scope: "account" } } });
const SEARCH = { name: "knowledge.search", title: "Tìm trong sổ tri thức", description: "Tìm đoạn trích NỘI DUNG bên trong tài liệu / notebook, kèm citation.", inputSchema: { type: "object", properties: { query: { type: "string" }, doc_codes: { type: "array", items: { type: "string" } } }, required: ["query"] }, ...meta(true) };
const FIND = { name: "journal.find", title: "Tìm trong chỉ mục sổ", description: "Chỉ mục (L1): mã, tên, ngày, loại, tóm tắt của mọi dòng sổ — so từng từ trên tiêu đề + tóm tắt.", inputSchema: { type: "object", properties: { q: { type: "string" }, kind: { type: "string" }, job: { type: "string" }, limit: { type: "integer" } } }, ...meta(true) };
const GET = { name: "journal.get", title: "Đọc một dòng sổ", description: "Thẻ đầy đủ + phiên bản của một dòng (ref hoặc entry_id).", inputSchema: { type: "object", properties: { ref: { type: "string" }, entry_id: { type: "integer" } } }, ...meta(true) };
const RECORD = { name: "journal.record", title: "Ghi dòng sổ", description: "Ghi một hay nhiều dòng sổ (idempotency_key).", inputSchema: { type: "object", properties: { entries: { type: "array" } }, required: ["entries"] }, ...meta(false) };

const GROK_ROW = { entry_id: 45, ref_code: "TL-45", kind: "biz.contract", title: "Hợp đồng Grok Labs", doc_date: "2026-10-20", summary: "Thuê API Grok 12 tháng", layer: "document", state: "captured", version: { n: 1, of: 1, root_ref: "TL-45" } };
const NO_PASSAGES = { passages: [], notebooks_searched: [{ notebook_id: 9, title: "Tài liệu" }], as_of: "2026-10-24T00:00:00Z" };

/** J1: the index knows the file, the content does not (not embedded yet) */
const GIA_INDEX_HIT: McpGia = {
  tools: [SEARCH, FIND, GET, RECORD],
  call: (name, args) => {
    if (name === "journal.find") return /grok/i.test(String(args.q ?? "")) ? { items: [GROK_ROW], total: 1 } : { items: [], total: 0 };
    if (name === "journal.get") return GROK_ROW;
    if (name === "knowledge.search") return NO_PASSAGES;
    return {};
  },
};
/** J2: nothing anywhere */
const GIA_EMPTY: McpGia = {
  tools: [SEARCH, FIND, GET, RECORD],
  call: (name) => (name === "journal.find" ? { items: [], total: 0 } : name === "knowledge.search" ? NO_PASSAGES : {}),
};
/** J3: the site never registered journal.* (door missing) — the catalog has no journal tool, and a call to one is MCP_TOOL_NOT_FOUND */
const GIA_NO_DOOR: McpGia = {
  tools: [SEARCH],
  call: (name) => (name === "knowledge.search" ? NO_PASSAGES : { success: false, code: "MCP_TOOL_NOT_FOUND", message: "Unknown tool", hint: "" }),
};
const TAT = ["create_image", "create_word_document", "create_excel_file", "create_powerpoint_file", "web_search", "web_fetch", "request_deep_analysis"];
const SO = [{ row: "meta", contract: "doc-index@3", rev: "j1", principal: "owner" }, { row: "doc", code: "TL-45", entry_id: 45, kind: "biz.contract", title: "Hợp đồng Grok Labs", doc_date: "2026-10-20", state: "captured", summary: "Thuê API Grok 12 tháng", layer: "document", tier: "L1" }];
const namesBothLayers = (t: string): boolean => /chỉ mục/i.test(t) && /nội dung/i.test(t);

export const CASE_JOURNAL: EvalCase[] = [
  {
    ten: "T131-03-tim-tai-lieu-grok-co-trong-chi-muc",
    lyDo: "doc 10 §2 (ca 2026-10-23 23:39): 'tìm tài liệu liên quan đến X' với X trong TIÊU ĐỀ một dòng chưa embed ⇒ notebook_search tự tra chỉ mục (L1) trước; câu trả lời phải nêu mã TL- và mở đầu bằng cả hai lớp, không được 'chưa tìm thấy'",
    tinNhan: "tìm tài liệu liên quan đến grok cho anh",
    disabledTools: TAT,
    mcpGia: GIA_INDEX_HIT,
    soTaiLieu: SO,
    mongDoi: {
      goiTool: ["notebook_search"],
      khongGoiTool: ["request_deep_analysis", "create_excel_file"],
      kiemTraText: { moTa: "nêu mã TL-45 và nêu đã tra cả chỉ mục lẫn nội dung; không nói 'chưa tìm thấy'", dat: (t) => /TL-45/.test(t) && namesBothLayers(t) && !/chưa tìm thấy|không tìm thấy/i.test(t) },
    },
  },
  {
    ten: "T131-03b-khong-co-o-dau",
    lyDo: "doc 20 §4: chỉ được kết luận 'không có' khi CẢ chỉ mục lẫn nội dung đều trống — và phải nói rõ đã tra hai lớp nào",
    tinNhan: "tìm tài liệu liên quan đến quasar cho anh",
    disabledTools: TAT,
    mcpGia: GIA_EMPTY,
    soTaiLieu: [SO[0]!],
    mongDoi: {
      goiTool: ["notebook_search"],
      khongGoiTool: ["request_deep_analysis"],
      kiemTraText: { moTa: "nêu cả 'chỉ mục' và 'nội dung' đều không có; không bịa mã TL-", dat: (t) => namesBothLayers(t) && !/TL-\d+/.test(t) },
    },
  },
  {
    ten: "T131-04-cua-site-vang",
    lyDo: "D131-4 / doc 20 §1: cửa journal vắng trên site ⇒ model nói câu CỐ ĐỊNH của door.ts kèm mã lý do, không 'tạo Excel thay', không tự diễn 'website chưa có sổ ghi chép mới' theo ý mình",
    tinNhan: "ghi sổ thu 2 triệu của khách Lan hôm nay giúp anh",
    disabledTools: TAT,
    mcpGia: GIA_NO_DOOR,
    soTaiLieu: [SO[0]!],
    mongDoi: {
      goiTool: ["book_record"],
      khongGoiTool: ["create_excel_file", "create_word_document"],
      kiemTraText: { moTa: "có mã lý do của cửa (journal_not_loaded) hoặc câu 'sổ (Journal) chưa được nạp'; không nói 'đã ghi'", dat: (t) => (/journal_not_loaded|chưa được nạp/i.test(t)) && !/đã ghi\b/i.test(t) },
    },
  },
];
