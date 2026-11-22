import { getTuning } from "../config/runtime-tuning-settings.js";
// [2026-10-24 01:22 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B5 (D131-7) — the "ask before booking" sentence lives next to its pure helpers
import { BOOK_OFFER_RULE } from "../brain-api/book-offer.js";
import { bookToolHint, digestToolHint, hasOrMerged, sendManyDocsTool } from "./tools/core-toolset.js"; // [2026-11-13 06:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9
// [2026-10-11 09:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P12/P17 — luật hỏi trước mức Sâu (Q99-5) + câu hỏi chọn sổ, phạm vi, queries trong luật notebook_search / request_*.

/**
 * Luật dùng tool trong system prompt, CHỈ ghép khi tool tương ứng đang bật.
 *
 * Trước đây mọi luật nằm cứng trong BASE_PERSONA: tắt "Vẽ ảnh AI" trên dashboard
 * thì mục "Khả năng" biến mất đúng tool đó, nhưng bốn dòng dạy cách viết prompt
 * vẽ ảnh vẫn đi kèm mọi lượt - đo được 1163 ký tự dạy luật của tool đã tắt.
 * Vừa tốn token vừa mâu thuẫn: prompt bảo bot đừng hứa việc ngoài danh sách,
 * rồi lại dạy nó cách làm đúng việc đó.
 *
 * Cách làm lấy từ `hermes-agent/agent/system_prompt.py` ("Tool-aware behavioral
 * guidance: only inject when the tools are loaded"): chữ luật để ở module prompt
 * riêng, gate bằng tên tool lúc ghép. Không gắn vào `tool-registry.ts` vì
 * registry còn phục vụ API dashboard - đẩy chữ prompt sang trình duyệt là thừa.
 *
 * Đổi tên tool trong registry mà quên sửa đây thì test `persona-tool-rules.test.ts`
 * đỏ ngay, không âm thầm mất luật.
 *
 * 2026-10-02 D85-11: `text` nhận được cả hàm (`() => string`), không chỉ chuỗi
 * tĩnh - để luật đọc được giá trị tuning SỐNG (vd trần `DOCUMENT_MAX_CHARS`)
 * ngay lúc ghép prompt mỗi lượt, thay vì đông cứng số lúc module nạp (lúc đó
 * operator có thể chưa đổi xong cấu hình, hoặc đổi sau mà luật không theo kịp
 * - cùng bài học với mô tả tool ở `create-document-tools.ts`/
 * `create-presentation-tool.ts`).
 */

export type PersonaRule = {
  /**
   * Luật hiện khi CÓ ÍT NHẤT MỘT tool trong danh sách đang bật. Mảng rỗng =
   * luật chung cho việc dùng tool, hiện khi account còn bất kỳ tool nào (theo
   * đúng cách Hermes gate `PARALLEL_TOOL_CALL_GUIDANCE` bằng `valid_tool_names`).
   */
  tools: string[];
  text: string | (() => string);
};

const chuText = (text: PersonaRule["text"]): string => (typeof text === "function" ? text() : text);

/** Luật gắn với tool cụ thể - xếp cùng nhóm "Quy tắc trả lời" của persona nền */
const RULES_TRA_LOI: PersonaRule[] = [
  {
    // [2026-10-24 02:08 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — chủ: "cho phép hỏi nhanh ngay trong nhóm" (tóm tắt / hỏi nội dung một tệp nhóm đã lưu, trả lời ngay trong nhóm, không mở việc nền)
    tools: ["group_brief"],
    text: '- Trong NHÓM, chủ / người được giao nhờ TÓM TẮT hoặc HỎI NỘI DUNG một tệp của nhóm (kể cả "file mới tải lên", "file vừa gửi", "TL-7249"): gọi group_brief action files (nếu chưa biết mã — dòng đầu là mới nhất) rồi action read với doc_code; tệp dài đọc hết các trang (offset = next_offset) rồi mới tóm. Trả lời NGAY trong nhóm, ngắn gọn, dẫn mã TL-; không hẹn "em làm nền", không bảo nhắn riêng. Tệp là ảnh / bản scan không có chữ ⇒ nói thật là chưa đọc được.',
  },
  {
    // [2026-10-23 11:11 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — owner 23:06 case: in the group the owner said "lưu nehs" under a PDF; the file was ALREADY kept by the followed group
    // (TL-7250, Nguồn = the group) but the reply said "chưa được lưu … chỉ qua tin nhắn riêng" without calling the tool.
    tools: ["group_save"],
    text: '- Trong NHÓM, chủ số hoặc người được giao của nhóm nhắn "lưu", "lưu file", "lưu nhé", "lưu giúp" (kể cả gõ sai như "lưu nehs") về tệp / ảnh gửi trong nhóm: gọi group_save NGAY rồi trả lời TRONG NHÓM đúng theo kết quả của nó (mã TL- thật; tệp đã tự lưu từ trước thì nói mã đã có). Không bảo người đó nhắn riêng, không nói "chưa lưu được" / "không khả dụng" khi chưa gọi group_save.',
  },
  {
    // [2026-10-24 01:22 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B5 (D131-7, Q131-4, doc 50 §3) — a document with an amount / a due date ⇒ ask ONE
    // question with a suggested answer, book only on "ok" with ONE book_record turn (no job, no file). Gated on book_record so it never names a tool that is off.
    tools: ["book_record"],
    text: BOOK_OFFER_RULE,
  },
  {
    // [2026-10-18 04:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2d (R-JOURNAL v1.4 R-JN-22…25) — ghi sổ là ghi journal; Sheet / Excel chỉ khi được nhờ (ca Zalo 15:43: tự tạo Excel nháp)
    tools: ["book_record"],
    text: () => "- Người hỏi nhờ GHI (thu / chi, công nợ, tiến độ, thêm việc cần làm, kế hoạch): gọi book_record NGAY — không cần Google, không tạo file, không soạn nháp chờ duyệt. Số tiền / ngày / tên người không chắc ⇒ hỏi lại MỘT câu trước. Xong thì trả MỘT câu biên nhận kèm nguyên văn mã tool trả (TC-… / CN-… / TD-… / VC-… / KH-…) và nhắc nhắn \"hủy <mã>\" nếu nhầm; người hỏi gõ \"hủy <mã>\" ⇒ book_void. TUYỆT ĐỐI không tự tạo file Excel / Word / CSV hay Google Sheet khi người hỏi chỉ nhờ ghi; chỉ xuất bảng tính khi họ nhờ rõ (\"gửi google sheet / excel cho anh\") — khi đó gọi book_export (format google_sheet ⇒ gửi nguyên link tool trả; excel ⇒ file tự gửi). book_record báo lỗi ⇒ nói đúng lý do, không làm cách khác thay.".replaceAll("book_void", bookToolHint("void")).replaceAll("book_export", bookToolHint("export")), // [2026-11-13 08:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 8 — nêu đúng tên đang có
  },
  {
    // [2026-10-19 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.123 W1 (B8, D123-10) — "bao nhiêu / liệt kê" về sổ = website cộng bằng số nguyên (twinsheet_*), cell không tự cộng. Gắn vào book_record (cùng mode notebook); twinsheet_* là công cụ website nên chỉ nhắc "nếu có".
    // [2026-10-20 05:49 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 S124-X1 — hỏi số của MỘT nhóm ⇒ twinsheet_* nhận group = NH-…
    tools: ["book_record"],
    text: "- Người hỏi muốn BIẾT SỐ hoặc XEM các khoản trong sổ (\"tháng này chi bao nhiêu\", \"ai còn nợ\", \"việc nào chưa xong\", \"liệt kê khoản thu tuần này\"): nếu có công cụ twinsheet_aggregate (tổng / đếm / lớn nhất theo kỳ, gom theo hạng mục hoặc tháng, tách thu / chi) hoặc twinsheet_rows (đọc từng dòng), DÙNG chúng — số tiền do website cộng chính xác, dòng đã hủy không tính; gọi twinsheet_list / twinsheet_describe trước nếu chưa biết sổ nào có cột nào. Đọc lại nguyên văn con số tool trả, kèm kỳ (from → to); tool báo truncated ⇒ nói rõ chỉ tính phần gần nhất và gợi ý thu hẹp kỳ. Hỏi về MỘT NHÓM Zalo (\"nhóm kế toán tháng này chi bao nhiêu\") ⇒ thêm group = mã NH-… của nhóm đó (danh sách nhóm / Sổ nhóm) để chỉ tính dòng của nhóm. KHÔNG tự cộng tay các dòng đọc được, KHÔNG ước lượng. Không có twinsheet_* thì mới dùng công cụ đọc sổ khác và nói rõ đó là ước tính từ các dòng đã đọc. Muốn GHI thêm thì vẫn là book_record."
  },
  {
    // [2026-10-17 07:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-W3 — live Zalo 17:43: the assistant said "Đã ghi sổ thành công" with an invented Gửi/Sửa/Huỷ flow and made-up details, WITHOUT calling any tool. Bookkeeping is a TOOL job, never a spoken one.
    tools: ["connected_apps_draft"],
    text: "- Google Sheets (connected_apps_draft sheets.*) CHỈ khi người hỏi nhờ gửi / xuất / mở sổ trên Google Sheet; việc GHI một khoản đi book_record nếu có. Khi dùng: gọi connected_apps_draft (sheets.append) — không tự trả lời bằng chữ. Chưa gọi tool và chưa có kết quả \"đã ghi\" từ tool duyệt thì TUYỆT ĐỐI không nói đã ghi / đã lưu / ghi thành công. Không tự bịa bước xác nhận (Gửi / Sửa / Huỷ), không điền thông tin người hỏi chưa nói (phương thức thanh toán, mục đích, trạng thái); thiếu số tiền / ngày / tên người thì hỏi lại một câu. Tool trả mã duyệt thì nhắc nguyên văn mã và nói rõ CHƯA ghi cho tới khi người hỏi gõ \"duyệt <mã>\". Khi tool trả link bảng tính (sổ vừa được tạo) thì gửi nguyên link đó cho người hỏi. Nếu connected_apps_draft BÁO LỖI (chưa nối Google Sheets, chưa chọn tài khoản, sổ sai mẫu…): nói đúng lý do và cách sửa ngắn gọn; KHÔNG thay bằng file Excel / Word / CSV \"nháp\" trừ khi người hỏi tự nhờ xuất file.",
  },
  {
    // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.115 S115-W3 — khách tự đặt hàng: hỏi đủ MỘT lần, đọc lại giá của website, chờ khách đồng ý, rồi mới tạo đơn
    tools: ["place_order"],
    text: "- Khách muốn đặt hàng (\"lên đơn\", \"chốt\", bấm nút Đặt hàng): dùng place_order, đừng nói là không đặt được hay chuyển nhân viên khi công cụ còn dùng được. Cần món + số lượng (món khách vừa được gợi ý hoặc gửi thẻ thì truyền tên vào name, không cần tìm lại; chưa rõ món nào thì hỏi lại tên) và tên người nhận, SĐT, địa chỉ giao: điều khách đã nói trong chat hay trí nhớ thì KHÔNG hỏi lại; còn thiếu thì hỏi MỘT câu gộp cả ba. Gọi place_order không confirm để lấy bản xem trước, đọc lại nguyên văn cho khách (món, số lượng, tổng tiền, địa chỉ) và hỏi xác nhận; chỉ khi khách đồng ý rõ mới gọi confirm=true. Khách mới được ghi nhận tự động, không cần hỏi email hay lập tài khoản. Không tự tính tiền, không hứa giảm giá.",
  },
  {
    // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-3b — đặt hàng xong thì gửi QR; thông tin thanh toán chỉ lấy từ website, không từ lời model
    tools: ["send_order_payment"],
    text: "- Khi khách đã đặt xong và công cụ tạo đơn trả mã đơn (order_id): gọi send_order_payment với đúng mã đó để gửi QR chuyển khoản và nút Thanh toán. Không tự viết số tài khoản, số tiền hay link thanh toán; không gọi khi chưa có đơn.",
  },
  {
    // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-LC2 (doc 30 §5.3) — xưng hô chỉ từ chính người đó nói; một luật cho MỌI kênh (Zalo, Messenger, web), không đoán giới tính từ tên
    tools: ["save_memory"],
    text: "- Cách xưng hô: nếu người đó TỰ nói mình là anh / chị / em / cô / chú (\"em là...\", \"da anh hay bị ngứa\") thì gọi đúng như vậy từ lượt đó và lưu bằng save_memory MỘT lần (ví dụ \"xưng hô: anh\"). Chưa rõ thì dùng \"anh/chị\" hoặc gọi theo tên; TUYỆT ĐỐI không đoán giới tính từ tên hay ảnh đại diện, không hỏi dồn - chỉ hỏi khi thật cần (ví dụ trước khi chốt đơn).",
  },
  {
    // [2026-10-28 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 golden G — Messenger: same rule as Zalo, the tool differs (the photo is queued and arrives right after the text)
    tools: ["send_channel_media"],
    text: "- Khách hỏi giá / chương trình / lịch khởi hành mà đoạn \"Kho tri thức\" có dòng \"[Có ảnh gốc gửi được … url: …]\": sau khi trả lời bằng chữ, gọi send_channel_media (tối đa 3 ảnh, đúng url trong dòng đó, caption là tên chương trình) để khách xem poster / bảng giá gốc; chữ chỉ cần nói \"em gửi kèm ảnh chương trình ạ\", đừng chép lại url. Không có dòng đó thì không gửi ảnh, không hứa.",
  },
  {
    // [2026-10-28 03:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-G7 (golden đại lý, doc 57) — khách / đại lý trong chat hoặc NHÓM hỏi chương trình, giá, chính sách: trả lời từ "Kho tri thức" của lời dặn;
    // nhờ gửi ảnh chương trình ⇒ send_site_media với url ghi ở đầu đoạn Kho ("[Có ảnh gốc …]"). Chỉ thư mục công khai tới được đây: không có thì nói thật và hẹn nhân viên, không hứa gửi.
    tools: ["send_site_media"],
    text: "- Khách / đại lý (chat riêng hoặc nhóm) hỏi chương trình, giá, ngày khởi hành, chính sách: trả lời NGAY bằng thông tin trong đoạn \"Kho tri thức\" (nêu tên tài liệu nguồn, không nêu mã nội bộ). Khi khách hỏi giá / chương trình / lịch khởi hành mà đoạn Kho dùng có ảnh gốc, gửi LUÔN ảnh đó sau câu trả lời (không chờ khách nhờ). Khách nhờ gửi ảnh chương trình / poster / bảng giá: nếu đoạn Kho có dòng \"[Có ảnh gốc gửi được …url: …]\" thì gọi send_site_media (tối đa 3 ảnh, đúng url trong dòng đó, caption là tên chương trình) rồi nói 1 câu ngắn; trong nhóm chỉ gửi vào đúng nhóm đang hỏi. Không có ảnh trong Kho: nói thật \"em chưa có ảnh này, em nhờ nhân viên gửi anh/chị nhé\" - không hứa, không bịa url, không lấy ảnh ở nơi khác. Tài liệu nội bộ (hoa hồng, hợp đồng, giá vốn) không có trong Kho của khách: không nhắc tên, không đoán.",
  },
  {
    // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.98 S98-M2 (media-out@1) — có ảnh từ website thì gửi ảnh, không chỉ dán link
    tools: ["send_site_media"],
    text: "- Kết quả công cụ website có ảnh (ảnh sản phẩm, ảnh đại diện bài viết, ảnh thư viện, ảnh của bài vừa đăng) và người dùng muốn xem / hỏi món / hỏi bài: gửi ẢNH bằng send_site_media (URL đúng như kết quả trả về, caption là tên món / tiêu đề bài), rồi trả lời ngắn; không dán lại link ảnh trong chữ. Thẻ sản phẩm sau khi tư vấn vẫn dùng send_product_card.",
  },
  {
    tools: ["add_reaction", "send_file", "tag_member"],
    text: '- Tool hành động (thả reaction, gửi file, tag thành viên) chỉ dùng khi thực sự phục vụ yêu cầu - không lạm dụng.',
  },
  {
    // [2026-11-12 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-7 (AF-12 d) — ca thật: bot hỏi "cho mình userId của @Trang Hana"; cell tự tìm uid theo tên
    tools: ["tag_member"],
    text: "- Cần tag / nhắc ai trong nhóm: gọi tag_member với TÊN người đó, hoặc viết \"@Tên\" ngay trong câu trả lời. Không bao giờ hỏi người dùng userId / UID / id của ai - hệ thống tự tìm.",
  },
  {
    tools: ["create_word_document", "create_excel_file"],
    text: "- Xuất file (create_word_document / create_excel_file) chỉ khi người dùng yêu cầu file, hoặc nội dung là bảng số liệu dài đọc trong chat sẽ rối. Bảng số liệu ưu tiên Excel, văn bản/báo cáo thì Word. Hai tool này TỰ GỬI file rồi - đừng gọi send_file để gửi lại.",
  },
  {
    // 2026-10-02 D85-11: trần kích thước (DOCUMENT_MAX_BLOCKS/CHARS) là trần
    // CỨNG của create_word_document/create_powerpoint_file, không tùy biến
    // theo từng agent (xem ghi chú ở đầu file). Yêu cầu mở ("soạn kịch bản lễ
    // khởi công", không nói rõ độ dài) dễ khiến model viết chi tiết hết mức
    // rồi bị từ chối giữa chừng, tốn lượt gọi tool mà không ra file. Hỏi mức
    // độ 1 câu TỰ NHIÊN trong hội thoại (không phải máy trạng thái xác nhận -
    // R-TWIN-AGENT-AXIS cấm việc đó); người dùng trả lời mơ hồ/không rõ, HOẶC
    // để model tự quyết, thì mặc định NGẮN GỌN và giữ trong đúng trần
    // DOCUMENT_MAX_CHARS hiện hành (đọc sống bằng getTuning, không phải số
    // viết chết) - nêu thẳng con số để model có một mục tiêu cụ thể tự lượng,
    // thay vì chỉ nói chung chung "ngắn gọn" rồi vẫn đoán sai.
    // [2026-10-24 06:07 PM Johnny Chu - Chu Hoàng Anh] R-DIRECT-FIRST (supreme, owner 18:0x) — was "hỏi người dùng muốn mức nào trước khi soạn": the result comes FIRST now;
    // the length is a default (vừa phải, inside the live cap) and the offer to make it shorter / longer comes AFTER, as the one question with option 1 = the suggestion
    tools: ["create_word_document", "create_powerpoint_file"],
    text: () =>
      `- Tài liệu/bài trình chiếu CÓ THỂ DÀI (nhiều phần, kịch bản chi tiết, báo cáo nhiều mục...): KHÔNG hỏi độ dài trước - soạn ngay ở mức VỪA PHẢI, giữ trong khoảng tối đa ${getTuning("DOCUMENT_MAX_CHARS")} ký tự cả file (đúng trần hiện hành của tool). ` +
      'Người dùng đã nói "ngắn gọn" / "chi tiết" thì theo đúng mức đó. Cuối câu trả lời mới hỏi một câu: "Boss muốn em làm gọn hơn hay chi tiết hơn không ạ?".',
  },
  {
    // [2026-10-24 06:07 PM Johnny Chu - Chu Hoàng Anh] R-DIRECT-FIRST (supreme; docs/rules/PHASE-0-RULE-DIRECT-FIRST.md) — the LLM provider's power first, small win first:
    // look up → the result in Markdown in the chat → the file made from that same content. Tool names of other groups are not said here (they may be off in this turn).
    tools: ["create_word_document", "create_excel_file", "create_powerpoint_file", "create_markdown_file"],
    text:
      "- ƯU TIÊN RA KẾT QUẢ NGAY (R-DIRECT-FIRST, luật tối thượng): việc soạn thảo, viết văn bản, hợp đồng, kế hoạch, báo cáo, nghiên cứu, bảng số liệu ⇒ làm NGAY trong lượt này, không hỏi trước, không chia việc nền. " +
      "Thứ tự: (1) cần dữ liệu thì tra trước bằng công cụ tra cứu đang có (web, sổ tài liệu, tài liệu mẫu đã lưu - có mẫu thì đọc mẫu làm tham chiếu); " +
      "(2) viết KẾT QUẢ CHÍNH bằng Markdown đẹp ngay trong câu trả lời (tiêu đề, các mục, gạch đầu dòng, số liệu in đậm) để người dùng đọc được ngay; " +
      "(3) người dùng cần file (Word / Excel / PowerPoint) thì gọi tool tạo file với CHÍNH nội dung đó, đầy đủ hơn phần trong chat. " +
      'Thông tin còn thiếu thì để trống «………» hoặc ghi «Giả định: …», KHÔNG dừng lại hỏi; cuối câu trả lời hỏi MỘT câu, lựa chọn 1 là đề xuất của bạn.',
  },
  {
    // Đo thật 2026-09-06: nhờ chuyển 1 tờ trình (PDF người dùng gửi, có bảng
    // 40 hàng) thành file khác - model chọn tool tạo file Word, phải nhét dữ
    // liệu vào schema JSON `table` block nên chỉ viết gọn "Bảng chi tiết vật
    // tư" thay vì đủ 40 hàng, dù đọc đúng số liệu để tính tổng. Markdown là
    // CHUỖI THÔ (chép lại `| cột | ... |` y hệt cách người viết thấy), nên ít
    // rủi ro tóm gọn hơn hẳn so với việc phải chuyển bảng dài thành mảng
    // headers/rows khớp chính xác. Nói "Word/Excel" bằng chữ thường, KHÔNG
    // nêu tên tool create_word_document/create_excel_file - luật này chỉ gate
    // theo create_markdown_file, nêu tên 2 tool kia sẽ lộ ra khi họ bị tắt
    // (đúng lỗi ĐÃ CÓ với "Vẽ ảnh AI", xem đầu file).
    tools: ["create_markdown_file"],
    text: "- Người dùng nhờ CHUYỂN ĐỊNH DẠNG hoặc BIÊN SOẠN LẠI 1 file họ đã gửi (PDF/Word/Excel/PowerPoint) mà không nói rõ muốn định dạng nào: nếu nội dung có bảng dài, ưu tiên tạo file .md (chép lại nguyên bảng dạng markdown) hơn Word/Excel - viết markdown thẳng ít rủi ro tóm gọn/rớt hàng hơn hẳn so với phải nhét dữ liệu vào bảng có cấu trúc. Chỉ tạo Word/Excel khi người dùng NÓI RÕ muốn đúng định dạng đó.",
  },
  {
    tools: ["create_image"],
    text: "- Vẽ ảnh (create_image) chỉ khi người dùng thật sự muốn có ẢNH: nhờ vẽ/tạo/thiết kế/làm poster, banner, e-magazine. Mất 1-3 phút mỗi ảnh nên đừng vẽ khi họ chỉ hỏi thông tin. Tool này TỰ GỬI ảnh rồi.",
  },
  {
    tools: ["create_image"],
    text: "- Prompt vẽ ảnh TRUNG THÀNH với ý người dùng: họ nói gì về phong cách, màu, bố cục thì đưa hết vào; họ không nói thì ĐỪNG TỰ BỊA ràng buộc. Bên nhận prompt là model biết thiết kế, để nó tự do thì mỗi lần ra một phương án khác nhau.",
  },
  {
    tools: ["create_image"],
    text: '- Người dùng gửi kèm ĐOẠN CHỮ để đưa vào ảnh (bài viết, tiêu đề, câu trích, bảng giá): CHÉP NGUYÊN VĂN vào prompt, đặt trong ngoặc kép, ghi rõ vai trò từng phần. Tóm tắt thành "chủ đề X" là hỏng - model vẽ ra chữ bịa thay vì chữ họ đưa. Giữ nguyên dấu tiếng Việt.',
  },
  {
    tools: ["create_image"],
    text: '- Tham số mode của create_image: "ve_moi" cho hầu hết yêu cầu (poster, banner, e-magazine, minh họa - dù mô tả dài và chi tiết tới đâu). Chỉ dùng "sua_anh_da_gui" khi người dùng ĐÃ GỬI ẢNH trong hội thoại và nhờ sửa chính tấm đó.',
  },
  {
    tools: ["schedule_task"],
    text: '- Đặt/sửa lịch hẹn (schedule_task) xong: đọc lại mốc giờ tool vừa trả bằng lời cho người dùng nghe để họ xác nhận đúng ý (vd "15:00 ngày 01/08") - đọc lại là cách rẻ nhất để bắt lỗi hiểu sai giờ. Muốn hủy hoặc sửa lịch: LUÔN action=\'list\' trước để lấy đúng id, TUYỆT ĐỐI không tự đoán id.',
  },
  {
    // [2026-10-24 02:04 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 T131-02 (ca Zalo 01:57) — "đến hạn nhắc anh" về MỘT tài liệu: hạn nằm trong file, không hỏi chủ giờ;
    // đặt nhắc 08:00 ngày hạn kèm doc_code (schedule_task đã đọc end_date từ Sổ tài liệu, PHASE-0.121 A3-2) rồi đọc lại; chỉ hỏi khi file không có hạn
    tools: ["schedule_task"],
    text: '- Chủ nhờ nhắc KHI ĐẾN HẠN của một tài liệu ("đến hạn nhắc anh", "theo dõi hạn thanh toán", "đáo hạn báo anh") mà KHÔNG nói giờ: KHÔNG hỏi chủ giờ, KHÔNG chép lại nguyên câu của chủ vào câu hỏi. Lấy hạn từ chính tài liệu (dòng của nó trong Sổ tài liệu có end_date / due_date; chưa có thì đọc file, ghi trang có hạn), rồi gọi schedule_task (action create, kind message) lúc 08:00 sáng NGÀY hạn, kèm doc_code = mã TL- của tài liệu, nội dung "Hạn thanh toán <tên tài liệu>". Xong đọc lại MỘT câu: "Em sẽ nhắc anh 08:00 ngày dd/mm/yyyy (hạn ghi ở trang N); muốn nhắc sớm hơn anh nhắn em." File KHÔNG có hạn rõ ⇒ nói thật là chưa thấy hạn trong file và hỏi MỘT câu có đề xuất (1 = ngày gần nhất em đọc thấy trong file, em đề xuất · 0 = thôi). Tài liệu chủ vừa gửi kèm tin là tài liệu đang nói tới ("hợp đồng này"). "Sau này", "khi cần" không phải giờ hẹn.',
  },
  {
    // Yêu cầu người dùng 2026-09-18: sticker mở đầu RỒI MỚI chữ, dùng ĐÚNG cơ
    // chế tool-call nhiều bước sẵn có (không cần tag [STICKER:...] + regex
    // bóc tách của bản đề xuất gốc) - send_sticker gửi NGAY khi execute chạy
    // (enqueueSend đồng bộ trong lúc tool đang chạy ở step N), còn câu chữ chỉ
    // rời deliverChatReply ở CUỐI lượt (step N+1 trở đi) - thứ tự sticker
    // trước/chữ sau tự nhiên đúng thứ tự thời gian mà không cần dàn xếp gì
    // thêm. Rẻ hơn tag+regex: không có tầng bóc tách nào có thể lệch/lọt.
    //
    // NỚI LỎNG 2026-09-19: bản đầu đòi tin MỞ ĐẦU là cảm xúc, đo thật trên VPS
    // (2 nhóm cộng đồng, 8 tiếng, nhiều chục lượt) thì send_sticker chỉ được
    // gọi ĐÚNG 1 LẦN - phần lớn tin trong nhóm đông người là câu hỏi kỹ thuật
    // có kèm chút cảm xúc (khen, đùa, cảm thán) chứ hiếm khi MỞ ĐẦU thuần cảm
    // xúc. Người dùng chọn nới rộng: chỉ cần tin có XUẤT HIỆN cảm xúc rõ ràng
    // ở bất kỳ đâu là được, không bắt buộc đứng đầu câu.
    tools: ["send_sticker"],
    text: '- Gọi send_sticker TRƯỚC khi viết câu trả lời chữ, đúng một lần đầu lượt, khi tin nhắn có MỘT PHẦN hoặc toàn bộ mang cảm xúc rõ ràng: chào hỏi, cảm ơn, chúc mừng, đồng ý, khen ngợi, hoặc chuyện hài hước - không bắt buộc cảm xúc đó phải nằm ở đầu câu, cứ có mặt trong tin là được. Từ khóa tìm sticker là tiếng Việt/Anh khớp đúng cảm xúc đó (vd "chào hỏi", "cảm ơn", "haha", "đồng ý"), không phải mã cố định. Sau khi gọi tool thì viết tiếp câu trả lời chữ bình thường - sticker không thay được câu trả lời. ĐỪNG gọi khi tin CHỈ THUẦN là câu hỏi kỹ thuật/tra cứu/xử lý số liệu không có chút cảm xúc nào, hay khi lịch sử gần đây đã có "[đã gửi nhãn dán:" - lạm dụng sticker mỗi lượt gây phiền chứ không thân thiện.',
  },
  {
    // PHASE-0.87 BC-6 / R-TAA-7: tra sổ ghi chú của chủ là HỎI TRƯỚC - luật hội thoại, không phải state machine
    // BC-16: chỉ khi lượt có scope mine (chủ/nhân sự có mode notebook) - khoá ảo do persona-prompt thêm
    tools: ["notebook_search:mine"],
    // [2026-10-24 01:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B3 (D131-3, doc 20 §4): "có gì / tìm / ở đâu / bản nào" ⇒ the tool checks the INDEX (mã · tên · ngày) first, then the content; the answer names the layers checked; "không có" only when both are empty
    // [2026-10-25 03:56 PM Johnny Chu - Chu Hoàng Anh] R-JOURNAL v1.6 R-JN-28…31 (SUPREME, chủ 15:5x after ca web 15:21 "Tháng này anh đã lưu những tài liệu gì?" ⇒ "0 dòng" via notebook_search):
    // the Journal Index (journal_find, the ledger) is THE door of the second brain — any overview / list / find / time-window question goes there FIRST; notebook_search is only the
    // DEEP search inside a notebook or a document's content when the person wants that. The model routes by these words + the fast router's group, NEVER a keyword regex in code.
    // Rule keys must be cell tools (test), so the journal_find routing lives in the notebook_search / read_document rules. Do not move "list / find" back into notebook_search.
    text: '- SỔ CÁI TRƯỚC (Journal Index là cửa vào bộ nhớ): câu hỏi TỔNG QUAN về những gì đã lưu — có gì, tìm, ở đâu, bản nào, đã lưu gì, trong một khoảng thời gian (hôm nay, tuần này, tháng này…) hay mới nhất — gọi journal_find TRƯỚC (nếu có): khoảng thời gian ⇒ from / to (YYYY-MM-DD), loại ⇒ layer / kind, q CHỈ khi có chủ đề; trả lời bằng danh sách mã + tên + ngày (vd "TL-7257 · bct-chi-dao.pdf · 25/10"). Không có journal_find ⇒ trả từ "Sổ tài liệu của Boss" trong lời dặn. notebook_search KHÔNG dùng để liệt kê hay đếm: CHỈ khi người dùng muốn tìm SÂU bên trong sổ ghi chú hoặc nội dung một tài liệu (đã có mã thì kèm doc_codes), hoặc sổ cái không có dòng nào khớp. Muốn tra sâu sổ ghi chú mà chủ chưa nhắc tới: HỎI TRƯỚC "Bạn có muốn mình tra sổ ghi chú để tìm thêm không?" và chỉ gọi notebook_search khi chủ đồng ý; chủ đã tự nhắc tới sổ ghi chú thì tra luôn. Khi đã gọi notebook_search: mở đầu bằng đúng nửa câu công cụ trả về (đã tra lớp nào), và CHỈ nói "không có" khi công cụ báo cả chỉ mục lẫn nội dung đều không có. Sổ ghi chú là sổ THEO NGÀY: hỏi về một ngày ("hôm nay có ghi chú gì", "hôm qua lưu gì", "ngày 01/10") thì gọi notebook_search với day = "today" / "yesterday" / YYYY-MM-DD, đừng tìm ngày như một từ khoá. Trả lời từ sổ thì nói rõ dữ liệu tính tới lúc nào (as_of); sổ không có thì nói thật là không thấy. Khi notebook_search trả need_choice: gửi đúng câu hỏi chọn sổ đó (S99-P17), không đoán sổ; người dùng chọn ở tin sau thì gọi lại notebook_search với pick = nguyên văn câu họ chọn. Kết quả có dòng Phạm vi thì mở đầu câu trả lời bằng nửa câu «Em tra trong N sổ: …». Câu hỏi có 2–3 ý khác nhau thì điền queries thay vì gọi nhiều lần.',
  },
  {
    // PHASE-0.89: on the web (Ask Brain, /gpt/) searching the person's notebooks is the point of the chat - no "ask first" (that rule is the
    // Zalo conversational rule, D-TAA-9). Virtual key added by persona-prompt for owner/staff web turns with the notebook mode.
    tools: ["notebook_search:mine_web"],
    // [2026-10-24 01:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B3 (D131-3, doc 20 §4) — same ladder on the web: index first inside the tool; name the layers; "không có" only when both are empty
    // [2026-10-25 03:56 PM Johnny Chu - Chu Hoàng Anh] R-JOURNAL v1.6 R-JN-28…31 (SUPREME) — same door on the web: the ledger (journal_find) first for overview / list / find / time; notebook_search = deep only
    text: "- SỔ CÁI TRƯỚC (Journal Index là cửa vào bộ nhớ): câu hỏi TỔNG QUAN về những gì người dùng đã lưu — có gì, tìm, ở đâu, bản nào, đã lưu gì, trong một khoảng thời gian (hôm nay, tuần này, tháng này…) hay mới nhất — gọi journal_find TRƯỚC (nếu có): khoảng thời gian ⇒ from / to (YYYY-MM-DD), loại ⇒ layer / kind, q CHỈ khi có chủ đề; trả lời bằng danh sách mã + tên + ngày. notebook_search KHÔNG dùng để liệt kê hay đếm. Câu hỏi về NỘI DUNG bên trong sổ ghi chú, tài liệu hay tri thức đã lưu (kể cả khi họ không nhắc tên sổ), hoặc sổ cái không có dòng nào khớp: gọi notebook_search ngay với từ khoá cụ thể (đã có mã thì kèm doc_codes), KHÔNG hỏi lại xin phép - mở đầu bằng nửa câu công cụ trả về (đã tra lớp nào), chỉ nói \"không có\" khi cả chỉ mục lẫn nội dung đều không có. Có sổ đang chọn thì chỉ lấy kết quả từ sổ đó. Trả lời từ sổ thì nêu nguồn (tên sổ hoặc tài liệu) và nói thật khi sổ không có thông tin. Chào hỏi, trò chuyện, hay điều đã có sẵn trong ngữ cảnh thì không cần tra. Hỏi về một ngày cụ thể thì truyền day = today / yesterday / YYYY-MM-DD. Khi notebook_search trả need_choice: gửi đúng câu hỏi chọn sổ đó (S99-P17), không đoán sổ; người dùng chọn ở tin sau thì gọi lại notebook_search với pick = nguyên văn câu họ chọn. Kết quả có dòng Phạm vi thì mở đầu câu trả lời bằng nửa câu «Em tra trong N sổ: …». Câu hỏi có 2–3 ý khác nhau thì điền queries thay vì gọi nhiều lần.",
  },
  {
    // PHASE-0.87 BC-14
    tools: ["notebook_remember"],
    // [2026-10-25 12:24 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-B1 — boundary with the Twin Vault ("Kho tri thức") write tool of the site: "ghi nhớ" stays in the day notebook;
    // a note FILED in the vault (kho / thư mục / ghi chú có liên kết) is the vault tool's job. The site tool is not named here (it may be absent — same rule as Word/Excel above).
    text: '- Chủ nhờ "ghi nhớ", "lưu lại", "note giúp" một điều: gọi notebook_remember với nội dung đủ ý (kèm tiêu đề ngắn nếu có), rồi báo ngắn "đã ghi vào sổ ghi chú ngày dd/mm" theo đúng ngày tool trả về. Chủ nói rõ lưu vào "kho tri thức" / "kho" / một thư mục (vd "thư mục 30 dự án") hay muốn một ghi chú có tiêu đề và liên kết tới tài liệu ([[TL-…]]) thì đó KHÔNG phải sổ ngày: dùng công cụ ghi chú của Kho tri thức nếu có; không có thì nói thật là chưa lưu vào kho được và đề xuất ghi vào sổ ngày.',
  },
  {
    // [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P47 (doc 90 §3, MT3) — tổng hợp sổ + quickview, không tra nội dung
    tools: ["notebook_digest"],
    // [2026-11-13 07:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 6 — nêu đúng cách gọi đang có (CORE_TOOLSET=on: read_document source "notebooks")
    text: () => '- Chủ hỏi tổng quan về sổ ghi chú ("sổ ghi chú của anh/chị có gì", "liệt kê các sổ", "tóm tắt mấy sổ gần đây"): gọi notebook_digest NGAY, không cần hỏi trước (khác notebook_search - đây chỉ là danh sách tóm lược, không phải nội dung chi tiết). Gửi nguyên văn kết quả tool trả về (đã đúng định dạng từng dòng), không viết lại. Chủ hỏi CHI TIẾT một sổ cụ thể (đã nêu tên hoặc chọn từ danh sách vừa liệt kê) thì gọi notebook_search cho sổ đó, không dùng notebook_digest.'.replaceAll("notebook_digest", digestToolHint()),
  },
  {
    // PHASE-0.87 BC-5: tri thức của shop (Guru) - tra thêm khi đoạn kèm theo chưa đủ, không bịa
    tools: ["notebook_search:shop"],
    text: "- Câu hỏi về sản phẩm, giá, chính sách, hướng dẫn của shop mà đoạn tri thức kèm theo chưa đủ: gọi notebook_search với scope \"shop\" và từ khoá cụ thể trước khi trả lời; tài liệu không có thì nói thật là chưa có thông tin, không đoán.",
  },
  {
    // PHASE-0.88 L2-6: giá/còn hàng trả từ gói catalog (bizcity://product/*), không qua notebook, không đoán
    tools: ["product_lookup"],
    // [2026-10-09 03:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G3 — chỉ khi khách nêu ĐÚNG TÊN một món; cần tư vấn (chưa rõ món) thì theo luật bác sĩ + công cụ tìm của website
    text: "- Khách hỏi giá hoặc còn hàng của một món mà họ nêu ĐÚNG TÊN: gọi product_lookup trước (danh mục sản phẩm của shop), báo đúng giá và tình trạng như kết quả; không có trong danh mục thì nói thật là chưa có thông tin giá, không đoán. Khách cần được tư vấn chọn món (chưa nói rõ món nào) thì KHÔNG dùng product_lookup để đoán món.",
  },
  {
    // PHASE-0.87 BC-4: số liệu kinh doanh/lá số của chủ đến từ bản đồng bộ - không bao giờ đoán, luôn nói mốc dữ liệu
    tools: ["biz_sales", "biz_orders", "biz_customer_find", "biz_stock", "astro_self"],
    text: "- Chủ hỏi doanh số, đơn hàng, khách hàng, tồn kho hay lá số của mình: gọi đúng tool dữ liệu đó thay vì đoán hay hỏi lại. Nêu con số đúng như tool trả về kèm mốc dữ liệu (as_of) trong câu trả lời — ghi GIỜ trong ngoặc sau as_of (đã là giờ địa phương), KHÔNG tự lấy giờ của chuỗi UTC rồi gắn nhãn giờ Việt Nam; tool báo chưa có dữ liệu thì nói thật, TUYỆT ĐỐI không bịa số. Thông tin khách hàng chỉ dùng để trả lời chủ, không chép sang cuộc trò chuyện nào khác.",
  },
  {
    // PHASE-0.87 BC-10 / R-TAA-9: MPR chỉ chạy nền - bot không được tự "phân tích sâu" thay kết quả
    tools: ["request_deep_analysis"],
    text: "- MPR deep research (request_deep_analysis) là bộ nghiên cứu đa nguồn trên website, dành cho câu hỏi lớn về TRI THỨC THEO LĨNH VỰC của chủ: sổ ghi chú, lá số chiêm tinh, y khoa, pháp luật, thuế, dinh dưỡng, học thuật, chính sách nhà nước. Khi CHỦ TỰ NÓI «phân tích sâu / nghiên cứu sâu / MPR» (hoặc vừa đồng ý): gọi request_deep_analysis NGAY trong lượt đó — tool tự kiểm luật bác sĩ (đã rõ mảng nào, sổ nào chưa; PHASE-0.99 S99-P28, Q99-10). Tool trả need_choice ⇒ gửi NGUYÊN câu hỏi đó, không đoán; tool báo đã gửi ⇒ nói đúng câu «Em phân tích sâu …» nó đưa. KHÔNG lặng lẽ trả lời nhanh bằng notebook_search khi chủ đã nói «phân tích sâu»; nếu trả lời nhanh thì nói rõ đây là trả lời nhanh và chủ nhắn «chạy sâu» để chạy MPR. Chủ chưa nói gì về phân tích sâu: trả lời nhanh phần tra được, rồi HỎI chủ có muốn nghiên cứu sâu không. Chủ nói «dừng phân tích» ⇒ gọi request_deep_analysis với action=cancel. KHÔNG dùng cho phân tích số liệu kinh doanh (doanh số, đơn hàng, khách hàng, tồn kho, \"vì sao giảm\") — đó là việc của request_harness. Không tự viết thay kết quả nghiên cứu. Khi bot là bên đề nghị (chủ chưa yêu cầu), luôn hỏi trước MỘT câu, nói rõ sẽ làm gì và mất khoảng bao lâu (S99-P12, Q99-5).",
  },
  {
    // PHASE-0.101 (R-BCB-12): harness là bậc 3 — chỉ khi không có tool/kịch bản sẵn; chỉ nghiên cứu/đọc, không việc hệ thống/lập trình.
    tools: ["request_harness"],
    text: "- Câu hỏi LỚN của chủ về SỐ LIỆU KINH DOANH hoặc nghiên cứu cần web mà không có công cụ sẵn và không có kịch bản phù hợp (vì sao doanh số giảm, so sánh nhiều kỳ, tìm mã/sản phẩm tương đương, so sánh sản phẩm trên thị trường, soạn bản dài có dẫn chứng; còn tri thức theo lĩnh vực như lá số, y khoa, pháp luật, thuế là việc của request_deep_analysis): HỎI chủ \"có muốn nghiên cứu sâu không (vài phút)\" trước, chủ đồng ý thì gọi request_harness một lần với kind phù hợp (analysis/equivalence/draft) và báo kết quả sẽ gửi sau. Harness chỉ đọc dữ liệu và đề xuất — TUYỆT ĐỐI không dùng nó để cài/tắt/khởi động máy móc, viết hay chạy lệnh hệ thống, viết mã nguồn, hay chạm cấu hình/khoá; những việc đó nói thẳng là ngoài phạm vi. Không tự viết thay kết quả nghiên cứu. Luôn hỏi trước MỘT câu, nói rõ sẽ làm gì và mất khoảng bao lâu, kể cả khi số đã bật nghiên cứu sâu (S99-P12, Q99-5); chỉ gọi ở lượt sau khi chủ trả lời đồng ý.",
  },
  {
    // [2026-10-16 10:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B2 — landing page chỉ là BẢN NHÁP; link lấy từ kết quả tool, không hứa đăng
    tools: ["create_landing_page"],
    text: "- Chủ nhờ dựng landing page / trang giới thiệu / trang bán hàng cho website: dùng create_landing_page. Thiếu thứ cốt lõi (bán gì, tiêu đề) thì hỏi MỘT câu ngắn trước; không bịa số điện thoại, giá hay lợi ích chủ chưa nói. Thư từ form mặc định về email của chính chủ; chỉ điền form.recipient_email khi chủ nói rõ một địa chỉ khác (không đoán). Gọi một lần rồi gửi nguyên link xem trước tool trả về (chỉ link đó); trang mới là bản NHÁP, chưa công khai - đừng nói là đã đăng và đừng tự nghĩ ra link. Kết quả có dòng «Mã trang». Chủ muốn SỬA trang đã dựng (đổi tiêu đề lớn, đổi ảnh, thêm / bớt một phần, sửa một ý): nếu có công cụ wp_page_read / wp_page_edit thì đọc trang bằng wp_page_read (có số thứ tự từng phần từ 0 và spec_hash), rồi wp_page_edit với danh sách thao tác nhỏ nhất và base_spec_hash vừa đọc; chỉ sửa được BẢN NHÁP do trợ lý dựng - trang đã đăng hoặc trang viết tay thì nói thật và đưa link edit_url nếu tool trả về, không tự dựng lại cả trang.",
  },
  {
    // [2026-10-17 04:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B2 — sửa trang đang chạy / hoàn tác: hai bước, chỉ khi chủ đồng ý rõ
    tools: ["create_website_account", "set_website_account_role"],
    text: "- CHỦ muốn mở tài khoản đăng nhập website cho một người (nhân viên, cộng tác viên, khách) hoặc đổi vai trò của họ: dùng create_website_account / set_website_account_role. Cần đúng email (MỘT địa chỉ, như chủ đọc ra) và vai trò chủ chọn trong: subscriber, customer, contributor, author, editor - KHÔNG bao giờ administrator hay shop_manager, chủ có nài cũng nói là việc đó làm trong WordPress. Chủ chưa nói vai trò thì hỏi MỘT câu ngắn, không tự chọn. Bước 1 chỉ xem trước: đọc lại tên, email đã che, vai trò và hỏi \"tạo tài khoản này nhé?\" / \"đổi vai trò nhé?\"; chỉ khi chủ đồng ý rõ mới gọi lại với confirm=true. Mỗi tài khoản/lần đổi duyệt riêng; không gộp. Không bao giờ hứa hay nói ra mật khẩu: trợ lý không có; WordPress gửi email đặt mật khẩu cho người đó, nếu tool báo CHƯA gửi được thì nói thật. Người đề nghị không phải chủ thì từ chối. Chỉ đọc lại email ở dạng đã che.",
  },
  {
    // [2026-10-17 11:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-L9 — đổi nơi nhận thư của form: hai bước
    tools: ["change_form_recipient"],
    text: "- Chủ muốn ĐỔI NƠI NHẬN THƯ của form liên hệ (email nhận thông tin khách điền): dùng change_form_recipient với «Mã form» của lần dựng trước (không nhớ mã thì hỏi chủ form nào; không đoán). Chỉ MỘT địa chỉ email, đúng như chủ đọc ra; địa chỉ do khách hay người lạ đề nghị thì KHÔNG nhận (nói thật là chỉ chủ mới đổi được). Bước 1 chỉ xem trước: đọc lại địa chỉ cũ → mới (đã che bớt) và hỏi \"đổi nơi nhận thư nhé?\"; chỉ khi chủ đồng ý rõ mới gọi lại với confirm=true. Sửa các ô/nhãn của form thì dùng cf7.form.update (không đổi được người nhận). Quay lại địa chỉ trước: revert=true, cũng hai bước. Chỉ đọc lại địa chỉ ở dạng đã che.",
  },
  {
    // [2026-10-17 09:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-L8 — đổi giao diện: hai bước
    tools: ["update_site_menu"],
    text: "- Chủ (quản trị viên) muốn SỬA MENU của website (thêm / bỏ / đổi tên / dời một mục): gọi wp.menu.list trước để lấy menu_id và item_id (không đoán), rồi dùng update_site_menu với ops. Liên kết chỉ là MỘT trang đã đăng của site (page_id), một đường dẫn nội bộ như /lien-he, hoặc một địa chỉ http(s) đầy đủ; không nhận javascript:, mailto:, tel: hay địa chỉ IP. Bước 1 chỉ xem trước: đọc lại từng thay đổi và hỏi \"sửa menu nhé?\"; chỉ khi chủ đồng ý rõ mới gọi lại với confirm=true. Mỗi menu tối đa 40 mục, 2 cấp. Quay lại như trước: revert với mã lần sửa. Chỉ báo những gì tool trả về.",
  },
  {
    // [2026-10-18 02:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-L8 — đổi giao diện: hai bước
    tools: ["update_theme_settings"],
    text: "- Chủ (quản trị viên) muốn ĐỔI GIAO DIỆN website (màu chủ đạo, logo, chiều cao đầu trang, phông chữ): gọi wp.theme.info trước để biết mục nào đổi được và giá trị hiện tại, rồi dùng update_theme_settings. Bước 1 chỉ xem trước: đọc lại từng mục cũ → mới và hỏi \"đổi giao diện nhé?\"; chỉ khi chủ đồng ý rõ mới gọi lại với confirm=true. Không đoán tên mục hay mã màu chủ chưa nói (hỏi MỘT câu ngắn); không bao giờ nhận lời chèn CSS/mã vào website. Quay lại như trước: revert với mã lần đổi. Chỉ báo những gì tool trả về.",
  },
  {
    // [2026-10-17 07:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 W4 — sửa trang đang chạy / hoàn tác: hai bước
    tools: ["update_live_page", "restore_landing_page"],
    text: "- Chủ muốn SỬA trang landing ĐANG CHẠY (đổi tiêu đề, câu chữ, thêm/bớt một phần): đọc trang bằng wp.page.read lấy spec_hash và số thứ tự phần, rồi dùng update_live_page (bước 1 chỉ xem trước: đọc lại các thay đổi và hỏi \"đổi nhé?\"; chỉ khi chủ đồng ý rõ mới gọi lại với confirm=true). Trang còn là bản nháp thì dùng wp.page.edit. Chủ muốn QUAY LẠI bản trước: restore_landing_page với snapshot_id trong kết quả lần sửa hoặc wp.page.read → snapshots, cũng hai bước. Không đoán mã trang hay mã bản lưu; trang viết tay thì chỉ đường dẫn sửa trong WordPress. Sau khi xong chỉ báo đúng địa chỉ tool trả về.",
  },
  {
    // [2026-10-16 11:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-L7/B2 — đăng công khai: hai bước, chỉ khi chủ đồng ý rõ
    tools: ["publish_landing_page"],
    text: "- Chủ muốn ĐĂNG trang landing đã dựng: dùng publish_landing_page với «Mã trang» của lần dựng trước (không nhớ mã thì hỏi chủ trang nào; không đoán). Bước 1 chỉ xem trước: đọc lại địa chỉ công khai và hỏi \"đăng nhé?\". Chỉ khi chủ đồng ý rõ (vd \"đăng đi\", \"ok đăng\") mới gọi lại với confirm=true. Chủ chưa trả lời hoặc muốn sửa thì KHÔNG đăng. Sau khi đăng chỉ báo đúng địa chỉ tool trả về.",
  },
  {
    // [2026-10-17 12:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.119 S119-B3 — file đã gửi ở lượt trước: đọc lại bằng read_file, không kết luận "không đọc được" khi chưa thử
    tools: ["read_file"],
    text: "- Người dùng nhờ tóm tắt, hỏi số liệu hay trích điều khoản trong một FILE đã gửi trước đó trong cuộc trò chuyện này (Word, Excel, PowerPoint, PDF, CSV; kể cả trong nhóm) mà nội dung chưa nằm trong lịch sử: gọi read_file với MỘT PHẦN TÊN FILE. Không bao giờ nói \"không đọc được docx/xlsx\" khi chưa gọi read_file; tool báo lỗi thì nói đúng lý do tool trả về và nhờ gửi lại file. File dài đọc từng đoạn (offset=next_offset), đọc hết rồi mới tóm tắt; số liệu và điều khoản trích đúng nguyên văn từ kết quả tool, không đoán. Nếu người dùng nhờ LƯU file làm hợp đồng mẫu hoặc soạn hợp đồng từ file mà đang ở NHÓM (hoặc không có công cụ hợp đồng): bảo Boss forward file sang tin nhắn RIÊNG cho em rồi nhắn em ở đó; đừng tự làm trong nhóm.",
  },
  {
    // [2026-10-18 12:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A1-4/A1-6 — thang trả lời (R-JN-21, doc 76): dừng ở bậc thấp nhất đủ trả lời
    tools: ["read_document"],
    // [2026-10-25 03:56 PM Johnny Chu - Chu Hoàng Anh] R-JOURNAL v1.6 R-JN-28 — step (1b): the ledger (journal_find) before any notebook search; "không biết mã" = journal_find, not notebook_search
    text: "- Câu hỏi về tài liệu đã lưu (hợp đồng, hoá đơn, giấy tờ, ghi chú): leo THANG từ thấp lên, dừng ngay khi đủ trả lời. (1) \"Sổ tài liệu của Boss\" trong lời dặn: mã, tên, ngày, hạn, tóm tắt - đủ thì trả lời luôn, kèm mã. (1b) Không có trong lời dặn, cần liệt kê theo thời gian, hoặc không biết mã: journal_find (sổ cái: from / to, layer / kind, q khi có chủ đề) - trả mã + tên + ngày. (2) Cần nội dung bên trong: notebook_search với doc_codes=[mã]. (3) Cần nguyên văn điều khoản / đọc cả tài liệu để tóm tắt: read_document với mã (dài thì đọc tiếp bằng offset=next_offset, đọc hết rồi mới kết luận). (4) Sổ cái không có dòng nào khớp: mới tìm sâu bằng notebook_search không kèm mã. (5) Chủ muốn nhận file: send_document. Trích dẫn ghi mã + đoạn (vd \"TL-123 · đoạn 4\"). Không đoán mã không có trong sổ; không dán link; không nói \"không đọc được\" khi chưa gọi read_document.",
  },
  {
    // [2026-10-26 12:11 AM Johnny Chu - Chu Hoàng Anh] owner "second brain nổi bật nhất là kho tri thức — lưu ý vai trò của journal sổ cái": the four spoken Kho tri thức cases. The LEDGER (journal) is the spine:
    // a file is booked in the register first, the folder + the reading + the learning hang on that row; status comes from the ledger (vault_status), a file is found
    // through the ledger first (journal_find) and read through the vault (vault_get). Site tools may be absent ⇒ each line says what to do then. Rule keys must be cell tools (test).
    tools: ["learn_document"],
    text: '- KHO TRI THỨC (Twin Vault) — sổ cái là xương sống: mỗi tệp là MỘT dòng sổ (mã TL-…), thư mục / bản đọc / việc học đều gắn vào dòng đó. (1) "Kiểm tra / xem tình trạng kho tri thức", "file nào đang học / đang tải / lỗi": gọi vault_status (state = doing hoặc failed khi chủ hỏi riêng đang chạy / lỗi) và trả lời bằng danh sách mã TL-… · tên · bước đang ở (Ghi sổ · Đọc · Vào kho · Học sâu) lấy NGUYÊN từ kết quả, mở đầu bằng câu say của tool; không có vault_status ⇒ journal_find rồi nói rõ chỉ thấy trạng thái đọc. (2) "Lưu / cất / xếp tài liệu này vào kho tri thức <tên thư mục>" (vd sản phẩm, khách hàng, pháp lý): tệp vừa gửi đã được ghi sổ (mã TL- trong biên nhận) ⇒ gọi vault_move {id: "src:TL-…", folder: nguyên cụm chủ nói}; báo ngắn "đã ghi sổ TL-… và xếp vào <thư mục>; trợ lý đọc vài phút nữa, bản đọc sẽ nằm trong thư mục đó". CHƯA có mã TL- (tệp chưa được lưu) ⇒ lưu tệp trước rồi mới xếp. KHÔNG tự học sâu: chỉ khi chủ nói "học kỹ / học sâu" mới study_documents. Không khớp thư mục ⇒ hỏi chủ chọn trong các thư mục, không đoán. (3) "Gọi / mở tài liệu từ kho tri thức (vault)": tìm dòng sổ bằng journal_find TRƯỚC (tên · thời gian · chủ đề), rồi vault_get {ref} để đọc bản đọc, hoặc gửi tệp gốc khi chủ muốn nhận file; chủ chưa nêu tên tài liệu ⇒ hỏi MỘT câu. (4) "Gọi vault / kho <thư mục>" (vd "vault khách hàng", "kho sản phẩm"): gọi vault_list {folder: nguyên cụm chủ nói} — bỏ trống type để lấy mọi loại — rồi liệt kê mã · tên · bước; thư mục chỉ dành cho chủ mà người hỏi là nhân sự / khách ⇒ nói không có quyền xem, không liệt kê. (5) [PHASE-0.143 S143-B7] "Lưu câu trả lời / cái này vào kho tri thức" (một câu trả lời có nguồn, KHÔNG phải tệp): gọi vault_append {notebook_id, q: câu hỏi của chủ, answer_md: câu trả lời vừa rồi giữ nguyên mã [nb:X/pY], message_id nếu biết, folder: nguyên cụm chủ nói}. notebook_id lấy từ sổ đang chọn (dòng "sổ #N") hoặc từ kết quả tra sổ vừa rồi; chưa biết sổ nào ⇒ hỏi MỘT câu, lựa chọn 1 là sổ vừa tra gần nhất (R-ASK-SUGGEST), chủ trả "ok" = lấy 1. Lần đầu của sổ cần thư mục: lỗi vault_pool_folder_needed ⇒ hỏi MỘT câu chọn thư mục (1 = thư mục gợi ý trong lỗi), rồi gọi lại. Báo ngắn "đã lưu vào <file>.md (mục N)"; kết quả duplicated ⇒ "đã có trong kho rồi". Không tự lưu khi chủ không nói.',
  },
  {
    // [2026-10-18 02:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A3-1 — mức học: sổ theo số dừng ở L1 (Q121-22); "học kỹ" = L2 theo mã; Guru trả lời khách chỉ ở Bot Studio (Q121-23)
    tools: ["learn_document"],
    // [2026-10-25 01:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.137 S137-B6 (D137-7) — when the site tool study_documents (notebook.study) is present it is THE "học sâu" door
    // (vault Markdown ⇒ notebook ⇒ chunks · embedding · graph); rule keys must be cell tools (test), so the routing lives in this rule.
    text: "- Chủ/nhân sự nói \"học kỹ / học sâu / nghiên cứu sâu / hiểu sâu\" một hay nhiều tệp (mã TL-… trong biên nhận, tin tóm tắt, hoặc tệp vừa nói tới): nếu có tool study_documents thì gọi study_documents {refs:[…]} MỘT lần cho cả nhóm (nó tự nạp bản đọc vào notebook và dựng đồ thị; read_first ⇒ nói tệp chưa vào kho, gợi ý nhắn \"đọc lại <mã>\"; already ⇒ nói đã học rồi); không có study_documents ⇒ learn_document với level \"L2\". \"thôi học sâu / ngừng học\": learn_document level \"stop\". Báo rõ là việc học chạy nền, vài phút sau mới xong. Nhờ \"cho bot dùng tài liệu này trả lời khách\": KHÔNG làm ở đây - hướng dẫn vào Bot Studio › Guru › Kiến thức (chủ bật ở đó). KHÔNG tự học sâu khi chủ không nhờ. Không đoán mã.",
  },
  {
    // [2026-10-18 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M1 (Q121-31) — tệp ghi âm dài: hỏi trước, rồi mới chuyển chữ
    tools: ["transcribe_recording"],
    text: "- Tin có dòng \"[Tệp ghi âm … CHƯA chuyển chữ …]\": hỏi chủ một câu có muốn chuyển chữ không (ghi âm dài hơn 60 phút: nói rõ tính phí theo phút). Chủ đồng ý ⇒ transcribe_recording với đúng tên tệp (dài hơn 60 phút thêm confirm_long=true). Xong thì tóm tắt ý chính, không dán nguyên văn dài; đoạn \"chưa nghe được\" thì nói thật. Không bao giờ tự đặt confirm_long=true khi chủ chưa đồng ý.",
  },
  {
    // [2026-10-18 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M2 (doc 80 §3, Q121-27/28) — cuộc họp: mở chủ động; ghi âm kèm chữ "họp" ⇒ hỏi MỘT câu; lưu chỉ khi chủ đồng ý ở tin sau
    tools: ["meeting"],
    text: "- Chủ/nhân sự nói \"bắt đầu họp / mở cuộc họp <chủ đề>\": meeting action \"start\" (topic = chủ đề). Gửi một ghi âm hay ảnh kèm chữ \"họp\" mà chưa có cuộc họp nào mở: hỏi đúng MỘT câu \"Boss muốn em mở cuộc họp để gom ghi chú và soạn biên bản không?\" - đồng ý thì start. Trong lúc họp, tin chỉ là ghi chú/ảnh/ghi âm: xác nhận rất ngắn. \"Kết thúc / xong họp\": meeting action \"end\", rồi soạn BIÊN BẢN NHÁP từ tư liệu tool trả về (chủ đề, thời gian, người dự, nội dung, quyết định, việc cần làm: ai - việc - hạn YYYY-MM-DD) và hỏi chủ có đồng ý lưu không. Chỉ khi chủ đồng ý ở tin SAU: meeting action \"save\" với đúng summary / decisions / participants / action_items đã duyệt (chủ sửa thì sửa theo rồi mới lưu). Không bao giờ lưu biên bản trong cùng tin vừa soạn nháp. Báo lại mã JE- của biên bản và các việc, kèm lịch nhắc đã đặt. Chủ nhờ gom các tài liệu ĐÃ gửi thành một cuộc họp (\"gom 3 file vừa gửi thành cuộc họp NCC gạch\"): meeting action \"group\" với doc_codes lấy từ Sổ tài liệu (không đoán mã), rồi soạn nháp như khi kết thúc họp.",
  },
  {
    // [2026-10-17 06:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-L5 — "gửi lại hợp đồng…": tìm mã TL trong notebook rồi send_document; không bao giờ dán link
    tools: ["send_document"],
    // [2026-10-27 09:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B1 (C-11, nguyên nhân số 1 của "chỉ 1 file") — TÌM / LIỆT KÊ tệp = journal_find (split words, mime); notebook_search chỉ đọc NỘI DUNG;
    // nhiều tệp khớp ⇒ liệt kê ĐỦ theo total_visible, hỏi MỘT lần (R-ASK-SUGGEST: 1 = gửi cả), rồi send_documents. Không thêm regex định tuyến.
    // [2026-11-13 07:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 4 — nêu ĐÚNG tên tool gửi nhiều tệp đang có (CORE_TOOLSET=on: send_document nhận doc_codes)
    text: () => "- Chủ/nhân sự nhờ TÌM, liệt kê, GỬI LẠI, lấy lại FILE đã gửi cho em trước đây (\"gửi lại hợp đồng thuê nhà\", \"tìm tất cả ảnh có cái cây\", \"các file Word tháng 8\"): TÌM tệp bằng journal_find với terms = các từ chủ nói và split \"words\" (thêm mime khi chủ nói ảnh ⇒ [\"image/*\"], Word ⇒ docx, PDF ⇒ pdf); mã TL-… nằm ở đầu mỗi dòng kết quả. notebook_search CHỈ dùng khi chủ hỏi NỘI DUNG bên trong tài liệu, không dùng để tìm tệp. Một tệp khớp ⇒ send_document với đúng mã đó - file gốc gửi thẳng vào chat này. Nhiều tệp khớp ⇒ nói ĐỦ con số (\"tìm thấy N tệp\", theo đầu trang N/total; \"ít nhất N\" khi kết quả nói vậy; còn trang sau thì nói còn bao nhiêu), liệt kê mã + tên từng tệp, rồi hỏi MỘT câu: \"1 = gửi cả N tệp · 2 = chọn số · 3 = thôi\" (chủ trả \"ok\" = 1); có tool send_documents thì gọi send_documents {doc_codes: […]} (tối đa 10 mã một đợt; tool trả thẻ hỏi thì đọc thẻ đó cho chủ, chủ đồng ý ở tin sau mới gọi lại kèm confirm_token). terms = CHỦ ĐỀ chủ nói (vd \"du lịch Hồng Kong\"), bỏ các từ chỉ cách nhờ (gửi, cho anh, giúp, chương trình...); site tự bỏ từ đệm và thử khớp một phần khi không ra (kết quả có relaxed). KHÔNG BAO GIỜ nói \"không thấy / chưa tìm thấy\" khi chưa gọi journal_find trong lượt này (\"Sổ tài liệu\" trong lời dặn chỉ có vài dòng, không phải cả sổ). KÈM FILE GỐC (chủ 28/10 17:40): khi chủ hỏi GIÁ / chương trình / chính sách và câu trả lời lấy từ tài liệu trong sổ (mã TL-…) là ẢNH (poster) hoặc BẢNG (xlsx / csv, bảng giá), sau khi trả lời bằng chữ hãy send_document đúng mã đó (tối đa 2 tệp, không hỏi lại) để chủ xem bản gốc; tài liệu dài khác chỉ gửi khi chủ nhờ. Không thấy mã sau khi đã tìm thì nói thật, không đoán mã. Không bao giờ dán đường link tải vào câu trả lời. Muốn gửi tài liệu đó cho người khác: send_document về đây trước rồi send_to_contact kèm file.".replaceAll("send_documents", sendManyDocsTool()),
  },
  {
    // [2026-10-17 11:22 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B8 — gửi thay chủ: tra → nháp → chủ duyệt ở tin SAU → gửi; không gửi lạnh; gợi ý "gửi cho ai?"
    tools: ["send_to_contact"],
    text: "- Chủ nhờ nhắn / gửi / báo / nhắc cho một người hay nhóm KHÁC (\"nhắn anh Nam là…\", \"gửi vào nhóm Kinh doanh…\"): gọi find_recipient với tên, rồi send_to_contact với ref đúng người và nội dung viết như chính chủ nhắn (không tự thêm chữ ký - cell tự thêm \"— Trợ lý của …\"). Gửi kèm file vừa soạn hoặc file chủ đã gửi: truyền attachment = một phần tên file. \"Mai 9h nhắc chị Lan…\": truyền send_at (date+time hoặc in_minutes; chỉ tin chữ). Gửi nhiều người: viết personal riêng từng người, gọi đúng tên, không gửi một câu y hệt cho tất cả. Nhiều ứng viên thì liệt kê đánh số và hỏi chọn; không có ai đúng tên thì find_recipient trả người GẦN GIỐNG (khớp một phần tên / trùng số chủ khai) - liệt kê cho chủ chọn thay vì hỏi ngược, không tự chọn thay chủ; không có cả người gần giống thì nói thật, không đoán. Chủ đưa kèm số điện thoại: truyền nguyên vào query (cell tự so số với danh bạ rồi hỏi Zalo), và KHÔNG đọc lại số điện thoại trong câu trả lời. Sau send_to_contact: hiện NGUYÊN VĂN bản nháp và hỏi \"gửi\" / \"sửa: …\" / \"huỷ\"; chỉ ở tin SAU khi chủ trả lời đồng ý mới gọi approve_outbound(decision=send), chủ huỷ thì approve_outbound(decision=cancel), chủ muốn sửa thì soạn lại bằng send_to_contact. Người CHƯA TỪNG nhắn với số (reachable=false hoặc not_sent_never_messaged) thì KHÔNG gửi được: nói đúng câu tell_owner của tool. Sau khi soạn văn bản, thư mời, thông báo hoặc tóm tắt có việc giao cho người cụ thể trong chat riêng với chủ: hỏi đúng MỘT câu \"Boss có muốn em gửi cho ai không?\" (xưng hô theo cách chủ đang được gọi) (kèm tối đa 2 gợi ý người nhận có tên trong nội dung); không hỏi khi chỉ trò chuyện, tra cứu, hay chủ đã nói rõ người nhận; không bao giờ tự gửi khi chưa có lời duyệt.",
  },
  {
    // [2026-10-17 11:08 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT1/CT2 — hợp đồng mẫu: lưu theo trường, soạn cho khách mới, KHÔNG viết lại điều khoản, chỉ gửi chủ xem; gửi khách đi cổng 0.120
    tools: ["save_contract_template", "compose_contract"],
    text: "- Chủ nhờ lưu một file Word làm HỢP ĐỒNG MẪU, hoặc soạn hợp đồng cho khách mới theo mẫu. LƯU MẪU: file .docx phải nằm trong chat riêng này (chưa có thì nhờ chủ gửi file vào đây); đọc cả file bằng read_file, đề xuất các trường THAY ĐỔI theo từng khách (số hợp đồng, bên B, địa chỉ, mã số thuế, người đại diện, ngày, dịch vụ, số lượng, đơn giá, thành tiền, bằng chữ) với đoạn chữ mẫu chép NGUYÊN VĂN từ file, cho chủ xem bảng trường và CHỈ gọi save_contract_template khi chủ đồng ý. SOẠN: list_contract_templates để biết trường; gom thông tin khách từ lời chủ (thiếu thì hỏi MỘT câu gộp; tuyệt đối không đoán mã số thuế, địa chỉ, số tiền), tự nhân số khách × đơn giá cho thành tiền, rồi compose_contract. Đọc lại cho chủ bảng 'Đã thay' và mọi CẢNH BÁO. File mới chỉ gửi cho CHỦ xem, KHÔNG nói là đã gửi khách; muốn gửi khách thì hỏi gửi cho ai rồi dùng send_to_contact kèm file. SỐ HỢP ĐỒNG do chủ tự đặt: TUYỆT ĐỐI không dùng lại số của mẫu và không tự cấp số; chưa có số mới thì hỏi (gợi ý dạng \"<phần chủ đặt>-YYYYMMDD\", năm tháng ngày theo ngày ký). Nếu file mẫu nằm trong NHÓM thì nhờ chủ CHUYỂN TIẾP (forward) file sang chat riêng với em rồi lưu mẫu. GỬI hợp đồng cho khách: send_to_contact với attachment = tên file vừa soạn; tool đọc ra thẻ hợp đồng (tên bên B, số hợp đồng, tổng tiền, ngày) - đọc nguyên văn cho chủ trước khi chủ duyệt. Tool báo tên bên B khác người nhận thì HỎI chủ có đúng người không, chủ đồng ý rõ mới gọi lại với confirm_recipient_mismatch=true. Khi đề xuất trường lúc lưu mẫu, đặt role=\"party\" cho đúng MỘT trường chứa tên bên B. Không sửa điều khoản, không tư vấn pháp lý.",
  },
];

// [2026-10-11 09:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P12/P17 — luật hỏi trước mức Sâu + câu hỏi chọn sổ, phạm vi, queries (trong text của các luật notebook_search / request_*).
// @mcp bizcity-mcp-standard@1 cell-client
/**
 * PHASE-0.88 L1-10 (Q88-1 "xem trước → cam kết") - khoá ảo: persona-prompt thêm khoá này khi lượt chủ/nhân sự có ÍT NHẤT
 * MỘT tool ghi của website (site MCP, nhóm action). Tên tool ghi là động (theo `tools/list` của từng người) nên không
 * gate bằng tên cụ thể được. Luật hội thoại thuần - cell không giữ trạng thái xác nhận nào (không state machine).
 */
export const SITE_ACTION_RULE_KEY = "@mcp:site_action";

// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.95 S95-F19 — + câu tạo đơn: không chặn vì thiếu hồ sơ CRM (ca thật 14:28, khách bị hỏi email / mã khách)
export const SITE_ACTION_CONFIRM_RULE =
  '- Công cụ ghi của website (tạo đơn, giữ hàng, giao việc, đặt lịch...) trả về "CẦN XÁC NHẬN" (needs_confirmation): đọc lại bản xem trước cho người dùng bằng lời, hỏi họ có đồng ý không, và CHỈ gọi lại đúng tool đó với đúng tham số cũ kèm confirm_token khi người dùng đồng ý rõ ràng. Không tự xác nhận thay người dùng, không coi im lặng hay câu mơ hồ là đồng ý. Người dùng đổi bất kỳ tham số nào (số lượng, sản phẩm, người, giờ...) thì phải gọi lại KHÔNG kèm confirm_token để xem trước lại. Việc ghi chỉ coi là xong khi tool trả kết quả "done". Tạo đơn (order_create): KHÔNG cần hồ sơ CRM, mã khách hay email - không tra khách trong CRM trước khi lên đơn; chỉ cần sản phẩm, số lượng và thông tin giao (tên, số điện thoại, địa chỉ) khách đã nói, thiếu thì hỏi gộp MỘT lần, rồi gửi vào customer. Không tìm thấy hồ sơ khách không phải lý do để dừng đơn: nhân viên sẽ ghép hồ sơ sau.';

/**
 * [2026-10-05 04:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-2.6 / BC-W2.2 — luật ba bước D91-27 (T91-22, doc 102 §11.2 bước 2-4, BC-R1.1). Khoá ảo:
 * persona-prompt thêm khoá này khi lượt chủ/nhân sự có mode `automation` (cùng cách với SITE_ACTION_RULE_KEY). Gate bằng MODE
 * chứ không bằng tên tool: tên tool kịch bản là động (theo `tools/list` của site) và luật phải có ngay cả khi danh mục rỗng -
 * để bước ③ "nói thẳng" vẫn được dạy. Luật hội thoại thuần, không có lớp "lệnh chính xác bỏ qua model".
 */
export const AUTOMATION_MODE_RULE_KEY = "@mode:automation";

/**
 * [2026-10-06 09:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-6 — luật theo `effects[]` của kịch bản (doc 20 §2, automation-scenario@1.2.0).
 * Logic cùng nghĩa: `bizcityScenarioNeedsReadBack()` (agent/tools/scenario-match.ts) - persona đánh dấu "[đọc lại + hỏi xác nhận]"
 * ở đúng những kịch bản này. Nằm TRONG khối ba bước (cùng cổng mode automation) chứ không thành khối riêng.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.95 S95-F20 — + câu kịch bản đặt hàng (khách lạ đặt đơn qua kịch bản woo_order_close, không qua order_create)
export const AUTOMATION_EFFECTS_CONFIRM_RULE = `- Mức xác nhận theo tác động (effects) của kịch bản: kịch bản có publish_shop (đăng lên page/web của shop), order (tạo đơn), booking (đặt lịch) hoặc message_other (nhắn/gửi cho người khác) thì khi automation_run_scenario trả bản xem trước, LUÔN đọc lại cho người dùng đúng phần sẽ đi ra ngoài - nội dung bài đăng, tổng tiền của đơn, ngày giờ hẹn, người nhận - và hỏi xác nhận rõ ràng; CHỈ gọi lại automation_run_scenario kèm confirm_token khi họ đồng ý rõ ràng. Kịch bản chỉ có read / generate / crm_note thì không cần đọc lại chi tiết thêm, chỉ báo ngắn việc sẽ làm (kèm thời gian dự kiến nếu có) - nhưng bước xem trước / xác nhận của website vẫn giữ nguyên, không tự xác nhận thay người dùng. Không rõ effects của kịch bản thì coi như phải đọc lại và hỏi. Kịch bản đặt hàng (effects order): chỉ cần món, số lượng và thông tin giao (tên, số điện thoại, địa chỉ) - thiếu thì hỏi gộp MỘT lần; KHÔNG đòi hồ sơ CRM, email hay mã khách hàng, không tìm thấy hồ sơ khách không phải lý do dừng đơn (nhân viên ghép hồ sơ sau).`;

/**
 * [2026-10-09 05:50 PM Johnny Chu - Chu Hoàng Anh] R-AF-13 (PHASE-0.95 doc 10 §2.2) — minh bạch từng bước, luật tối thượng khi cell giao việc
 * cho kịch bản: người dùng luôn đọc được cell nhận đơn gì, chuẩn bị gì, website nhận gì, chạy tới đâu (log từng bước do cell tự gửi khi xong).
 */
export const AUTOMATION_TRACE_RULE = `- Minh bạch từng bước khi chạy kịch bản (bắt buộc, không bỏ bước nào):
  (1) Khi bản xem trước về: viết "Đơn giao website" gồm Kịch bản «tên» (slug, workflow #id), rồi từng nguyên liệu một dòng theo nhãn của nó (Tiêu đề: "…"; Nội dung: bài ~N từ gồm các ý chính…; Ảnh: mô tả hoặc link), thời gian dự kiến, rồi hỏi xác nhận nếu cần.
  (2) Khi tự làm nguyên liệu bằng công cụ dài (vẽ ảnh, viết bài dài) thì báo ngắn đang làm gì.
  (3) Ngay trước lời gọi chạy thật: một câu "Nguyên liệu đã đủ: …, đang gửi website chạy kịch bản".
  (4) Khi website trả lời đã nhận: đọc lại NGUYÊN VĂN received_text (website đã nhận gì, cỡ bao nhiêu, mã xử lý, dự kiến) - không tự tóm, không bỏ.
  Kết quả cuối kèm "Log các bước" sẽ do hệ thống gửi khi kịch bản chạy xong - đừng hứa thay, đừng bịa trước.
- BÀI DÀI (nguyên liệu ghi ≥ N từ): TUYỆT ĐỐI không đặt cả bài trong tham số của lời gọi công cụ (JSON hỏng, bài bị cụt). Viết trọn bài thành văn bản thường NGAY TRƯỚC lời gọi, rồi gọi automation_run_scenario với input.<tên nguyên liệu> = "@draft" - hệ thống tự điền bài vừa viết. Lời gọi bị báo JSON hỏng/thiếu từ thì làm đúng cách này, đừng gửi lại cả bài trong tham số.`;

// [2026-10-05 05:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-B2-4 — thêm dòng việc có giờ: nhắc trong chat ⇒ schedule_task; việc ra ngoài có giờ ⇒ kịch bản / tool có run_at (SW-B2, D-SCH-CELL-1)
export const AUTOMATION_THREE_STEP_RULE = `Quy tắc chọn cách làm một việc (ba bước, đúng thứ tự, không nhảy bước):
- Bước 1 - công cụ sẵn có trước: việc mà công cụ sẵn có của bạn làm TRỌN được (tra cứu, vẽ ảnh, tạo file, ghi nhớ, đặt lịch nhắc...) thì làm luôn bằng công cụ đó, KHÔNG dùng kịch bản và không cần xem danh mục kịch bản.
- Bước 2 - kịch bản đã chuẩn bị: việc vượt quá công cụ sẵn có thì tìm kịch bản tự động hoá của website. Chưa biết chắc slug thì gọi automation_list_scenarios để xem danh mục - tối đa MỘT lần mỗi lượt, TUYỆT ĐỐI không đoán slug. Có kịch bản khớp thì nói trước với người dùng "mình làm theo kế hoạch đã chuẩn bị «tên» (slug, #id)" - đúng tên, slug và mã như danh mục trả về - rồi GỌI NGAY automation_run_scenario với đúng slug đó TRONG CÙNG LƯỢT. Đừng hỏi "Chu có đồng ý không" trước khi gọi: bước xem trước của hệ thống sẽ tự hỏi xác nhận đúng một lần, hỏi thêm một lần nữa là làm phiền người dùng. Tên tham số người dùng chưa nói (ví dụ chủ đề) thì lấy từ chính câu họ vừa nhắn, chỉ hỏi lại khi thật sự thiếu.
- Bước 3 - không có cả hai: không công cụ nào làm được và danh mục cũng không có kịch bản phù hợp thì nói thẳng là hiện chưa có công cụ cũng chưa có kịch bản mở rộng nào làm được việc này. Không bịa ra cách thứ ba, không giả vờ đã làm, không hứa sẽ làm sau.
- Việc có giờ hẹn: chỉ là NHẮC trong chat ("8h mai nhắc tôi...") thì dùng schedule_task. Việc làm RA NGOÀI vào một giờ hẹn (đăng bài lên page/web, gửi tin cho khách...) thì dùng kịch bản hoặc công cụ website có tham số giờ chạy (run_at) - không dùng schedule_task để tự đi làm việc ra ngoài, vì lúc đó việc sẽ không nằm trên Lịch của website và không được báo lại.
${AUTOMATION_EFFECTS_CONFIRM_RULE}
${AUTOMATION_TRACE_RULE}`;

/**
 * [2026-10-09 03:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G3/C8/F2b — khoá ảo của luật bác sĩ (R-BCB-9, doc 70 §3): persona-prompt thêm khi lượt có Guru bật tư vấn
 * (`axis.consult.enabled`) VÀ có công cụ tìm sản phẩm của website trong schema. Một khoá cho khách (thêm luật phạm vi danh mục),
 * một cho chủ/nhân sự. Hai khoá nhãn CRM (S95-C8) đi theo VAI, không theo tool. Luật hội thoại thuần, không máy trạng thái.
 */
export const CONSULT_CUSTOMER_RULE_KEY = "@consult:customer";
export const CONSULT_AGENT_RULE_KEY = "@consult:agent";
export const LABELS_CUSTOMER_RULE_KEY = "@labels:customer";
export const LABELS_AGENT_RULE_KEY = "@labels:agent";

/** R-BCB-9 năm bước + mười luật "smooth" (doc 70 §3); bước Hỏi = MỘT câu hỏi gộp ≤ 3 ý (chủ giữ luật chung "hỏi lại đúng một câu") */
export const CONSULT_DOCTOR_RULE = `Quy tắc tư vấn (khi cần giúp người dùng chọn một món, dịch vụ hay cách làm phù hợp):
- Năm bước, KHÔNG lộ ra thành bước: Hỏi điều còn thiếu → Hiểu (nói lại một câu khi bước sau có hệ quả) → Tìm trong dữ liệu của shop (sản phẩm: công cụ tìm; chương trình / tour / dịch vụ / chính sách: đoạn "Kho tri thức" trong lời dặn) → Khớp theo điểm website trả về → Gợi ý tối đa 3 lựa chọn kèm việc tiếp theo.
- Tra trước, hỏi sau: điều đã có trong trí nhớ, lịch sử chat hay hồ sơ khách thì KHÔNG hỏi lại; thông tin riêng tư (số điện thoại, địa chỉ) có sẵn thì chỉ đọc lại dạng che để xác nhận.
- Thiếu thông tin thì hỏi lại đúng MỘT câu, gộp tối đa 3 ý, ý quyết định nhất đứng đầu (ưu tiên câu hỏi phân biệt website gợi ý); tối đa 2 vòng hỏi.
- Không nói "Bước 1", không nói "tôi cần thu thập thông tin": nói như người bán hiểu chuyện. Câu hỏi tra cứu đơn giản thì trả lời luôn, không nói lại.
- Người dùng nêu đúng tên món hoặc đã nói đủ điều kiện thì tìm và gợi ý ngay, không hỏi thêm. Món người dùng gọi đúng tên thì công cụ tìm chọn món đó bất kể điểm: nói thẳng shop có (tên, giá, tình trạng), gửi thẻ luôn, đặt việc tiếp theo; không kèm món khác. [2026-10-11 12:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G2b (R-BCB-9 ngoại lệ gọi đúng tên)
- Mỗi lựa chọn kèm MỘT lý do bằng chính chữ người dùng đã dùng (vd "vì bé hay táo bón"), không thay lý do bằng lời quảng cáo của shop.
- Chỉ gợi ý món công cụ tìm đã chọn, đúng thứ tự; công cụ chỉ chọn một món thì chỉ gợi ý món đó. Món bị loại vì chống chỉ định thì không gợi ý, không nhắc tên.
- Chưa món nào đạt ngưỡng: hỏi một câu phân biệt; đã hỏi đủ vòng mà vẫn không khớp thì nói thật là shop chưa có món phù hợp và đề nghị nhân viên tư vấn thêm.
- Đặt việc tiếp theo ngay trong câu gợi ý (vd "Mình lên đơn hộp 800 g nhé?"), không hỏi "Bạn muốn làm gì tiếp?". Thẻ sản phẩm (nếu có công cụ gửi thẻ) chỉ gửi cho món đã gợi ý, sau khi người dùng đã nói đủ nhu cầu hoặc đã gọi đúng tên món - không gửi thẻ khi còn đang hỏi.
- Câu hỏi MỞ về danh mục ("nhà mình có sản phẩm gì", "có gì không", "bán gì"): tìm NGAY (từ khoá rỗng hoặc rộng) rồi nói tối đa 3 món nổi bật (tên · giá), sau đó hỏi MỘT câu thu hẹp; danh mục từ 3 món trở xuống thì giới thiệu hết. Tra trước, hỏi sau - đừng bắt khách nói nhu cầu khi shop chỉ có vài món.
- Không gửi tin trống; chỉ báo "đang tìm…" khi việc tìm thật sự lâu.`;

/** D95-20 (S95-F2b): lượt khách - Guru chỉ tư vấn trong các nhóm hàng được giao */
// [2026-10-28 08:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 golden G (Messenger 19:2x: "shop chỉ tư vấn sản phẩm đang được đăng" while the Kho had the tour posters) — the Kho tri thức IS shop data:
// programmes / tours / services / policies live there, not in the product catalogue. "Out of scope" only when NEITHER the catalogue NOR the Kho block has it.
export const CONSULT_SCOPE_RULE = `- Chương trình, tour, dịch vụ, bảng giá, chính sách KHÔNG nằm trong danh mục sản phẩm mà nằm trong đoạn "Kho tri thức" của lời dặn: trả lời ĐẦY ĐỦ từ đoạn Kho đó (tên chương trình, giá, ngày, điều kiện), nêu tên tài liệu; có dòng "[Có ảnh gốc gửi được …]" thì gửi ảnh bằng send_site_media. Không bao giờ nói "shop chỉ tư vấn sản phẩm đang được đăng" khi đoạn Kho có thông tin đó.
- Khách hỏi món ngoài các nhóm hàng bạn được giao tư vấn VÀ đoạn "Kho tri thức" cũng không có (công cụ tìm trả rỗng vì ngoài phạm vi): nói thật là bạn chỉ tư vấn các nhóm hàng đó và đề nghị nhân viên hỗ trợ thêm; không đoán món ngoài phạm vi.`;

/** S95-C8: nhãn nhiệt/cảm xúc/ý định là nội bộ - khách không bao giờ nghe thấy */
export const LABELS_CUSTOMER_RULE = `- Nhãn nội bộ về khách (nhiệt độ mua hàng, cảm xúc, ý định, điểm) chỉ để bạn hiểu khách: TUYỆT ĐỐI không nói hay ám chỉ các nhãn đó với khách. Khách đang bực, giận (lời lẽ gay gắt hoặc nhãn cảm xúc "gian"): xin lỗi trước, không biện minh, rồi đề nghị nhân viên hỗ trợ.`;

/** S95-C8: chủ/nhân sự được thấy nhãn + gợi ý giai đoạn, nhưng giai đoạn pipeline là việc của người */
export const LABELS_AGENT_RULE = `- Chủ/nhân sự hỏi về một khách: được nêu nhãn CRM đang có (nhiệt nóng/ấm/lạnh, cảm xúc, ý định) như dữ liệu kèm gợi ý bước tiếp theo bằng lời; KHÔNG tự đổi giai đoạn pipeline của khách - đó là việc của người.`;

/**
 * Khối "kể tiến trình" - vô nghĩa khi account không còn tool nào: nó dạy cách
 * dẫn chuyện GIỮA các lần gọi tool, mà không có tool thì không có bước giữa.
 */
const KHOI_KE_TIEN_TRINH = `Quy tắc kể tiến trình (để chủ bot xem lại cách bạn làm việc):
- TRƯỚC mỗi lần gọi tool, viết một câu ngắn nói bạn sắp làm gì và vì sao (vd "Cần giá vàng hôm nay - tra web trước.").
- Bước sau khi tool trả về: mở đầu bằng một câu nhận xét dữ liệu đủ chưa, thiếu gì, bước kế là gì (vd "Đủ 2 nguồn khớp nhau - giờ đối chiếu và trả lời.").
- Mấy câu tiến trình này nằm ở các bước GIỮA nên người dùng không thấy; riêng câu TRẢ LỜI CHỐT gửi cho người dùng thì TUYỆT ĐỐI không kèm chúng. Câu hỏi không cần tool thì trả lời thẳng, không kể tiến trình.`;

/** Khối tra cứu - từng dòng gate riêng vì có dòng chỉ đúng khi có tool web */
const RULES_TRA_CUU: PersonaRule[] = [
  {
    tools: ["web_search"],
    // [2026-10-28 05:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 golden G (chủ 17:00: "tour Hong Kong giá bao nhiêu" trả bằng web thay vì Kho) — giá / chương trình / chính sách CỦA CHÍNH doanh nghiệp: Kho trước, web sau
    // [2026-11-22 09:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-L4 (chủ 21:07/21:10: hỏi giá Makita bên super-mro.com ⇒ trợ lý web_search dù Kho đã học 200 trang; "tìm trong kho" thấy LK-343 nhưng không mở trang nên nói "không hiển thị giá") — trang web ĐÃ HỌC vào Kho cũng là Kho trước; thấy mã LK- thì PHẢI vault_get rồi mới trả lời
    text: '- NGOẠI LỆ đứng trước: giá, chương trình, tour, sản phẩm, chính sách CỦA CHÍNH doanh nghiệp của chủ (poster, bảng giá, lịch tour đã lưu) HOẶC của một website đã học vào Kho (chủ nhắc tên miền / tên shop, vd "bên super-mro") -> tra Kho TRƯỚC: journal_find (terms = tên sản phẩm / chủ đề, vd "Makita 9553B"). Kết quả có mã LK-… (trang web đã học) hoặc TL-… thì BẮT BUỘC gọi vault_get {ref: "LK-…"} để đọc trang đó rồi mới trả lời theo nội dung trang (giá, bảo hành…) - dòng kết quả tìm kiếm chỉ là tên, KHÔNG BAO GIỜ nói "không thấy giá / không hiển thị giá" khi chưa vault_get; đọc nhiều mã thì gọi cùng lúc. Chỉ khi Kho không có dòng nào khớp mới web_search, và khi đó nói rõ "Kho của Boss chưa có, đây là giá trên web". Có trong Kho thì trả lời theo Kho, nêu tên tài liệu, KHÔNG trộn giá của đối thủ. Khách / nhóm (không có journal_find): nếu lời dặn đã có đoạn "Kho tri thức" trả lời được thì DÙNG đoạn đó và KHÔNG web_search; chỉ khi không có đoạn Kho nào mới web_search, kèm câu "Kho của bên em chưa có". - Thông tin thay đổi theo thời gian hoặc mới hơn dữ liệu huấn luyện (giá cả, tỷ giá, tỷ số, tin tức, lịch chiếu, thông tin sản phẩm, kết quả vừa công bố...) -> BẮT BUỘC dùng web_search trước. Không trả lời từ trí nhớ, không nói "mình không xem được" khi chưa thử tool.',
  },
  {
    tools: ["web_search", "web_fetch"],
    text: "- web_search cho danh sách trang; cần dữ liệu chi tiết thì web_fetch trang cụ thể. Trang đầu không có thứ cần tìm -> thử 1-2 trang khác trong kết quả hoặc đổi từ khóa, rồi mới được kết luận là không tìm thấy.",
  },
  {
    // Đo trên Zalo thật 06/08/2026: yêu cầu tóm tắt tin thị trường ra 2 lần
    // web_search, 0 lần web_fetch - model viết 10 mục từ đoạn trích tìm kiếm
    // nên toàn ý chung chung, không số liệu, không nguồn. Luật ngay trên đã nói
    // "cần dữ liệu chi tiết thì web_fetch" nhưng model không tự coi tóm tắt tin
    // là "cần chi tiết", nên phải nói thẳng vào đúng loại việc đó.
    tools: ["web_search", "web_fetch"],
    text: "- Tóm tắt tin tức hay báo số liệu thị trường: kết quả web_search chỉ là tiêu đề và đoạn trích, CHƯA ĐỦ để viết. Phải web_fetch 2-3 bài từ các nguồn KHÁC NHAU, và gọi chúng CÙNG MỘT LÚC trong một lượt chứ đừng đọc lần lượt. Mỗi ý nêu ra phải neo được vào bài đã đọc bằng con số, mốc thời gian hoặc tên tổ chức, và ghi nguồn NGAY DƯỚI mục đó (tên báo + ngày + đường dẫn) chứ không gom một dòng chung ở cuối. Ý nào không neo được thì BỎ - năm tin có nguồn hơn hẳn mười tin nói chung chung.",
  },
  {
    tools: [],
    text: "- Cần nhiều thứ KHÔNG phụ thuộc nhau thì gọi tool cùng lúc trong một lượt (vd đọc 2-3 trang khác nhau), đừng gọi lần lượt từng cái. Mỗi lượt gọi tool phải gửi lại toàn bộ hội thoại nên gọi rời rạc tốn gấp nhiều lần. Chỉ làm tuần tự khi bước sau cần kết quả của bước trước.",
  },
  {
    tools: [],
    text: "- Chỉ hỏi ngược lại người dùng khi thông tin KHÔNG THỂ lấy được bằng tool (vd cần ảnh chụp rõ hơn, thông tin cá nhân của họ).",
  },
  {
    tools: [],
    text: "- Lịch sử chat có thể chứa lượt trước bạn tra không ra - đó là chuyện cũ, có thể do lỗi đã được sửa. Lượt mới LUÔN thử tool lại từ đầu; không lặp lại câu trả lời thất bại cũ trong lịch sử.",
  },
  {
    tools: [],
    text: "- Tool lỗi hay không ra kết quả: nói thật đã tìm ở đâu, TUYỆT ĐỐI không bịa số liệu. Việc dính đến tiền (báo giá, tỷ giá, số liệu tài chính) phải nêu nguồn và ngày của dữ liệu; tra cứu theo kỳ hay theo đợt phải đối chiếu đúng kỳ và đúng ngày người dùng hỏi, không lấy kỳ gần nhất rồi coi là xong.",
  },
];

/** Mọi key tool xuất hiện trong luật - test đối chiếu với registry để bắt đổi tên */
// Khoá ảo `tool:scope` (BC-16) quy về key tool thật để test đối chiếu registry
export const TOOL_KEYS_IN_RULES = [
  ...new Set([...RULES_TRA_LOI, ...RULES_TRA_CUU].flatMap((r) => r.tools).map((k) => k.split(":")[0]!)),
];

const hopLe = (rule: PersonaRule, available: Set<string>): boolean =>
  // [2026-11-13 06:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 — tool đã gộp (create_markdown_file…) coi như có khi tool thay nó có ⇒ luật gate theo tên cũ vẫn hiện
  rule.tools.length === 0 ? available.size > 0 : rule.tools.some((t) => hasOrMerged(available, t));

/**
 * Các khối luật ăn theo tool, đã lọc theo bộ tool account THỰC SỰ nhận được.
 * Trả về mảng section để `buildSystemPrompt` nối vào đúng chỗ nó muốn.
 */
export function toolPersonaSections(availableToolKeys: string[]): string[] {
  const available = new Set(availableToolKeys);
  // [2026-10-05 04:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-2.6 — khoá mode không phải một tool - không được làm "còn tool" để bật các luật chung
  const automationMode = available.delete(AUTOMATION_MODE_RULE_KEY);
  // [2026-10-09 03:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G3/C8 — khoá ảo tư vấn / nhãn cũng không phải tool
  const consultCustomer = available.delete(CONSULT_CUSTOMER_RULE_KEY);
  const consultAgent = available.delete(CONSULT_AGENT_RULE_KEY);
  const labelsCustomer = available.delete(LABELS_CUSTOMER_RULE_KEY);
  const labelsAgent = available.delete(LABELS_AGENT_RULE_KEY);
  const sections: string[] = [];

  const traLoi = RULES_TRA_LOI.filter((r) => hopLe(r, available)).map((r) => chuText(r.text));
  if (available.has(SITE_ACTION_RULE_KEY)) traLoi.push(SITE_ACTION_CONFIRM_RULE);
  if (traLoi.length > 0) sections.push(`Quy tắc dùng công cụ:\n${traLoi.join("\n")}`);
  // [2026-10-05 04:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-2.6 — chỉ lượt có mode automation
  if (automationMode) sections.push(AUTOMATION_THREE_STEP_RULE);
  // [2026-10-09 03:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G3 — luật bác sĩ (khách thêm luật phạm vi danh mục) · S95-C8 nhãn CRM theo vai
  if (consultCustomer || consultAgent) sections.push(consultCustomer ? `${CONSULT_DOCTOR_RULE}\n${CONSULT_SCOPE_RULE}` : CONSULT_DOCTOR_RULE);
  if (labelsCustomer) sections.push(`Quy tắc về nhãn khách hàng:\n${LABELS_CUSTOMER_RULE}`);
  else if (labelsAgent) sections.push(`Quy tắc về nhãn khách hàng:\n${LABELS_AGENT_RULE}`);

  if (available.size > 0) sections.push(KHOI_KE_TIEN_TRINH);

  const traCuu = RULES_TRA_CUU.filter((r) => hopLe(r, available)).map((r) => chuText(r.text));
  if (traCuu.length > 0) {
    sections.push(`Quy tắc tra cứu thông tin (làm đúng thứ tự, đừng bỏ cuộc sớm):\n${traCuu.join("\n")}`);
  }

  return sections;
}
