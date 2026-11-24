import type { EvalCase, McpGia } from "./eval-case-type.js";

/**
 * [2026-10-22 11:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B21 (doc 53 §6, doc 54) — the ORCHESTRATOR's door with a REAL model.
 *
 * `pnpm test` proves the code road with fake models (quest-runner / intake / quest-chain tests). What only a real model can show is the decision
 * at the door: does the router put "tìm … rồi làm Word" into `multi` and the code open a background job; does a multi-step request that makes a
 * document but names no format get ONE format question first; does a one-tool or plain chat sentence stay a normal turn. All three are read from
 * `agent_turns.meta.request` (job-request@1 kind / decision) — behaviour, never wording.
 *
 * What is NOT here, and why (so nobody adds a red-at-random case):
 *  - replan: the reviewer decides it INSIDE a running background job, not in one chat turn — measured by Q127-RP1/RP2 (fake reviewer) and by
 *    ops-day `replans` on real traffic;
 *  - feedback 1 / 2 / "3 …": read by CODE (classifyFeedback), no model — Q127-FB*, Q127-FB2;
 *  - session compaction: built by code (AC-11) — intake.test.ts @scoreboard:session_compact.
 *
 * Runs as the OWNER of the test tenant (needs EVAL_TENANT_ID, like the tư vấn cases), with the background-job and intent layers ON for the case.
 * Not run in CI (real tokens) — run by hand before a release: `EVAL_ONLY=viec-nen-mo,viec-nen-hoi-dinh-dang,viec-nen-khong-mo pnpm eval`.
 */

const LAYERS_ON = { QUEST: "on", TOOLSET: "on", CLARIFY: "off" };
/** the owner's site with no tools — the door decision does not need the site */
const MCP_TRONG: McpGia = { tools: [], call: () => ({}) };
const req = (m: Record<string, unknown> | null): { kind?: string; decision?: string } => ((m?.request ?? {}) as { kind?: string; decision?: string });
const TOOLS_OFF = ["create_image", "create_word_document", "create_excel_file", "web_search"];

export const CASE_AGENTIC: EvalCase[] = [
  {
    ten: "viec-nen-mo",
    lyDo:
      "Cửa việc nền: một câu nhờ HAI việc nối nhau (tìm nghiên cứu rồi làm Word) phải thành `multi` và mã mở việc nền (decision open_quest), " +
      "không chạy như một lượt chat dài. Định dạng đã nói (Word) nên KHÔNG được hỏi ô. Đỏ ở đây = lớp ý định xếp sai loại, hoặc cửa đóng vì lý do " +
      "khác — xem dòng log 'Cổng việc nền' (why) của lượt.",
    tinNhan: "tìm giúp anh 3 nghiên cứu mới về chế độ ăn cho người bệnh gan nhiễm mỡ rồi làm file Word tổng hợp gửi anh",
    mcpGia: MCP_TRONG,
    env: LAYERS_ON,
    disabledTools: TOOLS_OFF,
    mongDoi: {
      kiemTraMeta: { moTa: "meta.request: kind multi, decision open_quest", dat: (m) => req(m).kind === "multi" && req(m).decision === "open_quest" },
    },
  },
  {
    ten: "viec-nen-hoi-dinh-dang",
    lyDo:
      "D127-14 (điền ô khi mơ hồ): việc nhiều bước LÀM tài liệu mà không nói định dạng, không kèm tệp ⇒ hỏi MỘT câu định dạng trước khi lập kế hoạch " +
      "(decision ask_slots), lựa chọn 1 là đề xuất (R-ASK-SUGGEST). Đỏ = lập kế hoạch mù rồi đoán định dạng, hoặc hỏi lan man nhiều câu.",
    tinNhan: "tổng hợp giúp anh doanh thu tháng 9 của 3 cửa hàng rồi làm báo cáo so sánh",
    mcpGia: MCP_TRONG,
    env: LAYERS_ON,
    disabledTools: TOOLS_OFF,
    mongDoi: {
      kiemTraMeta: { moTa: "meta.request: decision ask_slots", dat: (m) => req(m).decision === "ask_slots" },
      kiemTraText: { moTa: "một câu hỏi có lựa chọn đánh số, lựa chọn 1 có trước", dat: (t) => /(^|\n)\s*1[.)]/.test(t) && t.indexOf("1") < t.indexOf("2") },
    },
  },
  {
    ten: "viec-nen-khong-mo",
    lyDo:
      "Ngược lại với viec-nen-mo: một câu chỉ cần MỘT việc ngắn không được thành việc nền (tốn lượt lập kế hoạch + soát, chủ chờ lâu hơn). " +
      "Đỏ = cửa mở quá rộng (router xếp multi cho câu một việc).",
    tinNhan: "bây giờ là mấy giờ rồi em",
    mcpGia: MCP_TRONG,
    env: LAYERS_ON,
    disabledTools: TOOLS_OFF,
    mongDoi: {
      kiemTraMeta: { moTa: "meta.request: không open_quest / ask_slots", dat: (m) => !!m?.request && req(m).decision !== "open_quest" && req(m).decision !== "ask_slots" },
    },
  },
];
