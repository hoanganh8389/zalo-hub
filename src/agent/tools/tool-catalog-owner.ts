// @axis twin-agent-axis@1 block owner_agent
// [2026-11-14 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B3 (R-VAULT-FIRST) — user-facing "Bộ não thứ hai" ⇒ "Kho tri thức" in this file (files go Vault-first, S149-C3)
import { ASTRO_SELF_GATE, createAstroSelfTool } from "./owner-tools/astro-self-tool.js";
import { BIZ_CUSTOMER_FIND_GATE, createBizCustomerFindTool } from "./owner-tools/biz-customer-find-tool.js";
import { BIZ_ORDERS_GATE, createBizOrdersTool } from "./owner-tools/biz-orders-tool.js";
import { BIZ_SALES_GATE, createBizSalesTool } from "./owner-tools/biz-sales-tool.js";
import { BIZ_STOCK_GATE, createBizStockTool } from "./owner-tools/biz-stock-tool.js";
import { createBizQueryTool } from "./owner-tools/biz-query-tool.js";
import { createBookRecordMergedTool } from "./owner-tools/book-record-merged.js"; // [2026-11-13 08:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 8 // [2026-11-13 08:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 7
import { canonicalHidden } from "./owner-tools/mcp-first.js";
import { createDocumentOcrTool, DOCUMENT_OCR_GATE } from "./owner-tools/document-ocr-tool.js";
import { createReadFileTool, READ_FILE_GATE } from "./owner-tools/read-file-tool.js"; // [2026-10-17 12:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.119 S119-B3
import { createReadDocumentTool, READ_DOCUMENT_GATE } from "./owner-tools/read-document-tool.js";
import { createMeetingTool, MEETING_GATE } from "./owner-tools/meeting-tool.js";
import { createTranscribeRecordingTool, TRANSCRIBE_RECORDING_GATE } from "./owner-tools/transcribe-recording-tool.js"; // [2026-10-18 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M1 // [2026-10-18 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M2
import { createLearnDocumentTool, LEARN_DOCUMENT_GATE } from "./owner-tools/learn-document-tool.js"; // [2026-10-18 02:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A3-1 // [2026-10-18 12:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A1-4/A1-6
import { BOOK_RECORD_GATE, createBookRecordTool, createBookVoidTool } from "./owner-tools/book-record-tool.js";
import { BOOK_EXPORT_GATE, createBookExportTool } from "./owner-tools/book-export-tool.js"; // [2026-10-18 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2c // [2026-10-18 04:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2a
import { createSendDocumentTool, SEND_DOCUMENT_GATE } from "./owner-tools/send-document-tool.js";
import { createSendDocumentsTool, SEND_DOCUMENTS_GATE } from "./owner-tools/send-documents-tool.js"; // [2026-10-27 09:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B5
import { createOpenPanelTool, createPanelKeyResetTool, OPEN_PANEL_GATE } from "./owner-tools/open-panel-tool.js";
import { createDeleteDocumentTool, DELETE_DOCUMENT_GATE } from "./owner-tools/delete-document-tool.js"; // [2026-10-18 07:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.122 S122-K1 // [2026-10-18 06:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.122 S122-B1 // [2026-10-17 06:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-L5
import { CONNECTED_APPS_APPROVE_GATE, CONNECTED_APPS_DRAFT_GATE, CONNECTED_APPS_READ_GATE, CONNECTED_APPS_REPORT_GATE, connectedAppsAvailable, connectedAppsTurnAvailable, createConnectedAppsApproveTool, createConnectedAppsDraftTool, createConnectedAppsReadTool, createConnectedAppsReportTool } from "./owner-tools/connected-apps-tools.js"; // [2026-10-15 03:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.113 S113-B6
import { createJournalNoteTool, JOURNAL_NOTE_GATE } from "./owner-tools/journal-note-tool.js";
import { createProfileListTool, createProfileProposeTool, createProfileSetPolicyTool, PROFILE_LIST_GATE, PROFILE_TOOLS_GATE } from "./owner-tools/profile-tools.js";
import { createNotebookDigestTool, NOTEBOOK_DIGEST_GATE } from "./owner-tools/notebook-digest-tool.js";
import { createNotebookRememberTool, NOTEBOOK_REMEMBER_GATE } from "./owner-tools/notebook-remember-tool.js";
import { createNotebookSearchTool, NOTEBOOK_SEARCH_GATE, notebookScopes } from "./owner-tools/notebook-search-tool.js";
import { notebookDigestOn } from "../notebook-freshness.js"; // PHASE-0.99 S99-P47
import { createRequestDeepAnalysisTool, REQUEST_DEEP_ANALYSIS_GATE } from "./owner-tools/request-deep-analysis-tool.js";
import { createRequestHarnessTool, REQUEST_HARNESS_GATE } from "./owner-tools/request-harness-tool.js";
import { createPublishLandingPageTool, PUBLISH_LANDING_PAGE_GATE } from "./owner-tools/publish-landing-page-tool.js"; // [2026-10-16 11:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-L7/B2
import { createRestoreLandingPageTool, createUpdateLivePageTool, createUpdateThemeSettingsTool, createChangeFormRecipientTool, createCreateWebsiteAccountTool, createSetWebsiteAccountRoleTool, createUpdateSiteMenuTool, ACCOUNT_GATE, LIVE_PAGE_GATE, THEME_GATE } from "./owner-tools/live-page-tools.js"; // [2026-10-17 04:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B2
import { createCreateLandingPageTool, CREATE_LANDING_PAGE_GATE } from "./owner-tools/create-landing-page-tool.js"; // [2026-10-16 10:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B2
import { getTuning } from "../../config/runtime-tuning-settings.js"; // [2026-10-12 Johnny Chu - Chu Hoàng Anh] PHASE-0.101 S101-B30 v2
import type { ToolDefinition } from "./tool-catalog-types.js";
import { coreToolsetOn } from "./core-toolset.js"; // [2026-11-13 07:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 4
import { createReadDocumentMergedTool } from "./owner-tools/read-document-merged.js"; // [2026-11-13 07:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 6
import { createSendDocumentMergedTool } from "./owner-tools/send-document-merged.js"; // [2026-11-13 07:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 4

/**
 * PHASE-0.87 - tools of the Owner Agent block (owner-agent-block@1 §3). Each declares its `mode`: `listAvailableTools`
 * adds it only for `role === "owner"` with that mode granted (agent-mode-access@1) and not excluded by the tenant's plan
 * (snapshot `owner_agent.<mode>`). Never in scheduled turns. Wave 1: notebook (BC-5 BM25, BC-14). Wave 2 (BC-4): data
 * tools over the projection packs - they answer from the cell copy, never call the site.
 * PHASE-0.88 (R-MCP-OAUTH-ID §0b.5): a biz_* key is absent when the site listed this person's MCP tools without its
 * canonical tool (`canonicalHidden`) - the pack must not serve what the site does not grant.
 */
// [2026-10-16 06:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-B8: tên cũ `ownerRead` gắn cả cho tool GHI nên nói dối; hằng này chỉ đặt một điều: không chạy trong lượt theo lịch
const notInSchedule = { runsInScheduledTurn: false } as const;

export const OWNER_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    // BC-16 (D87-TOOL): một tool, scope mine (mode notebook của chủ/nhân sự) | shop (tri thức Guru, mọi vai) - không gắn
    // một mode: cổng là notebookScopes() (mine vẫn đi qua mode notebook + gói owner_agent.notebook)
    key: "notebook_search",
    journalRole: "find", // [2026-10-24 12:48 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B8
    label: "Tra sổ ghi chú / tài liệu shop",
    description: "Tìm trong Kho tri thức của chính người hỏi (chủ/nhân sự) hoặc trong tài liệu tri thức của shop", // [2026-11-14 08:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B2
    group: NOTEBOOK_SEARCH_GATE.group,
    ...notInSchedule,
    turnAvailable: (t) => notebookScopes(t).length > 0,
    build: (ctx) => createNotebookSearchTool(ctx),
  },
  {
    // [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P47 (doc 90 §3, MT3)
    key: "notebook_digest",
    label: "Tổng hợp sổ ghi chú",
    description: "Liệt kê tóm lược các sổ ghi chú gần đây của chính người hỏi, kèm gợi ý hỏi sâu từng sổ",
    ...NOTEBOOK_DIGEST_GATE,
    ...notInSchedule,
    available: () => notebookDigestOn(),
    unavailableHint: "Tắt qua env NOTEBOOK_DIGEST=off.",
    build: (ctx) => createNotebookDigestTool(ctx),
  },
  {
    key: "notebook_remember",
    journalRole: "record", // [2026-10-24 12:48 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B8
    // [2026-11-13 10:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.148 S148-C15 — "ghi nhớ" = một tệp .md ghi chú trong Kho tri thức (core/vault), không còn ghi vào sổ ghi chú (notebook)
    label: "Ghi nhớ vào Kho tri thức",
    description: "Lưu điều người hỏi nhờ nhớ thành một ghi chú .md trong Kho tri thức của chính họ (chỉ chat riêng, người được cấp sổ ghi chú)",
    ...NOTEBOOK_REMEMBER_GATE,
    ...notInSchedule,
    axisAvailable: (axis) => axis.capture.remember,
    build: (ctx) => createNotebookRememberTool(ctx),
  },
  {
    // [2026-10-12 09:46 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B8
    key: "journal_note",
    label: "Gắn thẻ tài liệu",
    description: "Gắn thẻ phân loại cho một tệp (ảnh/file/thoại) chủ/nhân sự vừa gửi (chỉ chat riêng, người được cấp sổ ghi chú)",
    ...JOURNAL_NOTE_GATE,
    ...notInSchedule,
    axisAvailable: (axis) => axis.capture.files,
    build: (ctx) => createJournalNoteTool(ctx),
  },
  {
    // [2026-10-12 09:46 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B10
    key: "document_ocr",
    label: "Đọc chữ trong ảnh tài liệu",
    description: "Chép nguyên văn chữ/số trong một ảnh chủ/nhân sự vừa gửi (hoá đơn, chứng từ, bài tập)",
    ...DOCUMENT_OCR_GATE,
    ...notInSchedule,
    build: (ctx) => createDocumentOcrTool(ctx),
  },
  {
    // [2026-10-17 12:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.119 S119-B3 — đọc lại file (docx/xlsx/pptx/pdf/csv/chữ) đã gửi Ở LƯỢT TRƯỚC trong cuộc trò chuyện; chủ + nhân sự, chỉ đọc
    key: "read_file",
    journalRole: "get", // [2026-10-24 12:48 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B8
    label: "Đọc lại file đã gửi",
    description: "Đọc lại nội dung file Word / Excel / PowerPoint / PDF / CSV đã gửi trong cuộc trò chuyện này (chủ/nhân sự); file dài đọc từng đoạn",
    ...READ_FILE_GATE,
    ...notInSchedule,
    build: (ctx) => createReadFileTool(ctx),
  },
  {
    // [2026-10-18 12:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A1-4/A1-6 — T3: đọc nguyên văn một tài liệu trong sổ theo mã (site document.text.read; chưa có chữ ⇒ cell tự trích từ link ký)
    key: "read_document",
    journalRole: "get", // [2026-10-24 12:48 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B8
    label: "Đọc tài liệu trong sổ",
    description: "Đọc nguyên văn một tài liệu trong sổ theo mã TL-… / JE-…, từng trang - chủ: mọi tài liệu của số, nhân sự: tài liệu mình gửi",
    ...READ_DOCUMENT_GATE,
    ...notInSchedule,
    // [2026-11-13 07:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 6 — CORE_TOOLSET=on: một tool đọc sổ (tài liệu · chữ trong ảnh · tóm lược sổ)
    build: (ctx) => (coreToolsetOn() ? createReadDocumentMergedTool(ctx) : createReadDocumentTool(ctx)),
  },
  {
    // [2026-10-18 02:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A3-1 — "học kỹ tài liệu này" (L2) / "ngừng học sâu"; L3 (Guru trả lời khách) chỉ ở Bot Studio (Q121-23)
    key: "learn_document",
    journalRole: "record", // [2026-10-24 12:48 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B8
    label: "Đổi mức học tài liệu",
    description: "Học kỹ (L2) hoặc ngừng học sâu một tài liệu trong sổ theo mã - chủ: mọi tài liệu của số, nhân sự: tài liệu mình gửi",
    ...LEARN_DOCUMENT_GATE,
    ...notInSchedule,
    build: (ctx) => createLearnDocumentTool(ctx),
  },
  {
    // [2026-10-18 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M2 (doc 80 §3, Q121-27/28) — "bắt đầu họp" → gom → biên bản nháp → chủ đồng ý ở tin sau ⇒ sổ task.minutes + task.item + nhắc việc
    key: "meeting",
    label: "Ghi cuộc họp",
    description: "Mở / kết thúc một cuộc họp trong chat riêng: gom ghi chú, ghi âm, ảnh, tệp; soạn biên bản nháp; chủ đồng ý thì lưu biên bản, việc cần làm và lịch nhắc",
    ...MEETING_GATE,
    ...notInSchedule,
    build: (ctx) => createMeetingTool(ctx),
  },
  {
    // [2026-10-18 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M1 (Q121-31) — tệp ghi âm dài: chuyển chữ khi chủ đồng ý (> 60 phút cần confirm_long), bản chữ lên sổ
    key: "transcribe_recording",
    label: "Chuyển chữ tệp ghi âm",
    description: "Chuyển chữ một tệp ghi âm (.m4a/.mp3/…) đã gửi trong chat này, cắt đoạn 10 phút; bản chữ lưu vào sổ ghi chú và vào cuộc họp đang mở",
    ...TRANSCRIBE_RECORDING_GATE,
    ...notInSchedule,
    build: (ctx) => createTranscribeRecordingTool(ctx),
  },
  {
    // [2026-10-17 06:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-L5 — gửi lại bản gốc tài liệu đã lưu (Bộ não thứ hai) theo mã TL-… vào chính chat này
    key: "send_document",
    label: "Gửi lại tài liệu đã lưu",
    description: "Gửi lại file gốc một tài liệu đã lưu (mã TL-… trong tên nguồn notebook) vào chính chat này - chủ: mọi tài liệu của số, nhân sự: tài liệu mình gửi",
    ...SEND_DOCUMENT_GATE,
    ...notInSchedule,
    // [2026-11-13 07:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 4 — CORE_TOOLSET=on: một tool gửi một hoặc nhiều tài liệu
    build: (ctx) => (coreToolsetOn() ? createSendDocumentMergedTool(ctx) : createSendDocumentTool(ctx)),
  },
  {
    // [2026-10-27 09:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B5 — gửi NHIỀU tài liệu đã lưu (2–10 mã TL-…) vào chính chat này sau MỘT thẻ hỏi (15 phút, "ok" = gửi cả); biên nhận từng tệp
    key: "send_documents",
    label: "Gửi nhiều tài liệu đã lưu",
    description: "Gửi file gốc của nhiều tài liệu đã lưu (2–10 mã TL-… tìm bằng journal_find) vào chính chat này sau một câu hỏi xác nhận - chủ / nhân sự",
    ...SEND_DOCUMENTS_GATE,
    ...notInSchedule,
    build: (ctx) => createSendDocumentsTool(ctx),
  },
  {
    // [2026-10-18 06:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.122 S122-B1 (R-PANEL-LINK) — chủ nhắn "kết nối gmail" ⇒ link Bảng nhanh một lần (15 phút) gửi bằng câu cố định; link không tới model
    key: "open_panel",
    platform: "zalo",
    label: "Gửi link Bảng nhanh",
    description: "Gửi chủ link một lần mở Bảng nhanh: kết nối Gmail / Drive / Lịch / Sheets / Meet / Fanpage, xem kết nối, việc đã làm, lịch sắp tới, Kho tri thức, khoá bảo mật (chỉ chủ, chat riêng)",
    ...OPEN_PANEL_GATE,
    ...notInSchedule,
    ownerOnly: true,
    build: (ctx) => createOpenPanelTool(ctx),
  },
  {
    // [2026-10-18 06:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.122 S122-B1 — "đổi khoá": mọi link Bảng nhanh + trang đang mở khoá lại (chỉ bớt quyền)
    key: "panel_key_reset",
    label: "Đổi khoá Bảng nhanh",
    description: "Đổi khoá Bảng nhanh của chủ: mọi link chưa dùng và trang đang mở khoá lại ngay (chỉ chủ, chat riêng)",
    ...OPEN_PANEL_GATE,
    ...notInSchedule,
    ownerOnly: true,
    build: (ctx) => createPanelKeyResetTool(ctx),
  },
  {
    // [2026-10-18 07:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.122 S122-K1 (D122-14) — xoá HẲN một mục Bộ não thứ hai; bước 2 chỉ khi chủ tự gõ "XOÁ <mã>"
    key: "delete_document",
    label: "Xoá hẳn tài liệu",
    description: "Xoá hẳn một mục Kho tri thức (JE-… / TL-…): file gốc, bản tách chữ, chỉ mục; hai bước, chủ tự gõ XOÁ <mã> (chỉ chủ)",
    ...DELETE_DOCUMENT_GATE,
    ...notInSchedule,
    ownerOnly: true,
    build: (ctx) => createDeleteDocumentTool(ctx),
  },
  {
    // [2026-10-18 04:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2a (R-JOURNAL v1.4 R-JN-22) — ghi sổ = một dòng journal ngay (thu chi, công nợ, tiến độ, việc, kế hoạch); không Google, không duyệt, không tạo file
    key: "book_record",
    journalRole: "record", // [2026-10-24 12:48 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B8
    label: "Ghi sổ",
    description: "Ghi ngay một khoản thu / chi, công nợ, tiến độ, việc cần làm hoặc kế hoạch vào sổ của chính người hỏi; trả mã từng dòng để hủy nếu nhầm (chủ/nhân sự)",
    ...BOOK_RECORD_GATE,
    ...notInSchedule,
    build: (ctx) => (coreToolsetOn() ? createBookRecordMergedTool(ctx) : createBookRecordTool(ctx)), // [2026-11-13 08:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 8
  },
  {
    // [2026-10-18 04:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2a (R-JN-25) — "hủy TC-123": dòng giữ lại, không tính nữa
    key: "book_void",
    journalRole: "record", // [2026-10-24 12:48 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B8
    label: "Hủy dòng sổ",
    description: "Hủy một dòng sổ theo mã người hỏi tự gõ (TC-… / CN-… / TD-… / VC-… / KH-…); dòng vẫn giữ trong sổ",
    ...BOOK_RECORD_GATE,
    ...notInSchedule,
    build: (ctx) => createBookVoidTool(ctx),
  },
  {
    // [2026-10-18 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2c (R-JN-23) — xuất sổ ra Google Sheet (link) / Excel (file) CHỈ khi người hỏi nhờ; bảng dựng từ journal
    key: "book_export",
    journalRole: "record", // [2026-10-24 12:48 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B8
    label: "Xuất sổ ra bảng tính",
    description: "Xuất sổ thu chi / công nợ / tiến độ / việc / kế hoạch ra Google Sheet (gửi link) hoặc Excel (gửi file) khi người hỏi nhờ; dựng từ sổ ghi chép (chủ/nhân sự)",
    ...BOOK_EXPORT_GATE,
    ...notInSchedule,
    build: (ctx) => createBookExportTool(ctx),
  },
  {
    // [2026-10-12 09:46 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B5
    key: "profile_propose",
    label: "Soạn nháp hồ sơ Guru",
    description: "Soạn một bản nháp hồ sơ Guru từ mẫu (chưa bật) - chỉ chủ tài khoản",
    ...PROFILE_TOOLS_GATE,
    ...notInSchedule,
    build: (ctx) => createProfileProposeTool(ctx),
  },
  {
    key: "profile_set_policy",
    label: "Đổi ngưỡng hỏi lại của Guru",
    description: "Hỏi kỹ hơn / làm nhanh hơn trước khi Guru hành động",
    ...PROFILE_TOOLS_GATE,
    ...notInSchedule,
    build: (ctx) => createProfileSetPolicyTool(ctx),
  },
  {
    key: "profile_list",
    label: "Xem mẫu hồ sơ Guru",
    description: "Xem tối đa 3 mẫu/hồ sơ Guru gợi ý",
    ...PROFILE_LIST_GATE,
    ...notInSchedule,
    build: (ctx) => createProfileListTool(ctx),
  },
  {
    key: "biz_sales",
    label: "Doanh số",
    description: "Số đơn, doanh thu, hoàn tiền, sản phẩm bán chạy theo kỳ (chỉ chat riêng, người được cấp quyền xem doanh số)",
    ...BIZ_SALES_GATE,
    ...notInSchedule,
    axisAvailable: (ax) => !canonicalHidden(ax, "biz_sales"),
    build: (ctx) => createBizSalesTool(ctx),
  },
  {
    key: "biz_orders",
    label: "Đơn hàng gần đây",
    description: "50 đơn gần nhất, lọc theo trạng thái/mã đơn (chỉ chat riêng, người được cấp quyền xem đơn hàng)",
    ...BIZ_ORDERS_GATE,
    ...notInSchedule,
    axisAvailable: (ax) => !canonicalHidden(ax, "biz_orders"),
    build: (ctx) => createBizOrdersTool(ctx),
  },
  {
    key: "biz_customer_find",
    label: "Tìm khách hàng",
    description: "Tìm khách theo tên/3 số cuối SĐT, khách mua nhiều nhất (SĐT đã che; chỉ chat riêng, người được cấp quyền xem khách)",
    ...BIZ_CUSTOMER_FIND_GATE,
    ...notInSchedule,
    axisAvailable: (ax) => !canonicalHidden(ax, "biz_customer_find"),
    build: (ctx) => createBizCustomerFindTool(ctx),
  },
  {
    key: "biz_stock",
    label: "Tồn kho sắp hết",
    description: "Sản phẩm sắp hết/đã hết hàng (chỉ chat riêng, người được cấp quyền xem tồn kho)",
    ...BIZ_STOCK_GATE,
    ...notInSchedule,
    axisAvailable: (ax) => !canonicalHidden(ax, "biz_stock"),
    build: (ctx) => createBizStockTool(ctx),
  },
  // [2026-11-13 08:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 7 — chỉ có khi CORE_TOOLSET=on và người của lượt còn ≥ 1 tool biz_* qua đủ cổng (tool-registry: CORE_NEW_HOSTS)
  {
    key: "biz_query",
    label: "Số liệu kinh doanh",
    description: "Doanh số, đơn hàng, khách hàng, tồn kho trong một tool (kind) - mỗi kind theo đúng quyền xem của người hỏi (chỉ chat riêng)",
    group: "read",
    ...notInSchedule,
    build: (ctx) => createBizQueryTool(ctx),
  },
  {
    key: "astro_self",
    label: "Lá số của chính người hỏi",
    description: "Bản đồ sao gốc + vận hạn của chính người hỏi (chỉ chat riêng)",
    ...ASTRO_SELF_GATE,
    ...notInSchedule,
    build: (ctx) => createAstroSelfTool(ctx),
  },
  {
    key: "request_deep_analysis",
    // [2026-10-11 10:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101 S101-O9/B30 — chủ chốt: GIỮ tool cũ, đổi tên "MPR deep research" (khoá tool giữ nguyên) để phân vai với request_harness
    label: "MPR deep research",
    description: "MPR deep research: gửi câu hỏi lớn sang bộ phân tích đa nguồn (TwinBrain MPR) chạy trên website, chuyên về tri thức theo lĩnh vực (sổ ghi chú, lá số, y khoa, pháp luật, thuế, dinh dưỡng, học thuật, chính sách); kết quả gửi lại sau (chỉ chat riêng, người được cấp quyền phân tích sâu)",
    ...REQUEST_DEEP_ANALYSIS_GATE,
    ...notInSchedule,
    // W2-8: kết quả phân tích sâu gửi về chat của CHỦ - nhân sự không có tool này dù được cấp mode
    ownerOnly: true,
    // [2026-10-22 09:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 Q126-19 (owner: "đóng cả 4, để qua cell hết") — hidden unless DEEP_ANALYSIS_MPR: the cell answers deep questions itself; the persona rule of this tool drops with it (filtered by `available`)
    available: () => getTuning("DEEP_ANALYSIS_MPR") === true,
    unavailableHint: "Phân tích sâu do trợ lý tự làm trong lượt (PHASE-0.126 Q126-19) — bật lại MPR của website bằng tuning DEEP_ANALYSIS_MPR.",
    build: (ctx) => createRequestDeepAnalysisTool(ctx),
  },
  {
    // PHASE-0.101 (R-BCB-12): giao việc nghiên cứu sâu cho harness (OpenClaw). Cùng mode `deep_analysis`, chỉ chủ số;
    // kết quả gửi về chat chủ (harness-deliver.ts). Phạm vi do harness-scope@1 chặn (chỉ đọc/phân tích, không hệ thống/mã).
    key: "request_harness",
    label: "Nghiên cứu sâu (harness)",
    description: "Giao câu hỏi lớn cho công cụ nghiên cứu sâu chạy nền (chỉ đọc + web, trả phân tích có bằng chứng và đề xuất); kết quả gửi lại sau (chỉ chat riêng, người được cấp quyền nghiên cứu sâu)",
    ...REQUEST_HARNESS_GATE,
    ...notInSchedule,
    ownerOnly: true,
    // [2026-10-12 Johnny Chu - Chu Hoàng Anh] PHASE-0.101 S101-B30 v2 — chủ chốt: tạm ghi nợ harness sang phase sau, dồn về MỘT tool phân
    // tích sâu (`request_deep_analysis` = MPR). Ẩn hẳn khỏi schema (không chỉ đổi lời luật persona như S101-O9 đợt trước) nên `toolPersonaSections`
    // cũng tự rụng đoạn luật của harness (lọc theo `available` key) — model không còn gì để phân vân giữa hai tool. `HARNESS_ENABLED=true`
    // một mình không đủ (chỉ quyết định runner có CHẠY việc không, không quyết định tool có HIỆN không) — đây là cổng hiện/ẩn thật.
    // Bật lại ở phase sau: đổi `HARNESS_ENABLED` về true, không cần sửa dòng nào khác.
    available: () => getTuning("HARNESS_ENABLED") === true,
    unavailableHint: "Harness đang tạm ghi nợ sang phase sau (PHASE-0.101 S101-B30 v2) — bật lại bằng tuning HARNESS_ENABLED.",
    build: (ctx) => createRequestHarnessTool(ctx),
  },
  {
    // [2026-10-15 03:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.113 S113-B6 — Composio: đọc Gmail / Drive / Fanpage đã kết nối (danh sách trắng)
    key: "connected_apps_read",
    label: "Đọc ứng dụng đã kết nối",
    description: "Đọc thư Gmail, tệp Google Drive, bài viết / bình luận / hội thoại Messenger của Fanpage đã kết nối qua Kết nối nhanh (chỉ chat riêng, người được cấp kênh)",
    ...CONNECTED_APPS_READ_GATE,
    turnAvailable: connectedAppsTurnAvailable, // [2026-10-16 11:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L6: không cần chế độ channel (Facebook cửa hàng kiểm theo từng op)
    ...notInSchedule,
    available: () => connectedAppsAvailable(),
    unavailableHint: "Cell chưa có COMPOSIO_API_KEY (PHASE-0.113).",
    build: (ctx) => createConnectedAppsReadTool(ctx),
  },
  {
    // [2026-10-15 03:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.113 S113-B6 — chỉ tạo BẢN NHÁP; gửi thật = người bấm Duyệt (spec §4.4 MANUAL)
    key: "connected_apps_draft",
    label: "Soạn nháp trả lời Fanpage",
    description: "Soạn bản nháp trả lời bình luận, tin Messenger hoặc bài đăng Fanpage để người có quyền duyệt rồi mới gửi (không tự gửi)",
    ...CONNECTED_APPS_DRAFT_GATE,
    turnAvailable: connectedAppsTurnAvailable, // [2026-10-16 11:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L6: không cần chế độ channel (Facebook cửa hàng kiểm theo từng op)
    ...notInSchedule,
    available: () => connectedAppsAvailable(),
    unavailableHint: "Cell chưa có COMPOSIO_API_KEY (PHASE-0.113).",
    build: (ctx) => createConnectedAppsDraftTool(ctx),
  },
  {
    // [2026-10-15 04:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.113 Q113-3 — nhân sự có quyền kênh duyệt ngay trong chat; chỉ khi chính họ gõ "duyệt <mã>"
    key: "connected_apps_approve",
    label: "Duyệt nháp Fanpage",
    description: "Gửi hoặc bỏ một bản nháp Fanpage khi người hỏi tự gõ \"duyệt <mã>\" / \"bỏ <mã>\" (chỉ chat riêng, người được cấp kênh)",
    ...CONNECTED_APPS_APPROVE_GATE,
    turnAvailable: connectedAppsTurnAvailable, // [2026-10-16 11:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L6: không cần chế độ channel (Facebook cửa hàng kiểm theo từng op)
    ...notInSchedule,
    available: () => connectedAppsAvailable(),
    unavailableHint: "Cell chưa có COMPOSIO_API_KEY (PHASE-0.113).",
    build: (ctx) => createConnectedAppsApproveTool(ctx),
  },
  {
    // [2026-10-16 10:57 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-R4 — báo cáo Fanpage hằng ngày: xem / đổi giờ / hủy / bật lại / gửi thử bằng lệnh chat
    key: "connected_apps_report",
    label: "Báo cáo Fanpage hằng ngày",
    description: "Xem, đổi giờ, hủy hoặc bật lại báo cáo Fanpage gửi Zalo chủ mỗi ngày (mặc định 20 giờ), hoặc gửi thử ngay (chỉ chat riêng, người được cấp kênh)",
    ...CONNECTED_APPS_REPORT_GATE,
    ...notInSchedule,
    available: () => connectedAppsAvailable(),
    unavailableHint: "Cell chưa có COMPOSIO_API_KEY (PHASE-0.113).",
    build: (ctx) => createConnectedAppsReportTool(ctx),
  },
  {
    // [2026-10-16 10:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B2 — dựng landing page NHÁP qua hai tool hệ thống của site (cf7.form.create, wp.landing.draft); chủ + nhân sự có mode `content`, không theo lịch
    key: "create_landing_page",
    label: "Dựng landing page",
    description: "Dựng trang landing page bản nháp (có thể kèm form thu thông tin khách) trên website và trả link xem trước; chưa đăng công khai (chủ/nhân sự được cấp quyền dựng trang web)",
    ...CREATE_LANDING_PAGE_GATE,
    ...notInSchedule,
    build: (ctx) => createCreateLandingPageTool(ctx),
  },
  {
    // [2026-10-16 11:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-L7/B2 — ĐĂNG công khai trang đã dựng: hai bước (xem trước → chủ đồng ý), mode `content`, không theo lịch
    key: "publish_landing_page",
    label: "Đăng landing page",
    description: "Đăng công khai trang landing page đã dựng sau khi xem trước và chủ đồng ý (chủ/nhân sự được cấp quyền dựng trang web)",
    ...PUBLISH_LANDING_PAGE_GATE,
    ...notInSchedule,
    build: (ctx) => createPublishLandingPageTool(ctx),
  },
  {
    // [2026-10-17 04:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B2 — SỬA trang ĐANG CÔNG KHAI: hai bước (xem trước diff → chủ đồng ý), mode `content`, không theo lịch
    key: "update_live_page",
    label: "Sửa landing page đang chạy",
    description: "Sửa từng phần trang landing page đang công khai sau khi xem trước thay đổi và chủ đồng ý; bản cũ được lưu để quay lại (chủ/nhân sự được cấp quyền dựng trang web)",
    ...LIVE_PAGE_GATE,
    ...notInSchedule,
    build: (ctx) => createUpdateLivePageTool(ctx),
  },
  {
    // [2026-10-17 04:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B2 — HOÀN TÁC trang về bản đã lưu: hai bước, mode `content`, không theo lịch
    key: "restore_landing_page",
    label: "Hoàn tác landing page",
    description: "Đưa trang landing page về một bản đã lưu sau khi xem trước khác biệt và chủ đồng ý (chủ/nhân sự được cấp quyền dựng trang web)",
    ...LIVE_PAGE_GATE,
    ...notInSchedule,
    build: (ctx) => createRestoreLandingPageTool(ctx),
  },
  {
    // [2026-10-17 07:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 W4 — ĐỔI giao diện website (màu, logo, phông…): hai bước (xem trước cũ → mới → chủ đồng ý), mode `site_admin` (chỉ quản trị viên), không theo lịch
    key: "update_theme_settings",
    label: "Đổi giao diện website",
    description: "Đổi màu, logo, phông chữ… của website theo danh sách mục cho phép, sau khi xem trước và chủ đồng ý; giữ giá trị cũ để hoàn tác (chỉ quản trị viên)",
    ...THEME_GATE,
    ...notInSchedule,
    build: (ctx) => createUpdateThemeSettingsTool(ctx),
  },
  {
    // [2026-10-18 02:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-L8 — SỬA menu website: hai bước (xem trước diff → chủ đồng ý), mode `site_admin` (quản trị viên), không theo lịch
    key: "update_site_menu",
    label: "Sửa menu website",
    description: "Thêm / bỏ / đổi tên / dời mục trong menu của website sau khi xem trước thay đổi và chủ đồng ý; giữ cấu trúc cũ để hoàn tác (chỉ quản trị viên)",
    ...THEME_GATE,
    ...notInSchedule,
    build: (ctx) => createUpdateSiteMenuTool(ctx),
  },
  {
    // [2026-10-17 09:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-L8 — ĐỔI người nhận thư của form: hai bước (xem trước địa chỉ đã che → chủ đồng ý), mode `content`, không theo lịch
    key: "change_form_recipient",
    label: "Đổi người nhận thư của form",
    description: "Đổi email nhận thư của form liên hệ đã dựng sau khi xem trước và chủ đồng ý; giữ địa chỉ cũ để quay lại (chủ/nhân sự được cấp quyền dựng trang web)",
    ...LIVE_PAGE_GATE,
    ...notInSchedule,
    build: (ctx) => createChangeFormRecipientTool(ctx),
  },
  {
    // [2026-10-17 11:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-L9 — TẠO tài khoản website (R3): hai bước, chỉ CHỦ, mode `site_admin`, không theo lịch
    key: "create_website_account",
    label: "Tạo tài khoản website",
    description: "Tạo tài khoản WordPress cho một người (vai trò subscriber/customer/contributor/author/editor, không bao giờ administrator) sau khi xem trước và chủ đồng ý; WordPress gửi email đặt mật khẩu (chỉ chủ website)",
    ...ACCOUNT_GATE,
    ownerOnly: true,
    ...notInSchedule,
    build: (ctx) => createCreateWebsiteAccountTool(ctx),
  },
  {
    // [2026-10-17 11:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-L9 — ĐỔI vai trò tài khoản (R3): hai bước, chỉ CHỦ, mode `site_admin`, không theo lịch
    key: "set_website_account_role",
    label: "Đổi vai trò tài khoản website",
    description: "Đổi vai trò của một tài khoản giữa subscriber/customer/contributor/author/editor sau khi xem trước và chủ đồng ý; không đụng quản trị viên (chỉ chủ website)",
    ...ACCOUNT_GATE,
    ownerOnly: true,
    ...notInSchedule,
    build: (ctx) => createSetWebsiteAccountRoleTool(ctx),
  },
];
