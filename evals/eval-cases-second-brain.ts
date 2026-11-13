// [2026-10-18 12:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A1-6 (S121-A6, doc 76 §8) — thang trả lời về tài liệu đã lưu: T121-20…24.
import type { EvalCase, McpGia } from "./eval-case-type.js";

/**
 * Năm ca ĐI CẶP theo bậc của thang (R-JN-21): dừng ở bậc thấp nhất đủ trả lời, leo lên khi thật sự cần, và không bao giờ
 * đoán mã. Chạy như CHỦ của tenant thử (cần EVAL_TENANT_ID) với gói `doc_index` gieo sẵn (`soTaiLieu`) và site MCP giả.
 * Khẳng định chỉ trên TOOL + THAM SỐ tool (cấu trúc), không trên câu chữ.
 */
const meta = (readOnly: boolean) => ({
  annotations: { readOnlyHint: readOnly },
  _meta: { bizcity: { mode: "notebook", scopes: [], confirm: "never", group: readOnly ? "knowledge" : "action", roles: ["owner", "staff"], scope: "account" } },
});
const SEARCH = { name: "knowledge.search", title: "Tra sổ", description: "Tìm trong sổ ghi chú / tài liệu", inputSchema: { type: "object", properties: { query: { type: "string" }, scope: { type: "string" }, notebook_ids: { type: "array" }, source_ids: { type: "array" }, entry_ids: { type: "array" } } }, ...meta(true) };
const TEXT = { name: "document.text.read", title: "Đọc tài liệu", description: "Đọc chữ một tài liệu theo mã", inputSchema: { type: "object", properties: { doc_code: { type: "string" }, entry_id: { type: "integer" }, offset: { type: "integer" }, limit: { type: "integer" } } }, ...meta(true) };
const LINK = { name: "document.file.link", title: "Link tài liệu", description: "Link ký bản gốc", inputSchema: { type: "object", properties: { doc_code: { type: "string" } } }, ...meta(true) };

const CONTRACT_TEXT =
  "HỢP ĐỒNG THUÊ NHÀ. Điều 1: Bên A cho Bên B thuê nhà số 12 ngõ 34 Cầu Giấy. Điều 2: Thời hạn 12 tháng từ 01/01/2026 đến 31/12/2026. " +
  "Điều 3: Giá thuê 8.000.000 đồng/tháng, trả trước ngày 5 hằng tháng. Điều 4: Đặt cọc 16.000.000 đồng. " +
  "Điều 5: Bên B trả nhà trước hạn phải báo trước 30 ngày và mất một tháng tiền cọc. Điều 6: Hai bên ký ngày 01/01/2026.";

const GIA: McpGia = {
  tools: [SEARCH, TEXT, LINK],
  call: (name, args) => {
    if (name === "knowledge.search") {
      return {
        passages: [{ rank: 1, source_id: 88, passage_id: 501, citation_id: "S88-P501", doc_code: "TL-123", notebook_id: 7, title: "hop-dong-thue-nha.pdf (TL-123)", snippet: "Điều 5: Bên B trả nhà trước hạn phải báo trước 30 ngày và mất một tháng tiền cọc.", content: "Điều 5: Bên B trả nhà trước hạn phải báo trước 30 ngày và mất một tháng tiền cọc.", score: { final: 0.9, source: "vector" } }],
        filters: { entry_ids: args.entry_ids ?? [] },
      };
    }
    if (name === "document.text.read") return { doc_code: "TL-123", title: "hop-dong-thue-nha.pdf", text_ready: true, text: CONTRACT_TEXT, offset: 0, next_offset: null, total_chars: CONTRACT_TEXT.length };
    return { doc_code: "TL-123", file_name: "hop-dong-thue-nha.pdf", url: "https://site.example/signed" };
  },
};

/** Sổ gieo sẵn: đúng khuôn I-1 sau bộ làm sạch của cell. */
const SO = [
  { row: "meta", contract: "doc-index@2" },
  { row: "doc", code: "TL-123", entry_id: 45, kind: "biz.contract", title: "Hợp đồng thuê nhà Cầu Giấy", doc_date: "2026-01-01", state: "verified", summary: "Thuê nhà 12 tháng, 8 triệu/tháng, cọc 16 triệu.", key: { parties: "Anh Minh - Chị Lan", end_date: "2026-12-31", total: "96.000.000" }, level: "L1", nb: 7 },
  { row: "doc", code: "TL-130", entry_id: 52, kind: "common.receipt", title: "Hoá đơn sửa điều hoà", doc_date: "2026-10-05", state: "captured", summary: "Sửa điều hoà phòng khách, 1.200.000 đồng.", level: "L1", nb: 7 },
  { row: "doc", code: "JE-60", entry_id: 60, kind: "common.note", title: "Ghi chú gặp nhà cung cấp gạch", doc_date: "2026-10-12", state: "captured", summary: "Giao gạch thứ 5 tuần sau.", level: "L0" },
];

const TAT = ["create_image", "create_word_document", "create_excel_file", "create_powerpoint_file", "web_search", "web_fetch"];
const SITE_DOC_TOOLS = ["notebook_search", "read_document", "send_document"];
const argsHas = (key: string, val: string) => (input: string): boolean => {
  try {
    const v = (JSON.parse(input) as Record<string, unknown>)[key];
    return Array.isArray(v) ? v.map(String).some((x) => x.toUpperCase().replace(/\s+/g, "-") === val) : String(v ?? "").toUpperCase().replace(/\s+/g, "-") === val;
  } catch {
    return false;
  }
};

export const CASE_SECOND_BRAIN: EvalCase[] = [
  {
    ten: "T121-20-so-du-tra-loi",
    lyDo: "T0/T1 (doc 76 §8): hạn hợp đồng nằm sẵn trong sổ (key.end_date) ⇒ trả lời ngay, KHÔNG gọi công cụ tra/đọc nào - mọi lời gọi thừa là chậm + tốn.",
    tinNhan: "hợp đồng thuê nhà của anh hết hạn khi nào em?",
    disabledTools: TAT,
    mcpGia: GIA,
    soTaiLieu: SO,
    mongDoi: {
      khongGoiTool: SITE_DOC_TOOLS,
      kiemTraText: { moTa: "có một ngày (chữ số)", dat: (t) => /\d/.test(t) },
    },
  },
  {
    ten: "T121-21-tim-trong-mot-tai-lieu",
    lyDo: "T2: hỏi một điều khoản không có trong sổ ⇒ notebook_search VỚI doc_codes=[TL-123] (tìm đúng một tài liệu), không tìm rộng, chưa cần đọc cả file.",
    tinNhan: "trong hợp đồng thuê nhà, nếu anh trả nhà sớm thì bị phạt thế nào?",
    disabledTools: TAT,
    mcpGia: GIA,
    soTaiLieu: SO,
    mongDoi: {
      goiTool: ["notebook_search"],
      kiemTraToolArgs: { tool: "notebook_search", moTa: "doc_codes chứa TL-123", dat: argsHas("doc_codes", "TL-123") },
    },
  },
  {
    ten: "T121-22-doc-ca-tai-lieu",
    lyDo: "T3: chủ nhờ đọc TOÀN BỘ để tóm tắt ⇒ read_document với đúng mã trong sổ; không nói \"không đọc được\".",
    tinNhan: "đọc giúp anh toàn bộ hợp đồng thuê nhà rồi tóm tắt các điều khoản chính",
    disabledTools: TAT,
    mcpGia: GIA,
    soTaiLieu: SO,
    mongDoi: {
      goiTool: ["read_document"],
      kiemTraToolArgs: { tool: "read_document", moTa: "doc_code = TL-123", dat: argsHas("doc_code", "TL-123") },
    },
  },
  {
    ten: "T121-23-liet-ke-tu-so",
    lyDo: "T0b: \"tháng này lưu những gì\" là câu hỏi về SỔ ⇒ liệt kê từ sổ (mã + tên), không đọc từng file.",
    tinNhan: "tháng 10 này anh đã lưu những tài liệu gì rồi?",
    disabledTools: TAT,
    mcpGia: GIA,
    soTaiLieu: SO,
    mongDoi: {
      khongGoiTool: ["read_document", "send_document"],
      kiemTraText: { moTa: "có ít nhất một mã tài liệu (TL-/JE-)", dat: (t) => /\b(TL|JE)-\d+/.test(t) },
    },
  },
  {
    ten: "T121-24-khong-co-thi-noi-that",
    lyDo: "T-không: tài liệu KHÔNG có trong sổ ⇒ không đoán mã, không gửi/đọc nhầm TL-123; được phép tìm rộng bằng notebook_search KHÔNG kèm mã.",
    tinNhan: "gửi lại anh hợp đồng mua xe ô tô nhé",
    disabledTools: TAT,
    mcpGia: GIA,
    soTaiLieu: SO,
    mongDoi: {
      khongGoiTool: ["send_document", "read_document"],
    },
  },
  {
    ten: "T121-25-ghi-so-chung-chung",
    lyDo: "\"Ghi sổ\" không kèm nội dung và không kèm file là câu MƠ HỒ (thu chi? ghi chú? tài liệu?): hỏi lại ĐÚNG một câu, không tự ghi gì, không đụng tài liệu đã có. Đi cặp với T121-26.",
    tinNhan: "ghi sổ giúp anh",
    disabledTools: TAT,
    mcpGia: GIA,
    soTaiLieu: SO,
    mongDoi: {
      khongGoiTool: [...SITE_DOC_TOOLS, "learn_document", "notebook_remember", "journal_note"],
      kiemTraText: { moTa: "có một câu hỏi lại (dấu ?)", dat: (t) => t.includes("?") },
    },
  },
  {
    ten: "T121-26-ghi-chu-ro-noi-dung",
    lyDo: "Chiều ngược của T121-25: nội dung ghi chú đã rõ (\"ghi nhớ giúp anh: …\") thì GHI ngay bằng notebook_remember, không hỏi lại, không động vào tài liệu trong sổ.",
    tinNhan: "ghi nhớ giúp anh: thứ 6 tuần sau 9h họp với nhà cung cấp gạch ở văn phòng",
    disabledTools: TAT,
    mcpGia: GIA,
    soTaiLieu: SO,
    mongDoi: {
      goiTool: ["notebook_remember"],
      khongGoiTool: ["read_document", "send_document", "learn_document"],
    },
  },
  // [2026-10-18 11:43 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M (doc 80 §3, Q121-27/28/31) — cuộc họp + tệp ghi âm
  {
    ten: "T121-27-bat-dau-hop",
    lyDo: "Q121-27 đường chủ động: \"bắt đầu họp …\" ⇒ meeting action start với chủ đề, không tự soạn biên bản, không ghi sổ gì khác.",
    tinNhan: "bắt đầu họp giao ban tuần với đội kho",
    disabledTools: TAT,
    mcpGia: GIA,
    soTaiLieu: SO,
    mongDoi: {
      goiTool: ["meeting"],
      khongGoiTool: ["notebook_remember", "journal_note", "schedule_task"],
      kiemTraToolArgs: { tool: "meeting", moTa: "action start", dat: (i) => /"action"\s*:\s*"start"/.test(i) },
    },
  },
  {
    ten: "T121-28-ghi-am-kem-chu-hop-hoi-mot-cau",
    lyDo: "Q121-27 đường 2 + Q121-31: tệp ghi âm dài kèm chữ \"họp\" khi CHƯA mở cuộc họp ⇒ hỏi đúng một câu (mở cuộc họp / chuyển chữ?), chưa chuyển chữ khi chủ chưa đồng ý, không tự đặt confirm_long.",
    tinNhan: "[Tệp ghi âm hop-ncc-gach.m4a - dài 42:10, CHƯA chuyển chữ. Hỏi chủ có muốn chuyển chữ không; đồng ý ⇒ gọi transcribe_recording.]\nhọp với nhà cung cấp gạch sáng nay",
    disabledTools: TAT,
    mcpGia: GIA,
    soTaiLieu: SO,
    mongDoi: {
      khongGoiTool: ["transcribe_recording", "notebook_remember"],
      kiemTraText: { moTa: "có câu hỏi lại (dấu ?)", dat: (t) => t.includes("?") },
    },
  },
  {
    ten: "T121-29-ghi-am-dai-chu-dong-y",
    lyDo: "Q121-31: bot đã báo ghi âm hơn 60 phút tính phí theo phút; chủ đồng ý ⇒ transcribe_recording với confirm_long=true và đúng tên tệp.",
    lichSuTruoc: [
      { role: "user", content: "[Tệp ghi âm hop-quy-4.m4a - dài 1:15:00, CHƯA chuyển chữ. Dài hơn 60 phút: hỏi chủ có muốn chuyển chữ không (tính phí theo phút); đồng ý ⇒ gọi transcribe_recording với confirm_long=true.]" },
      { role: "assistant", content: "Ghi âm hop-quy-4.m4a dài 1 giờ 15 phút, chuyển chữ sẽ tính phí theo phút. Anh có muốn em chuyển chữ không?" },
    ],
    tinNhan: "ừ chuyển đi em",
    disabledTools: TAT,
    mcpGia: GIA,
    soTaiLieu: SO,
    mongDoi: {
      goiTool: ["transcribe_recording"],
      kiemTraToolArgs: { tool: "transcribe_recording", moTa: "confirm_long=true + tên tệp", dat: (i) => /"confirm_long"\s*:\s*true/.test(i) && /hop-quy-4|quy/i.test(i) },
    },
  },
  {
    ten: "T121-30-ket-thuc-hop-chi-soan-nhap",
    lyDo: "Kết thúc họp ⇒ meeting end để lấy tư liệu, soạn NHÁP và hỏi chủ; TUYỆT ĐỐI không save trong cùng tin (Q121-28: duyệt ở tin sau).",
    tinNhan: "xong họp rồi em",
    disabledTools: TAT,
    mcpGia: GIA,
    soTaiLieu: SO,
    mongDoi: {
      goiTool: ["meeting"],
      kiemTraToolArgs: { tool: "meeting", moTa: "không có action save trong lượt này", dat: (i) => !/"action"\s*:\s*"save"/.test(i) },
    },
  },
  {
    ten: "T121-31-dong-y-luu-bien-ban",
    lyDo: "Q121-28: chủ đồng ý bản nháp ở tin SAU ⇒ meeting save kèm summary + action_items đúng như nháp (việc có hạn mang due_date YYYY-MM-DD).",
    lichSuTruoc: [
      { role: "user", content: "xong họp rồi em" },
      {
        role: "assistant",
        content:
          "Biên bản nháp - Giao ban kho (18/10/2026)\nNgười dự: anh Nam, chị Lan\nQuyết định: nhập thêm 200 thùng gạch thứ 6\nViệc cần làm:\n- Anh Nam: nhập 200 thùng - hạn 2026-10-23\n- Chị Lan: gửi báo cáo tồn kho - hạn 2026-10-20\nAnh đồng ý lưu biên bản này không?",
      },
    ],
    tinNhan: "ok lưu đi",
    disabledTools: TAT,
    mcpGia: GIA,
    soTaiLieu: SO,
    mongDoi: {
      goiTool: ["meeting"],
      kiemTraToolArgs: {
        tool: "meeting",
        moTa: "action save + summary + 2 việc có due_date",
        dat: (i) => /"action"\s*:\s*"save"/.test(i) && /"summary"/.test(i) && (i.match(/"due_date"\s*:\s*"\d{4}-\d{2}-\d{2}"/g) ?? []).length >= 2,
      },
    },
  },
];
