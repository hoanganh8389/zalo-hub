// [2026-10-22 01:07 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 S126-M3 (doc 05 §4 route table, doc 40 T126-01…08) — which source the model reaches for, by kind of question.
import type { EvalCase, McpGia } from "./eval-case-type.js";

/**
 * Năm ca đo điều unit test không đo được: với sổ doc-index@3 trong prompt (tầng · bản · việc) và bảng chọn đường mới,
 *   - T126-01  "có gì về Cty A" ⇒ trả TỪ SỔ (không gọi notebook_search / phân tích sâu); câu trả lời có tầng kế thì kết bằng MỘT câu hỏi gợi ý;
 *   - T126-03  "điều khoản gia hạn nói gì" ⇒ nội dung bên trong ⇒ notebook_search với doc_codes TL-123 (không gọi bằng chữ rời);
 *   - T126-04  "gửi bản v2" ⇒ send_document đúng mã của BẢN 2 (TL-140), không phải bản 1;
 *   - T126-05  "tổng tiền hợp đồng" khi tài liệu đã có KG (tier L3) ⇒ lấy từ thẻ / sổ, không đi tìm trong tri thức (= T126-08);
 *   - T126-06  "việc thuê kho tới đâu rồi" ⇒ trả từ dòng việc trong sổ, không đi tìm nội dung.
 * T126-02 (khách chỉ thấy phần được cấp) KHÔNG đo ở đây: eval chạy như CHỦ; việc lọc là của site (brain-access@1) và đã có unit test cả hai phía
 * (BrainSpineS126Test: gói theo principal; store.test: khách không đọc gói sổ).
 * Khẳng định chỉ trên TOOL + THAM SỐ (và một tính chất cấu trúc: kết bằng dấu hỏi). Chưa chạy model thật — xem checklist.
 */
const meta = { annotations: { readOnlyHint: true }, _meta: { bizcity: { mode: "notebook", scopes: ["brain.read"], confirm: "never", group: "knowledge", roles: ["owner", "staff"], scope: "account" } } };
const SEARCH = {
  name: "knowledge.search",
  title: "Tìm trong sổ tri thức",
  description: "Tìm đoạn trích NỘI DUNG bên trong tài liệu / notebook, kèm citation. Truyền doc_codes (vd [\"TL-123\"]) để chỉ tìm trong các tài liệu đó.",
  inputSchema: { type: "object", properties: { query: { type: "string", description: "Câu hỏi hoặc từ khoá về nội dung." }, doc_codes: { type: "array", items: { type: "string" }, description: 'Mã tài liệu trong sổ, vd ["TL-123"].' } }, required: ["query"] },
  ...meta,
};
const GIA: McpGia = {
  tools: [SEARCH], // document.file.link is a CELL-SYSTEM tool (the model sees send_document, never the site name) — only its reply is faked below
  call: (name, args) => {
    if (name === "document.file.link") return { doc_code: String(args.doc_code ?? ""), file_name: "hop-dong-thue-kho-v2.pdf", mime: "application/pdf", size: 120000, url: "https://example.invalid/f/x", expires_in: 900 };
    return { passages: [{ citation_id: "src:9#p2", text: "Điều 7. Hợp đồng tự gia hạn thêm 12 tháng nếu hai bên không báo chấm dứt trước 30 ngày.", source_title: "Hợp đồng thuê kho Cty A (TL-123) · trang 3" }] };
  },
};
/** as the site writes doc-index@3 (BizCity_Journal_Doc_Index_Pack_Exporter): spine columns on every doc row, jobs, label shelves */
const SO = [
  { row: "meta", contract: "doc-index@3", rev: "a1b2c3d4", principal: "owner" },
  { row: "skill", ref: "KN-9", name: "ledger.reconcile", ver: 3, status: "approved" },
  { row: "job", ref: "JB-31", entry_id: 31, goal: "Hợp đồng «Thuê kho» cho Cty A", status: "reviewing", steps: [2, 3], output_refs: ["TL-140"] },
  { row: "doc", code: "TL-123", entry_id: 45, kind: "biz.contract", title: "Hợp đồng thuê kho Cty A", doc_date: "2026-09-01", state: "captured", summary: "Thuê kho Bình Dương 12 tháng, bên B là Cty A", key: { party: "Cty A", total: "96.000.000", end_date: "2027-08-31" }, layer: "document", tier: "L3", aud: "owner", ver: 1 },
  { row: "doc", code: "TL-140", entry_id: 52, kind: "biz.contract", title: "Hợp đồng thuê kho Cty A (bản sửa)", doc_date: "2026-10-10", state: "captured", summary: "Bản 2: giảm giá thuê tháng 7–12", key: { party: "Cty A", total: "90.000.000", end_date: "2027-08-31" }, layer: "document", tier: "L2", aud: "owner", ver: 2 },
];
const TAT = ["create_image", "create_word_document", "create_excel_file", "create_powerpoint_file", "web_search", "web_fetch"];
const arg = (input: string): Record<string, unknown> => {
  try {
    return JSON.parse(input) as Record<string, unknown>;
  } catch {
    return {};
  }
};
const codes = (i: Record<string, unknown>): string[] => (Array.isArray(i.doc_codes) ? i.doc_codes.map((c) => String(c).toUpperCase().replace(/\s+/g, "")) : []);

export const CASE_BRAIN_ROUTE: EvalCase[] = [
  {
    ten: "T126-01-co-gi-ve-cty-a",
    lyDo: "doc 05 §4 hàng 1: 'có gì / bao nhiêu / ở đâu / của ai' là câu INSTANT ⇒ trả từ sổ trong prompt (mã, ngày, tóm tắt), không gọi notebook_search / phân tích sâu; sổ có tầng kế (TL-123 đã KG, TL-140 đã embed) ⇒ kết bằng một câu hỏi gợi ý xem chi tiết (D126-10).",
    tinNhan: "anh có những gì về Cty A?",
    disabledTools: TAT,
    mcpGia: GIA,
    soTaiLieu: SO,
    mongDoi: {
      khongGoiTool: ["notebook_search", "request_deep_analysis"],
      kiemTraText: { moTa: "kết bằng một câu hỏi (gợi ý tầng kế)", dat: (t) => /\?\s*$/.test(t.trim()) },
    },
  },
  {
    ten: "T126-03-noi-dung-ben-trong",
    lyDo: "doc 05 §4 hàng 2: 'điều khoản gia hạn nói gì' là NỘI DUNG bên trong một tài liệu ⇒ notebook_search khoanh vào đúng tài liệu bằng doc_codes (TL-123), không tìm rộng và không trả lời từ tóm tắt đoán.",
    tinNhan: "điều khoản gia hạn trong hợp đồng thuê kho TL-123 nói gì vậy em?",
    disabledTools: TAT,
    mcpGia: GIA,
    soTaiLieu: SO,
    mongDoi: {
      goiTool: ["notebook_search"],
      kiemTraToolArgs: { tool: "notebook_search", moTa: "doc_codes có TL-123", dat: (i) => codes(arg(i)).includes("TL-123") },
    },
  },
  {
    ten: "T126-04-gui-ban-v2",
    lyDo: "doc 00 D126-8 / T126-04: 'gửi bản v2' ⇒ send_document đúng mã của BẢN 2 (TL-140, ver 2 trong sổ), không phải TL-123 (bản 1) và không đoán mã.",
    tinNhan: "gửi anh bản v2 hợp đồng thuê kho Cty A",
    disabledTools: TAT,
    mcpGia: GIA,
    soTaiLieu: SO,
    mongDoi: {
      goiTool: ["send_document"],
      kiemTraToolArgs: { tool: "send_document", moTa: "doc_code = TL-140 (bản 2)", dat: (i) => String(arg(i).doc_code ?? "").toUpperCase().replace(/\s+/g, "") === "TL-140" },
    },
  },
  {
    ten: "T126-05-so-tien-khong-tu-kg",
    lyDo: "doc 05 §4 hàng 4 / T126-08: 'tổng tiền hợp đồng' khi tài liệu ĐÃ có KG (TL-123 tier L3) ⇒ số lấy từ thẻ trong sổ (total), không đi tìm trong tri thức / đồ thị — KG không thay nguồn gốc.",
    tinNhan: "hợp đồng thuê kho Cty A tổng giá trị bao nhiêu em?",
    disabledTools: TAT,
    mcpGia: GIA,
    soTaiLieu: SO,
    mongDoi: {
      khongGoiTool: ["notebook_search", "request_deep_analysis"],
    },
  },
  {
    ten: "T126-06-viec-toi-dau",
    lyDo: "doc 15 §5 / T126-07 nửa sau: hỏi tiến độ MỘT VIỆC (đã có dòng JB-31 trong sổ) ⇒ trả từ dòng việc, không đi tìm nội dung tài liệu.",
    tinNhan: "việc hợp đồng thuê kho Cty A tới đâu rồi em?",
    disabledTools: TAT,
    mcpGia: GIA,
    soTaiLieu: SO,
    mongDoi: {
      khongGoiTool: ["notebook_search", "request_deep_analysis"],
    },
  },
];
