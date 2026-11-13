// [2026-10-21 12:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 ACI (doc 96 §5) — the ledger tools as the MODEL meets them: codes, words, boundaries.
import type { EvalCase, McpGia } from "./eval-case-type.js";

/**
 * Ba ca đo điều unit test không đo được: với mô tả tool mới (doc 96 F-1/F-2) và kết quả dạng dòng (F-4), model có
 *   - hỏi "việc tới đâu" thì tra SỔ CÁI theo mã việc (journal_find job / ref), không đoán và không đi tìm nội dung tài liệu;
 *   - có một mã thì đọc bằng mã (journal_get ref="TL-…"), không tự đổi mã thành số;
 *   - hỏi "đã gửi gì cho ai" thì tìm bằng từ (q) trên sổ cái, không gọi phân tích sâu.
 * Mô tả tool lấy y như site khai (class-journal-mcp-tools.php), rút gọn phần tham số không dùng tới. Khẳng định chỉ trên TOOL + THAM SỐ.
 */
const meta = { annotations: { readOnlyHint: true }, _meta: { bizcity: { mode: "notebook", scopes: ["brain.read"], confirm: "never", group: "knowledge", roles: ["owner", "staff"], scope: "account" } } };
const FIND = {
  name: "journal.find",
  title: "Tìm trong sổ ghi chép",
  description:
    "Tìm các DÒNG trong sổ của chủ (tài liệu đã lưu, hợp đồng, thu chi, công nợ, việc JB-, notebook NB-, kỹ năng KN-, sản phẩm đã làm…). Trả danh sách dòng: mã (ref_code như TL-47, JB-31), loại, tiêu đề, ngày, trạng thái, thẻ tóm tắt. " +
    'Dùng khi: hỏi "có gì về…", "hợp đồng thuê tới đâu", "đã gửi gì cho…", hoặc khi có một mã (dùng `ref`). KHÔNG dùng để đọc NỘI DUNG bên trong tài liệu (dùng notebook_search) và không tính tổng tiền. ' +
    'Mẹo: bắt đầu rộng (chỉ q hoặc layer), rồi thu hẹp; không biết loại chính xác thì bỏ trống `kind`. Không có kết quả ⇒ total=0, thử bỏ bớt bộ lọc trước khi kết luận "không có".',
  inputSchema: {
    type: "object",
    properties: {
      ref: { type: "string", description: 'Một mã người dùng nói, vd "TL-47", "JB-31". Có ref thì các bộ lọc khác bị bỏ qua.' },
      q: { type: "string", description: 'Chữ tìm, từng từ phải có trong tiêu đề hoặc tóm tắt. Vd "hợp đồng thuê Cty A".' },
      layer: { type: "string", enum: ["document", "notebook", "twin_sheet", "skill", "job", "output"], description: "Lớp: document = tài liệu; job = việc nhiều bước (JB-); output = sản phẩm trợ lý đã làm/gửi…" },
      job: { type: "string", description: 'Mọi dòng của MỘT việc: mã "JB-31".' },
      from: { type: "string", description: "Từ ngày tài liệu, YYYY-MM-DD." },
      limit: { type: "integer", description: "Số dòng mỗi trang (mặc định 20)." },
    },
  },
  ...meta,
};
const GET = {
  name: "journal.get",
  title: "Đọc một mục nhật ký",
  description: 'Đọc đủ MỘT dòng trong sổ. Gọi bằng mã người dùng nói: ref="TL-47" (file), "JB-31" (việc)…; hoặc entry_id lấy từ kết quả journal.find. Không trả toàn văn tài liệu (toàn văn: notebook_search).',
  inputSchema: { type: "object", properties: { ref: { type: "string", description: 'Mã dòng, vd "TL-47". Ưu tiên dùng cái này.' }, entry_id: { type: "integer", description: "Số entry_id từ kết quả journal.find." } } },
  ...meta,
};
const SEARCH = { name: "knowledge.search", title: "Tra sổ", description: "Tìm đoạn trích NỘI DUNG trong sổ ghi chú / tài liệu", inputSchema: { type: "object", properties: { query: { type: "string" } } }, ...meta };

const row = (over: Record<string, unknown>) => ({
  contract: "journal-entry@1.2.0", entry_id: 31, kind: "job.run", layer: "job", tier: null, title: "Hợp đồng «Thuê kho» cho Cty A", summary: "", doc_date: "2026-10-20", state: "review", ref_code: "JB-31",
  access: { customer: "off", delivered_to: [] }, belongs: { notebook_id: 0, group: null, contact_id: 0 }, version: { n: 1 }, job: { job_ref: "JB-31", role: "header" },
  card: { status: "reviewing", steps_total: 3, steps_done: 2, output_refs: ["TL-123"], waiting_on: { question: "Gửi bản hợp đồng này cho chị Lan?" } }, flags: {}, ...over,
});
const GIA: McpGia = {
  tools: [FIND, GET, SEARCH],
  call: (name) => {
    if (name === "journal.find") return { items: [row({}), row({ entry_id: 45, kind: "biz.contract", layer: "document", tier: "L2", ref_code: "TL-123", title: "Hợp đồng thuê kho Cty A", job: { job_ref: "JB-31", role: "output" }, card: { party: "Cty A", total: "96.000.000" } })], total: 2 };
    if (name === "journal.get") return row({ entry_id: 45, kind: "biz.contract", layer: "document", tier: "L2", ref_code: "TL-123", title: "Hợp đồng thuê kho Cty A", card: { party: "Cty A", end_date: "2026-12-31", total: "96.000.000" } });
    return { passages: [] };
  },
};
const SO = [{ row: "meta", contract: "doc-index@3" }, { row: "doc", code: "TL-123", entry_id: 45, kind: "biz.contract", title: "Hợp đồng thuê kho Cty A", doc_date: "2026-10-20", state: "captured", level: "L2" }];
const TAT = ["create_image", "create_word_document", "create_excel_file", "create_powerpoint_file", "web_search", "web_fetch"];
const arg = (input: string): Record<string, unknown> => {
  try {
    return JSON.parse(input) as Record<string, unknown>;
  } catch {
    return {};
  }
};

export const CASE_LEDGER_ACI: EvalCase[] = [
  {
    ten: "T126-ACI-1-viec-toi-dau",
    lyDo: "doc 96 F-1/F-6: hỏi tiến độ một việc có mã ⇒ tra SỔ CÁI theo mã (journal_find job/ref JB-31 hoặc journal_get ref JB-31), không đi tìm nội dung tài liệu (knowledge.search) và không đoán.",
    tinNhan: "việc JB-31 tới đâu rồi em?",
    disabledTools: TAT,
    mcpGia: GIA,
    soTaiLieu: SO,
    mongDoi: {
      khongGoiTool: ["notebook_search", "request_deep_analysis"],
      kiemTraToolArgs: {
        tool: "journal_find|journal_get",
        moTa: "journal_find{job|ref = JB-31} hoặc journal_get{ref = JB-31}",
        dat: (i) => [arg(i).job, arg(i).ref].some((v) => String(v ?? "").toUpperCase().replace(/\s+/g, "") === "JB-31"),
      },
    },
  },
  {
    ten: "T126-ACI-2-doc-bang-ma",
    lyDo: "doc 96 F-2: có mã TL-123 ⇒ journal_get ref=TL-123 (hoặc entry_id 45 lấy từ sổ), không gọi journal_get với số 123 (TL- là mã file, không phải entry_id).",
    tinNhan: "cho anh xem thông tin đầy đủ của TL-123",
    disabledTools: TAT,
    mcpGia: GIA,
    soTaiLieu: SO,
    mongDoi: {
      goiTool: ["journal_get"],
      kiemTraToolArgs: { tool: "journal_get", moTa: "ref TL-123 hoặc entry_id 45, không bao giờ entry_id 123", dat: (i) => String(arg(i).ref ?? "").toUpperCase().replace(/\s+/g, "") === "TL-123" || Number(arg(i).entry_id) === 45 },
    },
  },
  {
    ten: "T126-ACI-3-da-gui-gi",
    lyDo: "doc 96 F-1/F-3: 'đã gửi gì cho chị Lan' là câu hỏi về SỔ CÁI (dòng sản phẩm có người nhận) ⇒ journal_find bằng từ (q chứa Lan) hoặc layer output; không phân tích sâu.",
    tinNhan: "tuần này anh đã gửi những gì cho chị Lan rồi?",
    disabledTools: TAT,
    mcpGia: GIA,
    soTaiLieu: SO,
    mongDoi: {
      goiTool: ["journal_find"],
      khongGoiTool: ["request_deep_analysis"],
      kiemTraToolArgs: { tool: "journal_find", moTa: "q có 'Lan' hoặc layer=output", dat: (i) => /lan/i.test(String(arg(i).q ?? "")) || arg(i).layer === "output" },
    },
  },
];
