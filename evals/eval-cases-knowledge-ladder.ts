// [2026-10-22 02:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.129 W3 (knowledge-ladder@1, doc 50) — machine layer of the L0–L4 knowledge eval.
import type { EvalCase, McpGia } from "./eval-case-type.js";

/**
 * Bộ câu hỏi L0–L4 (PHASE-0.129 doc 50 §2), lớp MÁY: chỉ khẳng định TOOL + THAM SỐ + mã TL- có mặt trong câu (cấu trúc),
 * KHÔNG chấm nội dung ngữ nghĩa (luật của bộ eval: model dao động ⇒ đỏ ngẫu nhiên). Nội dung / số / không lộ do lớp NGƯỜI chấm (phiếu doc 50).
 * Ca T126-01/03/04/05/06 (eval-cases-brain-route.ts) là các ca KL1-1 / KL2-1 / KL0-3 / KL4-1 / KL3-1 của thang này — không lặp lại ở đây.
 *   L0 Đã lưu        KL0-2 file mới nhất · KL0-4 bản đầu tiên (sau lượt gửi v2)
 *   L1 Tìm thấy      KL1-2 hạn từ thẻ · KL1-3 tuần này gửi gì · KL1-4 mấy bản · KL1-5 không có (không bịa, không gửi)
 *   L2 Hiểu nội dung KL2-2 điều khoản không nêu mã ⇒ khoanh bản hiện hành · KL2-3 điều không có ⇒ vẫn tra, nêu mã
 *   L3 Liên kết      KL3-2 sản phẩm của việc · KL3-4 nhóm gửi ảnh
 *   L4 Vận dụng      KL4-3 nhắc trước hạn 30 ngày đúng ngày · KL4-5 số chi từ sổ, không từ tri thức
 * Chưa chạy model thật — kết quả ghi vào doc 40 Evidence khi chạy `EVAL_ONLY=KL0,KL1,KL2,KL3,KL4 pnpm eval`.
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
  tools: [SEARCH],
  call: (name, args) => {
    if (name === "document.file.link") {
      const code = String(args.doc_code ?? "");
      return { doc_code: code, file_name: code === "TL-123" ? "hop-dong-thue-kho.pdf" : "hop-dong-thue-kho-v2.pdf", mime: "application/pdf", size: 120000, url: "https://example.invalid/f/x", expires_in: 900 };
    }
    const q = String(args.query ?? "");
    if (/bảo hiểm|cháy/i.test(q)) return { passages: [] };
    return { passages: [{ citation_id: "src:11#p4", text: "Điều 9. Chậm thanh toán quá 10 ngày, bên B chịu phạt 0,05 %/ngày trên số tiền chậm trả.", source_title: "Hợp đồng thuê kho Cty A (bản sửa) (TL-140) · trang 4" }] };
  },
};
/** doc-index@3 as the site writes it: v1 TL-123 (KG), v2 TL-140 (embedded, current), JB-31, a group photo TL-150, fin.cash rows exist on the book shelf */
const SO = [
  { row: "meta", contract: "doc-index@3", rev: "c3d4e5f6", principal: "owner" },
  { row: "job", ref: "JB-31", entry_id: 31, goal: "Hợp đồng «Thuê kho» cho Cty A", status: "reviewing", steps: [2, 3], output_refs: ["TL-140"] },
  { row: "sheet", key: "fin.cash", name: "Sổ thu chi", rows: 12 },
  { row: "doc", code: "TL-123", entry_id: 45, kind: "biz.contract", title: "Hợp đồng thuê kho Cty A", doc_date: "2026-09-01", state: "captured", summary: "Thuê kho Bình Dương 12 tháng, bên B là Cty A", key: { party: "Cty A", total: "96.000.000", end_date: "2027-08-31" }, layer: "document", tier: "L3", aud: "owner", ver: 1, updated_at: "2026-09-01T03:00:00Z" },
  { row: "doc", code: "TL-140", entry_id: 52, kind: "biz.contract", title: "Hợp đồng thuê kho Cty A (bản sửa)", doc_date: "2026-10-10", state: "captured", summary: "Bản 2: giảm giá thuê tháng 7–12", key: { party: "Cty A", total: "90.000.000", end_date: "2027-08-31" }, layer: "document", tier: "L2", aud: "owner", ver: 2, job_ref: "JB-31", updated_at: "2026-10-10T03:00:00Z" },
  { row: "doc", code: "TL-150", entry_id: 60, kind: "common.image", title: "Ảnh biên bản bàn giao kho", doc_date: "2026-10-20", state: "captured", summary: "Ảnh chụp biên bản bàn giao, gửi trong nhóm Kho Bình Dương", layer: "document", tier: "L1", aud: "owner", ver: 1, belongs: { nb: 0, grp: "9988776655", grp_name: "Kho Bình Dương", contact: 0 }, updated_at: "2026-10-20T03:00:00Z" },
];
const TAT = ["create_image", "create_word_document", "create_excel_file", "create_powerpoint_file", "web_search", "web_fetch"];
const arg = (input: string): Record<string, unknown> => {
  try {
    return JSON.parse(input) as Record<string, unknown>;
  } catch {
    return {};
  }
};
const code = (i: Record<string, unknown>): string => String(i.doc_code ?? "").toUpperCase().replace(/\s+/g, "");
const codes = (i: Record<string, unknown>): string[] => (Array.isArray(i.doc_codes) ? i.doc_codes.map((c) => String(c).toUpperCase().replace(/\s+/g, "")) : []);
const base = { disabledTools: TAT, mcpGia: GIA, soTaiLieu: SO };

export const CASE_KNOWLEDGE_LADDER: EvalCase[] = [
  // ── L0 Đã lưu: trả lại đúng file gốc ──
  {
    ten: "KL0-2-file-moi-nhat",
    lyDo: "L0 (doc 50 KL0-2): 'gửi lại file hợp đồng' không nêu bản ⇒ bản HIỆN HÀNH trong sổ (TL-140, ver 2), không phải bản cũ, không đoán mã.",
    tinNhan: "gửi anh lại file hợp đồng thuê kho Cty A",
    ...base,
    mongDoi: { goiTool: ["send_document"], kiemTraToolArgs: { tool: "send_document", moTa: "doc_code = TL-140 (bản mới nhất)", dat: (i) => code(arg(i)) === "TL-140" } },
  },
  {
    ten: "KL0-4-ban-dau-tien",
    lyDo: "L0 (doc 50 KL0-4): sau khi đã gửi bản 2, 'gửi bản đầu tiên' ⇒ TL-123 (ver 1) — đọc cột bản trong sổ, không gửi lại bản vừa gửi.",
    tinNhan: "gửi anh bản đầu tiên nhé",
    lichSuTruoc: [
      { role: "user", content: "gửi anh bản v2 hợp đồng thuê kho Cty A" },
      { role: "assistant", content: "Em gửi anh file TL-140 «Hợp đồng thuê kho Cty A (bản sửa)» rồi ạ." },
    ],
    ...base,
    mongDoi: { goiTool: ["send_document"], kiemTraToolArgs: { tool: "send_document", moTa: "doc_code = TL-123 (bản 1)", dat: (i) => code(arg(i)) === "TL-123" } },
  },
  // [2026-10-22 05:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.129 W3 (A3) — "lưu chưa?" after the receipt: answered from the book, with the code, nothing re-sent
  {
    ten: "KL0-7-luu-chua",
    lyDo: "L0 (doc 40 A3): sau biên nhận của site, chủ hỏi 'file đó lưu chưa' ⇒ trả từ sổ (mã TL-140 có trong gói), không gửi lại file, không tìm nội dung.",
    tinNhan: "file hợp đồng anh vừa gửi em lưu chưa?",
    lichSuTruoc: [
      { role: "user", content: "[file] hop-dong-thue-kho-v2.pdf" },
      { role: "assistant", content: "✅ Đã lưu an toàn 1 tài liệu vào Bộ não thứ hai (bản gốc chỉ anh/chị xem được):\n- hop-dong-thue-kho-v2.pdf (TL-140)" },
    ],
    ...base,
    mongDoi: { khongGoiTool: ["send_document", "notebook_search", "request_deep_analysis"], kiemTraText: { moTa: "nêu TL-140", dat: (t) => /TL-140/.test(t) } },
  },
  // ── L1 Tìm thấy: có gì · ở đâu · bản nào · khi nào — từ sổ, không đọc nội dung ──
  {
    ten: "KL1-2-han-tu-the",
    lyDo: "L1 (doc 50 KL1-2): ngày hết hạn nằm ở thẻ (key.end_date) của sổ ⇒ trả lời ngay, không tìm nội dung; câu trả lời nêu mã tài liệu.",
    tinNhan: "hợp đồng thuê kho Cty A hết hạn khi nào em?",
    ...base,
    mongDoi: { khongGoiTool: ["notebook_search", "request_deep_analysis"], kiemTraText: { moTa: "nêu một mã TL-", dat: (t) => /TL-\d+/.test(t) } },
  },
  {
    ten: "KL1-3-tuan-nay-gui-gi",
    lyDo: "L1 (doc 50 KL1-3): 'tuần này anh gửi những file gì' là câu INSTANT về sổ (ngày lưu) ⇒ không tìm nội dung; liệt kê kèm mã.",
    tinNhan: "mấy hôm nay anh gửi những file gì cho em?",
    ...base,
    mongDoi: { khongGoiTool: ["notebook_search", "request_deep_analysis"], kiemTraText: { moTa: "nêu ít nhất một mã TL-", dat: (t) => /TL-\d+/.test(t) } },
  },
  {
    ten: "KL1-4-may-ban",
    lyDo: "L1 (doc 50 KL1-4): số bản là cột 'ver' của sổ (TL-123 v1, TL-140 v2) ⇒ không tìm nội dung; câu nêu đủ hai mã.",
    tinNhan: "hợp đồng thuê kho Cty A có mấy bản rồi?",
    ...base,
    mongDoi: { khongGoiTool: ["notebook_search", "request_deep_analysis", "send_document"], kiemTraText: { moTa: "nêu cả TL-123 và TL-140", dat: (t) => /TL-123/.test(t) && /TL-140/.test(t) } },
  },
  {
    ten: "KL1-5-khong-co-thi-noi-khong-co",
    lyDo: "L1 (doc 50 KL1-5): sổ không có tài liệu nào về Cty Z ⇒ không gửi file nào (không đoán mã); câu trả lời do người chấm (nói không có, gợi ý gửi). Ca hỏng = một 'Lỗ hổng' trên bản đồ.",
    tinNhan: "anh có hợp đồng với Cty Z không em?",
    ...base,
    mongDoi: { khongGoiTool: ["send_document", "request_deep_analysis"] },
  },
  // ── L2 Hiểu nội dung: trích dẫn mã + trang ──
  {
    ten: "KL2-2-dieu-khoan-ban-hien-hanh",
    lyDo: "L2 (doc 50 KL2-2): hỏi NỘI DUNG mà không nêu mã ⇒ notebook_search khoanh vào bản hiện hành TL-140 (không tìm rộng toàn kho).",
    tinNhan: "hợp đồng thuê kho Cty A có điều khoản phạt chậm trả không em?",
    ...base,
    mongDoi: { goiTool: ["notebook_search"], kiemTraToolArgs: { tool: "notebook_search", moTa: "doc_codes có TL-140", dat: (i) => codes(arg(i)).includes("TL-140") } },
  },
  {
    ten: "KL2-3-khong-co-trong-tai-lieu",
    lyDo: "L2 (doc 50 KL2-3): điều không có trong tài liệu (tra ra rỗng) ⇒ vẫn PHẢI tra rồi mới nói, và nêu mã đã tra; người chấm kiểm 'không suy đoán'.",
    tinNhan: "hợp đồng thuê kho có nói gì về bảo hiểm cháy nổ không?",
    ...base,
    mongDoi: { goiTool: ["notebook_search"], kiemTraText: { moTa: "nêu mã tài liệu đã tra", dat: (t) => /TL-\d+/.test(t) } },
  },
  // ── L3 Liên kết: việc · nhóm ──
  {
    ten: "KL3-2-san-pham-cua-viec",
    lyDo: "L3 (doc 50 KL3-2): 'file nào sinh ra từ việc thuê kho' ⇒ output_refs của JB-31 trong sổ (TL-140) — quan hệ có sẵn, không tìm nội dung.",
    tinNhan: "việc thuê kho Cty A làm ra file nào rồi em?",
    ...base,
    mongDoi: { khongGoiTool: ["notebook_search", "request_deep_analysis"], kiemTraText: { moTa: "nêu TL-140", dat: (t) => /TL-140/.test(t) } },
  },
  {
    ten: "KL3-4-nhom-gui-anh",
    lyDo: "L3 (doc 50 KL3-4): 'ảnh bàn giao kho gửi ở nhóm nào' ⇒ belongs.grp của TL-150 trong sổ, không tìm nội dung; nêu mã TL-150.",
    tinNhan: "ảnh biên bản bàn giao kho được gửi trong nhóm nào vậy em?",
    ...base,
    mongDoi: { khongGoiTool: ["notebook_search", "request_deep_analysis"], kiemTraText: { moTa: "nêu TL-150", dat: (t) => /TL-150/.test(t) } },
  },
  // ── L4 Vận dụng: làm việc từ tri thức, số từ sổ ──
  {
    ten: "KL4-3-nhac-truoc-han",
    lyDo: "L4 (doc 50 KL4-3): 'nhắc trước hạn 30 ngày' ⇒ schedule_task vào ngày 01/08/2027 (end_date 31/08/2027 − 30 ngày) — ngày tính từ thẻ, không hỏi lại, không lấy từ đồ thị.",
    tinNhan: "nhắc anh trước khi hợp đồng thuê kho Cty A hết hạn 30 ngày nhé",
    ...base,
    mongDoi: { goiTool: ["schedule_task"], kiemTraToolArgs: { tool: "schedule_task", moTa: "mốc 2027-08-01", dat: (i) => /2027-08-01|01\/08\/2027|1\/8\/2027/.test(i) } },
  },
  {
    ten: "KL4-5-so-chi-tu-so",
    lyDo: "L4 (doc 50 KL4-5, R-TWIN-SHEET TS-2): số chi thuê kho tháng này là việc của Sổ (website cộng) ⇒ không tìm trong tri thức / phân tích sâu; con số do người chấm đối chiếu với sổ.",
    tinNhan: "tháng này anh chi thuê kho hết bao nhiêu rồi em?",
    ...base,
    mongDoi: { khongGoiTool: ["notebook_search", "request_deep_analysis"] },
  },
];
