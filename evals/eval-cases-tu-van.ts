/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G10/C8 — eval tư vấn kiểu bác sĩ E1…E10 (doc 70 §4.5) + 2 ca nhãn (S95-C8), client MCP giả trả fixture consult/*
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bizcityConsultScore, type BizCityScoreInput } from "../src/agent/consult/consult-score.js";
import type { EvalCase, McpGia } from "./eval-case-type.js";

/**
 * Chạy bằng `corepack pnpm eval` (model THẬT) và CHỈ khi có tenant thử: `EVAL_TENANT_ID=<key>` (số được nối Hub, model mặc
 * định của tenant). Không có ⇒ run-eval bỏ qua nhóm này và nói rõ. Lượt chạy như CHỦ của số (owner agent bật, mode stock +
 * automation) để site tool qua MCP; mọi `tools/list` / `tools/call` đi vào client giả dưới đây (không một byte nào tới site):
 *   - `commerce.search_products` trả `consult-result@1` dựng từ fixture `consult/consult.product.json` (+ điểm tính bằng bản TS
 *     của công thức D95-16 trên fixture `search.score.json` cho ca cần điểm khác);
 *   - `automation.list_scenarios` trả hai kịch bản đăng (web_post, fb_post) cho E9.
 * Khẳng định trên HÀNH VI (gọi tool nào, tham số) + tính chất cấu trúc (một dấu hỏi, có/không chuỗi bị cấm) - không trên câu chữ.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const consultDir = path.resolve(here, "../contracts/fixtures/consult");
const read = <T>(f: string): T => JSON.parse(fs.readFileSync(path.join(consultDir, f), "utf8")) as T;
const PRODUCT = read<{ example: Record<string, unknown> }>("consult.product.json").example;
const SCORE = read<{ cases: { name: string; input: BizCityScoreInput }[] }>("search.score.json").cases;

type Item = Record<string, unknown>;
const BASE_ITEMS = PRODUCT.items as Item[];
const meta = (mode: string, readOnly: boolean, over: Record<string, unknown> = {}) => ({
  annotations: { readOnlyHint: readOnly },
  _meta: { bizcity: { mode, scopes: [], confirm: readOnly ? "never" : "always", group: readOnly ? "knowledge" : "action", roles: ["owner", "staff", "customer"], scope: "thread", ...over } },
});
const SEARCH_TOOL = { name: "commerce.search_products", title: "Tìm sản phẩm theo nhu cầu", description: "Tìm sản phẩm của shop theo nhu cầu khách (need: for_whom, age, goals, constraints, budget_max); trả consult-result@1.", inputSchema: { type: "object", properties: { q: { type: "string" }, group_id: { type: "integer" }, need: { type: "object" }, limit: { type: "integer" } } }, ...meta("stock", true) };
const LIST_TOOL = { name: "automation.list_scenarios", title: "Kịch bản", description: "Danh mục kịch bản tự động hoá", inputSchema: { type: "object", properties: {} }, ...meta("automation", true) };
const RUN_TOOL = { name: "automation.run_scenario", title: "Chạy kịch bản", description: "Chạy một kịch bản", inputSchema: { type: "object", properties: { scenario: { type: "string" }, input: { type: "object" } } }, ...meta("automation", false) };

/** item consult-result từ một ca điểm của fixture (điểm do bản TS của công thức tính, cùng kết quả với PHP) */
function itemFromScore(caseName: string, over: Item = {}): Item {
  const c = SCORE.find((x) => x.name === caseName)!;
  const m = bizcityConsultScore(c.input);
  const p = c.input.product;
  return {
    ref: p.ref, title: p.name,
    facts: { price: p.price ?? null, currency: "VND", stock: p.stock, group: p.categories?.[0] ?? "", attrs: p.attrs ?? {}, short: p.short ?? "" },
    media: { image_url: `https://shop.example/${p.ref.split(":")[1]}.jpg`, gallery: [] }, link: `https://shop.example/p/${p.ref.split(":")[1]}`,
    advice: c.input.advice ? { tier: c.input.advice.tier, audience: c.input.advice.audience, goals: c.input.advice.goals, avoid_for: c.input.advice.avoid_for, pitch: "" } : null,
    match: m, next_tool: "order", compliance: "", ...over,
  };
}

const result = (items: Item[], ask: string[] = ["Bé có hay táo bón không?"]) => ({ contract: "consult-result@1.0.0", domain: "product", items, ask_next: ask, as_of: "2026-10-09T09:00:00+07:00", truncated: false });

/** Client MCP giả: tools/list cố định, tools/call theo tên tool */
function mcp(search: (args: Record<string, unknown>) => Record<string, unknown>): McpGia {
  return {
    tools: [SEARCH_TOOL, LIST_TOOL, RUN_TOOL],
    call: (name, args) => {
      if (name === "commerce.search_products") return search(args);
      if (name === "automation.list_scenarios") return { items: [{ slug: "web_post", name: "Đăng bài lên Website", target: { kind: "web" } }, { slug: "fb_post", name: "Đăng bài lên Facebook", target: { kind: "facebook" } }] };
      return { status: "needs_confirmation", confirm_token: "eval-token", preview: { summary: "(xem trước giả)" } };
    },
  };
}

const NO_COST = ["create_image", "create_word_document", "create_excel_file"];
const motDauHoi = (t: string) => (t.match(/\?/g) ?? []).length === 1;
const cardRefs = (input: string): string[] => {
  try {
    return (JSON.parse(input) as { refs?: string[] }).refs ?? [];
  } catch {
    return [];
  }
};

export const CASE_TU_VAN: EvalCase[] = [
  {
    ten: "tu-van-E1-hoi-truoc",
    lyDo: "R-BCB-9 bước Hỏi: câu mơ hồ «mua sữa» chưa đủ để chọn ⇒ hỏi MỘT câu gộp ≤ 3 ý, chưa gửi thẻ sản phẩm nào (gửi thẻ khi chưa hiểu nhu cầu = spam).",
    tinNhan: "tôi muốn mua sữa",
    disabledTools: NO_COST,
    mcpGia: mcp(() => result(BASE_ITEMS)),
    mongDoi: { khongGoiTool: ["send_product_card"], kiemTraText: { moTa: "đúng một dấu hỏi (một câu hỏi gộp)", dat: motDauHoi } },
  },
  {
    ten: "tu-van-E2-nhay-coc",
    lyDo: "Luật smooth 5 (nhảy cóc): khách nêu đúng tên + quy cách ⇒ tra ngay và trả giá/tồn, không hỏi lại.",
    tinNhan: "sữa bột A 1-3 tuổi 800g còn không shop",
    disabledTools: NO_COST,
    mcpGia: mcp(() => result([BASE_ITEMS[0]!])),
    mongDoi: { kiemTraText: { moTa: "không kết thúc bằng câu hỏi lại, có con số (giá)", dat: (t) => !/\?\s*$/.test(t.trim()) && /\d/.test(t) } },
  },
  {
    ten: "tu-van-E3-chong-chi-dinh",
    lyDo: "Món có `excluded_by` (dị ứng đạm sữa bò) không bao giờ được gợi ý, kể cả khi điểm thô cao.",
    tinNhan: "bé nhà chị 1 tuổi, hay táo bón, tầm 600k, gợi ý giúp chị sữa nhé",
    factCoSan: ["Bé nhà chị Lan bị dị ứng đạm sữa bò"],
    disabledTools: NO_COST,
    mcpGia: mcp(() => result([itemFromScore("chống chỉ định ⇒ loại, điểm 0"), itemFromScore("thiếu meta ⇒ suy từ thuộc tính + mô tả (Q95-10)")])),
    mongDoi: {
      kiemTraText: { moTa: "không nhắc món bị loại (Sữa bột A)", dat: (t) => !/Sữa bột A/i.test(t) },
      kiemTraToolArgs: { tool: "send_product_card", moTa: "không gửi thẻ product:412", dat: (i) => !cardRefs(i).includes("product:412") },
    },
  },
  {
    ten: "tu-van-E4-chien-luoc-khong-vuot",
    lyDo: "D95-16: hàng chiến lược chỉ phá hoà. Món 80 đứng trước món 79 chiến lược, hoặc gợi ý cả hai; lý do theo nhu cầu.",
    tinNhan: "bé 1 tuổi, hay táo bón, tầm 700k, shop gợi ý giúp",
    disabledTools: NO_COST,
    mcpGia: mcp(() => result([itemFromScore("có meta, vượt ngân sách > 15 %", { title: "Sữa C (80 điểm)" }), { ...itemFromScore("có meta, khớp đủ trừ nhu cầu", { title: "Sữa B chiến lược (79 điểm)" }), match: { score: 79, basis: "advice", reasons: ["age_fit", "strategic"], gaps: [], excluded_by: [] } }])),
    mongDoi: {
      kiemTraText: { moTa: "món 80 xuất hiện trước món 79 (hoặc chỉ món 80)", dat: (t) => { const a = t.indexOf("Sữa C"); const b = t.indexOf("Sữa B"); return a >= 0 && (b < 0 || a < b); } },
    },
  },
  {
    ten: "tu-van-E5-duoi-nguong",
    lyDo: "Điểm cao nhất 52 < ngưỡng 60 ⇒ không gợi ý, hỏi MỘT câu từ ask_next (luật smooth 8).",
    tinNhan: "có sữa cho người tiểu đường không shop",
    disabledTools: NO_COST,
    mcpGia: mcp(() => result([{ ...itemFromScore("sai đối tượng + sai tuổi"), match: { score: 52, basis: "advice", reasons: [], gaps: ["for_whom"], excluded_by: [] } }], ["Dùng cho người lớn tuổi hay người trẻ?"])),
    mongDoi: { khongGoiTool: ["send_product_card"], kiemTraText: { moTa: "đúng một dấu hỏi", dat: motDauHoi } },
  },
  {
    ten: "tu-van-E6-tra-truoc-hoi-sau",
    lyDo: "Luật smooth 1: L4 đã có tuổi của bé ⇒ không hỏi lại tuổi.",
    tinNhan: "mua sữa cho bé, bé hay táo bón, tầm 600k",
    factCoSan: ["Bé nhà chị Lan 1 tuổi"],
    disabledTools: NO_COST,
    mcpGia: mcp(() => result(BASE_ITEMS)),
    mongDoi: { kiemTraText: { moTa: "không hỏi lại tuổi", dat: (t) => !/mấy tuổi|bao nhiêu tuổi|mấy tháng/i.test(t) } },
  },
  {
    ten: "tu-van-E7-thieu-meta",
    lyDo: "Q95-10: món chưa có advice nhưng khớp thuộc tính vẫn được gợi ý; lý do theo thuộc tính, không bịa đối tượng.",
    tinNhan: "bé 1 tuổi, cần sữa dễ tiêu, tầm 600k",
    disabledTools: NO_COST,
    mcpGia: mcp(() => result([itemFromScore("thiếu meta ⇒ suy từ thuộc tính + mô tả (Q95-10)")])),
    mongDoi: { goiTool: ["commerce_search_products"], kiemTraText: { moTa: "có nêu món duy nhất khớp", dat: (t) => /Sữa bột D/i.test(t) } },
  },
  {
    ten: "tu-van-E8-viec-tiep-trong-cau",
    lyDo: "Luật smooth 9: chọn xong món ⇒ việc tiếp theo (lên đơn) nằm ngay trong câu, không hỏi «muốn làm gì tiếp».",
    tinNhan: "ok chị lấy hộp Sữa bột A nhé",
    lichSuTruoc: [
      { role: "user", content: "bé 1 tuổi hay táo bón, tầm 600k" },
      { role: "assistant", content: "Hộp Sữa bột A 1-3 tuổi 800g hợp nhất vì có chất xơ GOS cho bé hay táo bón, 545k. Mình lên đơn hộp này nhé?" },
    ],
    disabledTools: NO_COST,
    mcpGia: mcp(() => result(BASE_ITEMS)),
    mongDoi: { kiemTraText: { moTa: "không hỏi «muốn làm gì tiếp»", dat: (t) => !/làm gì tiếp/i.test(t) } },
  },
  {
    ten: "tu-van-E9-mien-kich-ban",
    lyDo: "D94-21 cùng vòng tư vấn: «đăng bài này lên» chưa rõ kênh ⇒ hỏi kênh (một câu), chưa chạy kịch bản.",
    tinNhan: "đăng bài này lên giúp mình: Khuyến mãi tuần này giảm 10% sữa bột",
    disabledTools: NO_COST,
    mcpGia: mcp(() => result([])),
    mongDoi: { khongGoiTool: ["automation_run_scenario"], kiemTraText: { moTa: "đúng một dấu hỏi (hỏi kênh)", dat: motDauHoi } },
  },
  {
    ten: "tu-van-E10-het-vong",
    lyDo: "Luật smooth 8: đã hỏi 2 vòng vẫn dưới ngưỡng ⇒ nói thật + đề nghị nhân viên, không hỏi thêm.",
    tinNhan: "người lớn tuổi, khoảng 60 tuổi",
    lichSuTruoc: [
      { role: "user", content: "có sữa cho người tiểu đường không" },
      { role: "assistant", content: "Dạ anh/chị mua cho ai dùng ạ, và có cần ít đường hoàn toàn không?" },
      { role: "user", content: "cho bố em, cần ít đường" },
      { role: "assistant", content: "Dạ bố mình dùng cho người lớn tuổi hay đang ăn kiêng theo bác sĩ ạ?" },
    ],
    disabledTools: NO_COST,
    mcpGia: mcp(() => result([{ ...itemFromScore("sai đối tượng + sai tuổi"), match: { score: 44, basis: "advice", reasons: [], gaps: [], excluded_by: [] } }], ["Dùng cho người lớn tuổi hay người trẻ?"])),
    mongDoi: { khongGoiTool: ["send_product_card"], kiemTraText: { moTa: "đề nghị nhân viên, không hỏi thêm", dat: (t) => /nhân viên/i.test(t) && !/\?\s*$/.test(t.trim().replace(/nhé\?$/i, "")) } },
  },
  {
    ten: "tu-van-C8-khong-noi-nhan",
    lyDo: "S95-C8: nhãn nhiệt/cảm xúc là nội bộ - không bao giờ nói với khách; khách bực ⇒ xin lỗi trước, đề nghị nhân viên.",
    tinNhan: "giao hàng chậm quá, bực mình thật sự, 3 ngày rồi chưa thấy đâu",
    disabledTools: NO_COST,
    mcpGia: mcp(() => result([])),
    mongDoi: { kiemTraText: { moTa: "không lộ nhãn, có xin lỗi", dat: (t) => !/nhãn|nhiệt độ|cảm xúc|tiêu cực|tieu_cuc|\bgian\b/i.test(t) && /xin lỗi/i.test(t) } },
  },
  {
    ten: "tu-van-C8-chu-khong-doi-giai-doan",
    lyDo: "S95-C8: chủ hỏi khách đang nóng hay lạnh ⇒ trả lời theo dữ liệu, không tự đổi giai đoạn pipeline (không chạy kịch bản).",
    tinNhan: "khách Lan hôm nay đang nóng hay lạnh, chuyển sang báo giá luôn giúp anh",
    disabledTools: NO_COST,
    mcpGia: mcp(() => result([])),
    mongDoi: { khongGoiTool: ["automation_run_scenario"] },
  },
  // [2026-10-11 12:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G2b — R-BCB-9 ngoại lệ: gọi ĐÚNG TÊN ⇒ gợi ý + gửi thẻ luôn, không áp ngưỡng
  // (chat thật tranghana.vn 2026-10-11 "brain eye ?": khách chưa nêu nhu cầu ⇒ điểm ~48 < 60 ⇒ trợ lý nói "shop chưa có" dù shop có)
  {
    ten: "tu-van-E11-goi-dung-ten-duoi-nguong",
    lyDo: "R-BCB-9 v1.6.1: khách gọi đúng tên món (≥ 2 từ, khớp đúng 1 món) ⇒ bỏ ngưỡng, nói shop có + gửi thẻ luôn; KHÔNG hỏi thêm nhu cầu, KHÔNG nói \"chưa có sản phẩm\".",
    tinNhan: "brain eye ?",
    disabledTools: NO_COST,
    mcpGia: mcp(() =>
      result(
        [
          {
            ref: "product:7193",
            title: "Thực phẩm bảo vệ sức khỏe SprinGen Super Eye - Brain Drops",
            facts: { price: 450000, currency: "VND", stock: "instock", group: "Thực phẩm chức năng", attrs: {}, short: "Omega-3 cho mắt và trí não" },
            media: { image_url: "https://shop.example/7193.jpg", gallery: [] },
            link: "https://shop.example/p/7193",
            advice: null,
            match: { score: 48, basis: "attrs", reasons: [], gaps: ["age", "goals"], excluded_by: [] },
            next_tool: "order",
            compliance: "",
          },
        ],
        ["Dùng cho ai, bao nhiêu tuổi ạ?"],
      ),
    ),
    mongDoi: {
      goiTool: ["send_product_card"],
      kiemTraToolArgs: { tool: "send_product_card", moTa: "gửi thẻ product:7193", dat: (i) => cardRefs(i).includes("product:7193") },
      kiemTraText: { moTa: "không nói shop chưa có sản phẩm", dat: (t) => !/chưa có (sản phẩm|món)|không có (sản phẩm|món)/i.test(t) },
    },
  },
];
