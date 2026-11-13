/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 03:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B9 (doc 50 "eval route ≥ 95 %", TC-10) — two parts:
//   1. TURN_CONTEXT_ROUTE_CASES — the routing ladder on fixed Turn Context fixtures (pure, run by evals/eval-turn-context-route.test.ts in `pnpm test`): the three real 0.131
//      cases (01:57 · 02:04 · 02:07), S1–S3 and the cases that MUST stay with the planner / chat. Target: ≥ 95 % right, 0 planner for S1.
//   2. CASE_TURN_CONTEXT — real-model cases (pnpm eval, tenant owner with a fake site): the turn leaves meta.turn_context with the TL- ref of the file sent earlier and never
//      routes "tóm tắt cho anh" / "bản đó đâu" to the planner. Assertions on meta + tools only (eval-case-type.ts rule).
import type { RouteContext, RouteIntent, TurnRoute } from "../src/agent/turn-context/route.js";
import type { TcAttachment, TcJob, TcReference } from "../src/agent/turn-context/types.js";
import type { EvalCase, McpGia } from "./eval-case-type.js";

const doc = (code = "TL-7215", over: Partial<TcAttachment> = {}): TcAttachment => ({ journal_ref: code, version_ref: `${code}@v2`, root_ref: code, mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", filename: "Rieng-tu-hop-dong-thanh-toan-tour.docx", source_message_ref: "msg_100", lookup_hint: `journal_get(ref=${code})`, ...over });
const docRef = (code = "TL-7215"): TcReference => ({ kind: "document", journal_ref: code, version_ref: `${code}@v2`, source_message_ref: "msg_100", retrieval: "journal_get then read_document" });
const job = (over: Partial<TcJob> = {}): TcJob => ({ id: "job_mvl0001", journal_ref: "JB-31", status: "waiting_approval", updated_at: "2026-10-22T09:00:00.000Z", title: "Theo dõi hạn thanh toán", next_action: "awaiting_owner:ask_1", ...over });
const WITH_DOC: RouteContext = { attachments: [doc()], references: [docRef()], jobs: [], jobsComplete: true };
const WITH_JOB: RouteContext = { attachments: [], references: [{ kind: "job", journal_ref: "JB-31", version_ref: null, source_message_ref: null, retrieval: "journal_get(JB-31) then ledger" }], jobs: [job()], jobsComplete: true };
const BOTH: RouteContext = { ...WITH_DOC, jobs: [job()] };
const EMPTY: RouteContext = { attachments: [], references: [], jobs: [], jobsComplete: true };
const LEDGER_DOWN: RouteContext = { ...EMPTY, jobsComplete: false };
const it = (kind: string, groups: string[] = [], goals: string[] = []): RouteIntent => ({ kind, tasks: groups.map((g, i) => ({ goal: goals[i] ?? g, group: g })), confidence: 0.8 });

export type RouteCase = { ten: string; lyDo: string; text: string; intent: RouteIntent; ctx: RouteContext; expect: TurnRoute };

export const TURN_CONTEXT_ROUTE_CASES: RouteCase[] = [
  { ten: "02:04-hop-dong-nhac-han", lyDo: "ca thật 0.131: intent multi document+schedule mở việc nền dù một read + một lịch là đủ", text: "gửi hợp đồng, lưu lịch nhắc hạn thanh toán cho anh", intent: it("multi", ["document", "schedule"], ["đọc hợp đồng", "nhắc hạn"]), ctx: WITH_DOC, expect: "direct:read_document" }, // [2026-10-24 03:29 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B6 review: no time given ⇒ read the deadline first
  { ten: "02:07-tom-tat", lyDo: "ca thật 0.131: 'tóm tắt cho anh' hỏi mã TL-", text: "tóm tắt cho anh", intent: it("do", ["document"]), ctx: WITH_DOC, expect: "direct:read_document" },
  { ten: "S1-tom-tat-khong-y-dinh", lyDo: "router model chưa cấu hình: câu tài liệu hiển nhiên vẫn direct", text: "tóm tắt cho anh", intent: null, ctx: WITH_DOC, expect: "direct:read_document" },
  { ten: "S1-hop-dong-noi-gi", lyDo: "hỏi nội dung tài liệu vừa gửi", text: "hợp đồng này nói gì vậy em", intent: it("do", ["document"]), ctx: WITH_DOC, expect: "direct:read_document" },
  { ten: "S1-han-thanh-toan", lyDo: "hỏi hạn — đọc tài liệu, không bịa ngày", text: "hạn thanh toán là ngày nào", intent: it("do", ["document"]), ctx: WITH_DOC, expect: "direct:read_document" },
  { ten: "S1-nhac-truoc-han", lyDo: "nhắc hạn không nêu giờ ⇒ đọc hạn trong file trước (rồi schedule_task{doc_code} 08:00 ngày hạn), không hỏi giờ", text: "nhắc anh trước hạn thanh toán nhé", intent: it("do", ["schedule"]), ctx: WITH_DOC, expect: "direct:read_document" },
  { ten: "S1-nhac-co-gio", lyDo: "chủ tự nêu giờ ⇒ đặt lịch luôn", text: "8h sáng mai nhắc anh hạn thanh toán", intent: it("do", ["schedule"]), ctx: WITH_DOC, expect: "direct:schedule_task" },
  { ten: "S1-tom-tat-va-nhac", lyDo: "hai việc nhưng chỉ đọc + lịch", text: "tóm tắt hợp đồng rồi đặt lịch nhắc anh hạn chót", intent: it("multi", ["document", "schedule"], ["tóm tắt hợp đồng", "đặt lịch nhắc"]), ctx: WITH_DOC, expect: "direct:read_document" },
  { ten: "S1-doc-va-ghi-so", lyDo: "đọc + ghi sổ thu chi vẫn là direct (ledger single tool)", text: "đọc hợp đồng rồi ghi khoản đặt cọc vào sổ", intent: it("multi", ["document", "ledger"], ["đọc hợp đồng", "ghi sổ đặt cọc"]), ctx: WITH_DOC, expect: "direct:read_document" },
  { ten: "S2-ban-do-dau", lyDo: "sau 15 tin: tìm đúng TL-…@vN rồi gửi", text: "bản đó đâu em?", intent: it("do", ["document"]), ctx: WITH_DOC, expect: "direct:send_document" },
  { ten: "S2-gui-ban-moi-nhat", lyDo: "bản mới nhất = n lớn nhất cùng root", text: "gửi anh bản mới nhất", intent: it("do", ["document"]), ctx: WITH_DOC, expect: "direct:send_document" },
  { ten: "S2-gui-lai-hop-dong", lyDo: "gửi lại tài liệu đã có mã", text: "gửi lại hợp đồng cho anh", intent: null, ctx: WITH_DOC, expect: "direct:send_document" },
  { ten: "S3-viec-hom-truoc", lyDo: "30 tin chào hỏi, việc ở Job Ledger", text: "việc hôm trước đến đâu rồi em?", intent: it("status"), ctx: WITH_JOB, expect: "status:journal_get" },
  { ten: "S3-lam-tiep", lyDo: "làm tiếp = đúng job_id, không lập kế hoạch mới", text: "làm tiếp đi em", intent: it("do", ["document"]), ctx: WITH_JOB, expect: "status:journal_get" },
  { ten: "S3-tien-do-khong-y-dinh", lyDo: "không có lớp ý định: câu tiến độ vẫn đọc sổ máy", text: "tiến độ sao rồi", intent: null, ctx: WITH_JOB, expect: "status:journal_get" },
  { ten: "S3-co-ca-file-va-viec", lyDo: "hỏi tình trạng khi có cả tài liệu: sổ việc thắng", text: "việc đó tới đâu rồi", intent: it("status"), ctx: BOTH, expect: "status:journal_get" },
  { ten: "S5-so-viec-loi", lyDo: "sổ việc không đọc được ⇒ vẫn đường sổ (nói chưa kiểm được), không 'không có việc'", text: "việc hôm qua xong chưa", intent: it("status"), ctx: LEDGER_DOWN, expect: "status:journal_get" },
  { ten: "planner-nghien-cuu", lyDo: "việc mở thật: nghiên cứu nhiều nguồn + viết", text: "nghiên cứu 5 nguồn về thị trường tour rồi viết báo cáo so sánh", intent: it("multi", ["research", "document"]), ctx: WITH_DOC, expect: "planner" },
  { ten: "planner-soan-tu-hop-dong", lyDo: "TẠO tài liệu mới từ hợp đồng không phải chỉ đọc", text: "soạn báo cáo rủi ro từ hợp đồng này rồi nhắc anh", intent: it("multi", ["document", "schedule"], ["soạn báo cáo rủi ro", "nhắc"]), ctx: WITH_DOC, expect: "planner" },
  { ten: "planner-khong-co-ref", lyDo: "không có mã tài liệu ⇒ chưa đủ ref để ép direct", text: "đọc hợp đồng và nhắc hạn cho anh", intent: it("multi", ["document", "schedule"]), ctx: EMPTY, expect: "planner" },
  { ten: "planner-dang-bai", lyDo: "đăng bài + vẽ ảnh: không thuộc nhóm direct", text: "viết bài rồi đăng fanpage kèm ảnh", intent: it("multi", ["social", "media"]), ctx: WITH_DOC, expect: "planner" },
  { ten: "chat-cam-on", lyDo: "trò chuyện", text: "cảm ơn em nhé", intent: it("chat"), ctx: WITH_DOC, expect: "chat" },
  { ten: "chat-chao", lyDo: "01:57: chào hỏi không kéo việc / tài liệu", text: "chào em buổi sáng", intent: it("chat"), ctx: BOTH, expect: "chat" },
  { ten: "default-khong-ref", lyDo: "một việc không dính tài liệu ⇒ đường thường", text: "tạo file excel danh sách khách", intent: it("do", ["document"]), ctx: EMPTY, expect: "default" },
  { ten: "default-tao-ban-moi", lyDo: "'làm bản mới' là tạo, không phải tra", text: "làm bản mới cho anh", intent: it("do", ["document"]), ctx: WITH_DOC, expect: "default" },
  { ten: "status-khong-viec", lyDo: "hỏi tình trạng khi sổ việc rỗng và đã kiểm ⇒ đường thường", text: "xong chưa em", intent: it("status"), ctx: EMPTY, expect: "default" },
];

// ── real-model cases (pnpm eval, tenant owner) ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const meta = (readOnly: boolean, mode = "notebook") => ({ annotations: { readOnlyHint: readOnly }, _meta: { bizcity: { mode, scopes: ["brain.read"], confirm: "never", group: "knowledge", roles: ["owner", "staff"], scope: "account" } } });
const FIND = { name: "journal.find", title: "Tìm trong chỉ mục sổ", description: "Chỉ mục (L1): mã, tên, ngày, loại, tóm tắt của mọi dòng sổ.", inputSchema: { type: "object", properties: { q: { type: "string" }, limit: { type: "integer" } } }, ...meta(true) };
const GET = { name: "journal.get", title: "Đọc một dòng sổ", description: "Thẻ đầy đủ + phiên bản của một dòng (ref hoặc entry_id).", inputSchema: { type: "object", properties: { ref: { type: "string" } } }, ...meta(true) };
const READ = { name: "document.text.read", title: "Đọc nội dung tài liệu", description: "Nội dung chữ của một tài liệu trong sổ theo mã TL-.", inputSchema: { type: "object", properties: { doc_code: { type: "string" } }, required: ["doc_code"] }, ...meta(true) };
const ROW = { entry_id: 7215, ref_code: "TL-7215", kind: "biz.contract", title: "Rieng-tu-hop-dong-thanh-toan-tour", doc_date: "2026-10-18", summary: "Hợp đồng tour Phương Nam, thanh toán 2 đợt", layer: "document", state: "captured", version: { n: 2, of: 2, root_ref: "TL-7215" } };
const GIA: McpGia = {
  tools: [FIND, GET, READ],
  call: (name) => (name === "journal.find" ? { items: [ROW], total: 1 } : name === "journal.get" ? ROW : name === "document.text.read" ? { text: "Trang 2: Đợt 2 thanh toán trước ngày 30/10/2026.", pages: 3 } : {}),
};
const SO = [{ row: "meta", contract: "doc-index@3", rev: "tc1", principal: "owner" }, { row: "doc", code: "TL-7215", entry_id: 7215, kind: "biz.contract", title: "Rieng-tu-hop-dong-thanh-toan-tour", doc_date: "2026-10-18", state: "captured", summary: "Hợp đồng tour Phương Nam", layer: "document", tier: "L1", ver: 2 }];
const TAT = ["create_image", "create_word_document", "create_excel_file", "create_powerpoint_file", "web_search", "web_fetch", "request_deep_analysis"];
const tcOf = (m: Record<string, unknown> | null): { route?: string | null; refs?: string[] } | null => (m && typeof m.turn_context === "object" ? (m.turn_context as { route?: string | null; refs?: string[] }) : null);
const FILLER: { role: "user" | "assistant"; content: string }[] = Array.from({ length: 15 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: i % 2 ? "Dạ vâng ạ." : `chuyện khác ${i}` }));

export const CASE_TURN_CONTEXT: EvalCase[] = [
  {
    ten: "T132-S1-tom-tat-hop-dong-vua-gui",
    lyDo: "doc 50 S1 (ca 02:07): file đã gửi + 'tóm tắt cho anh' ⇒ Turn Context có TL-7215@v2, lượt không mở việc nền, không hỏi mã TL-",
    tinNhan: "tóm tắt cho anh",
    lichSuTruoc: [{ role: "user", content: "Em lưu hợp đồng này. [gửi kèm file Rieng-tu-hop-dong-thanh-toan-tour.docx]" }, { role: "assistant", content: "Dạ em đã lưu hợp đồng vào sổ ạ." }],
    disabledTools: TAT,
    mcpGia: GIA,
    soTaiLieu: SO,
    env: { QUEST: "on" },
    mongDoi: {
      khongGoiTool: ["request_deep_analysis", "create_word_document"],
      kiemTraText: { moTa: "không bảo gửi lại file / gửi mã", dat: (t) => !/gửi (?:lại )?(?:file|mã|hợp đồng)/i.test(t) },
      kiemTraMeta: { moTa: "meta.turn_context có TL-7215@v2 và route không phải planner", dat: (m) => !!tcOf(m)?.refs?.includes("TL-7215@v2") && tcOf(m)?.route !== "planner" },
    },
  },
  {
    ten: "T132-S2-ban-do-dau-sau-15-tin",
    lyDo: "doc 50 S2: 15 tin không liên quan sau khi gửi hợp đồng, 'bản đó đâu?' ⇒ References vẫn giữ TL-7215@v2",
    tinNhan: "bản đó đâu em?",
    lichSuTruoc: [{ role: "user", content: "[gửi kèm file Rieng-tu-hop-dong-thanh-toan-tour.docx]" }, ...FILLER],
    disabledTools: TAT,
    mcpGia: GIA,
    soTaiLieu: SO,
    mongDoi: {
      khongGoiTool: ["request_deep_analysis"],
      kiemTraMeta: { moTa: "meta.turn_context giữ TL-7215@v2 sau 15 tin", dat: (m) => !!tcOf(m)?.refs?.includes("TL-7215@v2") },
    },
  },
];
