// @axis twin-agent-axis@1 mode vertical
import type { TurnRole } from "../turn-role.js";
import { GENERATED_ALLOWLISTS } from "./allowlists.generated.js";

/**
 * PHASE-0.89 S89-B1 (brain-vertical@1, doc 41 §1-§2, R-BIZ-CENTRAL-BRAIN) - a "vertical brain mode" is a STATIC RECIPE owned by
 * the cell, not a pipeline: extra instruction + the tools it may use + (for search verticals) the domains and freshness of
 * `web_search` + who may use it + a fixed disclaimer. The same `runAgentTurn` answers; nothing here calls a model or rebuilds MPR
 * (R-TAA-7). The site only names the vertical (`vertical` in the envelope); the recipe - never the site or the model - decides
 * tools, domains and disclaimer. An unknown id is refused, not guessed.
 */
export type VerticalSearch = {
  /** registrable domains `web_search` is limited to (omitted = open web) */
  domains?: readonly string[];
  /** freshness window passed to the provider */
  time?: "day" | "week" | "month" | "year";
  /** research depth (`sau`) forced on for this vertical */
  deep?: boolean;
};

export type BrainVertical = {
  id: string;
  label: string;
  /** appended to the system prompt of the turn (a recipe never replaces the Guru persona) */
  instruction: string;
  /** native cell tool keys the turn may use; every other tool (and site MCP tool) is absent from the schema */
  allow: readonly string[];
  search?: VerticalSearch;
  /** roles that may use it; a customer asking for an owner vertical gets `vertical_forbidden` */
  roles: readonly TurnRole[];
  /** fixed closing line, appended by the cell when the answer does not already carry its marker */
  disclaimer?: { marker: string; text: string };
};

/** What a turn carries once its recipe is resolved (TurnAxis.vertical) - plain data, safe to log */
export type ActiveVertical = Pick<BrainVertical, "id" | "instruction" | "allow" | "search" | "disclaimer">;

const ALL: readonly TurnRole[] = ["owner", "staff", "customer"];
const INTERNAL: readonly TurnRole[] = ["owner", "staff"];
const READ_WEB = ["web_search", "web_fetch", "get_datetime"] as const;

const sources = "Chỉ kết luận từ nguồn đã tìm được, trích dẫn nguồn (tên + đường dẫn) cho từng ý quan trọng; nếu không đủ nguồn thì nói rõ là chưa đủ căn cứ.";

const searchSeed = (id: keyof typeof GENERATED_ALLOWLISTS): VerticalSearch => ({
  domains: GENERATED_ALLOWLISTS[id]!.domains,
  time: GENERATED_ALLOWLISTS[id]!.time,
  deep: true,
});

export const VERTICALS: readonly BrainVertical[] = [
  {
    id: "quick",
    label: "Tra nhanh",
    instruction: `Chế độ TRA NHANH: trả lời ngắn gọn (tối đa vài ý), ưu tiên một lần tìm web. ${sources}`,
    allow: READ_WEB,
    roles: ALL,
  },
  {
    id: "deep",
    label: "Nghiên cứu sâu",
    // [2026-10-22 09:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 Q126-19 (owner: "để qua cell hết") — the cell does the deep work itself: the person's notebooks + documents
    // + web in this turn. request_deep_analysis (site MPR) stays in the list only for the way back (tuning DEEP_ANALYSIS_MPR; hidden otherwise, so the model never sees it).
    instruction: `Chế độ NGHIÊN CỨU SÂU: tìm nhiều nguồn (sổ ghi chú, tài liệu đã lưu của chủ và web), đối chiếu, nêu điểm còn tranh cãi; tự viết bản phân tích đầy đủ trong lượt này, chia mục rõ ràng. ${sources}`,
    allow: [...READ_WEB, "notebook_search", "read_document", "journal_find", "journal_get", "request_deep_analysis"],
    search: { deep: true },
    roles: INTERNAL,
  },
  {
    id: "social",
    label: "Mạng xã hội",
    instruction: `Chế độ MẠNG XÃ HỘI: tổng hợp dư luận và xu hướng từ bài đăng/bình luận công khai; phân biệt ý kiến cá nhân với thông tin kiểm chứng được. ${sources}`,
    allow: ["scrape_social_data", ...READ_WEB],
    roles: INTERNAL,
  },
  {
    id: "products",
    label: "Sản phẩm",
    instruction: "Chế độ TƯ VẤN SẢN PHẨM: ưu tiên tra danh mục sản phẩm của cửa hàng; chỉ nói giá/tồn kho khi công cụ trả về, không đoán. Có thể đối chiếu thêm trên web khi khách hỏi so sánh.",
    allow: ["product_lookup", ...READ_WEB],
    roles: ALL,
  },
  {
    id: "woo_bizops",
    label: "Số liệu kinh doanh",
    instruction: "Chế độ SỐ LIỆU KINH DOANH: chỉ trả lời bằng số liệu từ công cụ doanh số/đơn hàng/khách/tồn kho; ghi rõ khoảng thời gian và thời điểm cập nhật. Không có số liệu thì nói không có, không ước lượng.",
    allow: ["biz_sales", "biz_orders", "biz_customer_find", "biz_stock", "biz_query", "get_datetime"], // [2026-11-13 08:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 7 — + biz_query (CORE_TOOLSET=on)
    roles: INTERNAL,
  },
  {
    id: "astro",
    label: "Chiêm tinh",
    instruction: "Chế độ CHIÊM TINH CÁ NHÂN: dùng lá số của chính người hỏi qua công cụ; không bịa vị trí sao. Nhắc đây là tham khảo.",
    allow: ["astro_self", "get_datetime"],
    roles: ["owner"],
  },
  {
    id: "company",
    label: "Tra cứu doanh nghiệp",
    instruction: `Chế độ TRA CỨU DOANH NGHIỆP: tìm thông tin đăng ký, người đại diện, ngành nghề, tin liên quan; ưu tiên cổng đăng ký doanh nghiệp. ${sources}`,
    allow: READ_WEB,
    roles: ALL,
  },
  {
    id: "law",
    label: "Pháp luật",
    instruction: `Chế độ PHÁP LUẬT VIỆT NAM: trích "loại văn bản + số hiệu + ngày + cơ quan ban hành", phân biệt thứ bậc Luật/Nghị định/Thông tư, cảnh báo văn bản hết hiệu lực; KHÔNG đưa kết luận pháp lý cho trường hợp cá nhân. ${sources}`,
    allow: READ_WEB,
    search: searchSeed("law"),
    roles: ALL,
    disclaimer: { marker: "📜", text: "📜 *Thông tin tham khảo — cần luật sư/chuyên gia pháp lý tư vấn cho trường hợp cụ thể.*" },
  },
  {
    id: "tax",
    label: "Thuế",
    instruction: `Chế độ THUẾ VIỆT NAM: nêu căn cứ văn bản và năm áp dụng (chính sách thuế đổi theo năm). ${sources}`,
    allow: READ_WEB,
    search: searchSeed("tax"),
    roles: ALL,
    disclaimer: { marker: "💰", text: "💰 *Thông tin tham khảo — chính sách thuế thay đổi theo năm. Cần đại lý thuế / kế toán tư vấn cho trường hợp cụ thể.*" },
  },
  {
    id: "gov",
    label: "Thủ tục hành chính",
    instruction: `Chế độ THỦ TỤC HÀNH CHÍNH: nêu hồ sơ, nơi nộp, thời hạn, lệ phí theo nguồn chính thống và tin chính sách mới. ${sources}`,
    allow: READ_WEB,
    search: searchSeed("gov"),
    roles: ALL,
  },
  {
    id: "med",
    label: "Y tế",
    instruction: `Chế độ Y TẾ: dựa trên nguồn y khoa uy tín, ưu tiên tổng quan/hướng dẫn lâm sàng; KHÔNG chẩn đoán hay kê đơn; dấu hiệu nguy hiểm thì khuyên đi khám ngay. ${sources}`,
    allow: READ_WEB,
    search: searchSeed("med"),
    roles: ALL,
    disclaimer: { marker: "⚕️", text: "⚕️ *Thông tin tham khảo — không thay thế tư vấn y tế chuyên môn. Hãy gặp bác sĩ cho trường hợp cụ thể.*" },
  },
  {
    id: "scholar",
    label: "Học thuật",
    instruction: `Chế độ HỌC THUẬT: ưu tiên bài báo có bình duyệt và bản tiền ấn phẩm; nêu tác giả, năm, tạp chí; phân biệt kết quả đã kiểm chứng với giả thuyết. ${sources}`,
    allow: ["search_scholar", "search_arxiv", ...READ_WEB],
    search: searchSeed("scholar"),
    roles: ALL,
  },
  {
    id: "nutri",
    label: "Dinh dưỡng",
    instruction: `Chế độ DINH DƯỠNG: dựa trên nguồn dinh dưỡng uy tín; không đưa thực đơn điều trị bệnh. ${sources}`,
    allow: READ_WEB,
    search: searchSeed("nutri"),
    roles: ALL,
    disclaimer: { marker: "🥗", text: "🥗 *Thông tin tham khảo — tham vấn chuyên gia dinh dưỡng cho chế độ cá nhân hoá.*" },
  },
];

const BY_ID: ReadonlyMap<string, BrainVertical> = new Map(VERTICALS.map((v) => [v.id, v]));

export type VerticalResolution =
  | { ok: true; vertical: ActiveVertical }
  | { ok: false; code: "vertical_unknown" | "vertical_forbidden" };

/** Recipe for a turn: unknown id ⇒ refused; role not in the recipe ⇒ refused (a customer never gets an owner vertical) */
export function resolveVertical(id: string, role: TurnRole): VerticalResolution {
  const v = BY_ID.get(id);
  if (!v) return { ok: false, code: "vertical_unknown" };
  if (!v.roles.includes(role)) return { ok: false, code: "vertical_forbidden" };
  return { ok: true, vertical: { id: v.id, instruction: v.instruction, allow: v.allow, search: v.search, disclaimer: v.disclaimer } };
}

/** `answer` with the recipe's disclaimer appended when its marker is absent (cell-side, not left to the model) */
export function withDisclaimer(answer: string, v: Pick<ActiveVertical, "disclaimer"> | undefined): string {
  const d = v?.disclaimer;
  if (!d || answer.trim() === "" || answer.includes(d.marker)) return answer;
  return `${answer.trimEnd()}\n\n${d.text}`;
}
