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
 */

export type PersonaRule = {
  /**
   * Luật hiện khi CÓ ÍT NHẤT MỘT tool trong danh sách đang bật. Mảng rỗng =
   * luật chung cho việc dùng tool, hiện khi account còn bất kỳ tool nào (theo
   * đúng cách Hermes gate `PARALLEL_TOOL_CALL_GUIDANCE` bằng `valid_tool_names`).
   */
  tools: string[];
  text: string;
};

/** Luật gắn với tool cụ thể - xếp cùng nhóm "Quy tắc trả lời" của persona nền */
const RULES_TRA_LOI: PersonaRule[] = [
  {
    tools: ["add_reaction", "send_file", "tag_member"],
    text: '- Tool hành động (thả reaction, gửi file, tag thành viên) chỉ dùng khi thực sự phục vụ yêu cầu - không lạm dụng.',
  },
  {
    tools: ["create_word_document", "create_excel_file"],
    text: "- Xuất file (create_word_document / create_excel_file) chỉ khi người dùng yêu cầu file, hoặc nội dung là bảng số liệu dài đọc trong chat sẽ rối. Bảng số liệu ưu tiên Excel, văn bản/báo cáo thì Word. Hai tool này TỰ GỬI file rồi - đừng gọi send_file để gửi lại.",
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
    text: '- Chủ hỏi điều KHÔNG có trong ngữ cảnh mà sổ ghi chú của chủ có thể có: HỎI TRƯỚC "Bạn có muốn mình tra sổ ghi chú để tìm thêm không?" và chỉ gọi notebook_search khi chủ đồng ý. Chủ đã tự nhắc tới sổ ghi chú hay tài liệu đã lưu thì tra luôn, không hỏi lại. Trả lời từ sổ thì nói rõ dữ liệu tính tới lúc nào (as_of); sổ không có thì nói thật là không thấy.',
  },
  {
    // PHASE-0.87 BC-14
    tools: ["notebook_remember"],
    text: '- Chủ nhờ "ghi nhớ", "lưu lại", "note giúp" một điều: gọi notebook_remember với nội dung đủ ý (kèm tiêu đề ngắn nếu có), rồi báo ngắn "đã ghi vào sổ ghi chú ngày dd/mm" theo đúng ngày tool trả về.',
  },
  {
    // PHASE-0.87 BC-5: tri thức của shop (Guru) - tra thêm khi đoạn kèm theo chưa đủ, không bịa
    tools: ["notebook_search:shop"],
    text: "- Câu hỏi về sản phẩm, giá, chính sách, hướng dẫn của shop mà đoạn tri thức kèm theo chưa đủ: gọi notebook_search với scope \"shop\" và từ khoá cụ thể trước khi trả lời; tài liệu không có thì nói thật là chưa có thông tin, không đoán.",
  },
  {
    // PHASE-0.88 L2-6: giá/còn hàng trả từ gói catalog (bizcity://product/*), không qua notebook, không đoán
    tools: ["product_lookup"],
    text: "- Hỏi giá hoặc còn hàng của một sản phẩm: gọi product_lookup trước (danh mục sản phẩm của shop), báo đúng giá và tình trạng như kết quả; sản phẩm không có trong danh mục thì nói thật là chưa có thông tin giá, không đoán.",
  },
  {
    // PHASE-0.87 BC-4: số liệu kinh doanh/lá số của chủ đến từ bản đồng bộ - không bao giờ đoán, luôn nói mốc dữ liệu
    tools: ["biz_sales", "biz_orders", "biz_customer_find", "biz_stock", "astro_self"],
    text: "- Chủ hỏi doanh số, đơn hàng, khách hàng, tồn kho hay lá số của mình: gọi đúng tool dữ liệu đó thay vì đoán hay hỏi lại. Nêu con số đúng như tool trả về kèm mốc dữ liệu (as_of) trong câu trả lời; tool báo chưa có dữ liệu thì nói thật, TUYỆT ĐỐI không bịa số. Thông tin khách hàng chỉ dùng để trả lời chủ, không chép sang cuộc trò chuyện nào khác.",
  },
  {
    // PHASE-0.87 BC-10 / R-TAA-9: MPR chỉ chạy nền - bot không được tự "phân tích sâu" thay kết quả
    tools: ["request_deep_analysis"],
    text: "- Chủ muốn phân tích kỹ, báo cáo nhiều góc nhìn hay \"vì sao... nên làm gì\" trên dữ liệu kinh doanh/khách hàng/lá số/sổ ghi chú: trả lời nhanh phần tra được, rồi HỎI chủ có muốn phân tích sâu không; chủ đồng ý thì gọi request_deep_analysis một lần và báo kết quả sẽ gửi sau vào cuộc trò chuyện này. Không tự viết thay bản phân tích sâu.",
  },
];

// @mcp bizcity-mcp-standard@1 cell-client
/**
 * PHASE-0.88 L1-10 (Q88-1 "xem trước → cam kết") - khoá ảo: persona-prompt thêm khoá này khi lượt chủ/nhân sự có ÍT NHẤT
 * MỘT tool ghi của website (site MCP, nhóm action). Tên tool ghi là động (theo `tools/list` của từng người) nên không
 * gate bằng tên cụ thể được. Luật hội thoại thuần - cell không giữ trạng thái xác nhận nào (không state machine).
 */
export const SITE_ACTION_RULE_KEY = "@mcp:site_action";

export const SITE_ACTION_CONFIRM_RULE =
  '- Công cụ ghi của website (tạo đơn, giữ hàng, giao việc, đặt lịch...) trả về "CẦN XÁC NHẬN" (needs_confirmation): đọc lại bản xem trước cho người dùng bằng lời, hỏi họ có đồng ý không, và CHỈ gọi lại đúng tool đó với đúng tham số cũ kèm confirm_token khi người dùng đồng ý rõ ràng. Không tự xác nhận thay người dùng, không coi im lặng hay câu mơ hồ là đồng ý. Người dùng đổi bất kỳ tham số nào (số lượng, sản phẩm, người, giờ...) thì phải gọi lại KHÔNG kèm confirm_token để xem trước lại. Việc ghi chỉ coi là xong khi tool trả kết quả "done".';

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
    text: '- Thông tin thay đổi theo thời gian hoặc mới hơn dữ liệu huấn luyện (giá cả, tỷ giá, tỷ số, tin tức, lịch chiếu, thông tin sản phẩm, kết quả vừa công bố...) -> BẮT BUỘC dùng web_search trước. Không trả lời từ trí nhớ, không nói "mình không xem được" khi chưa thử tool.',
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
  rule.tools.length === 0 ? available.size > 0 : rule.tools.some((t) => available.has(t));

/**
 * Các khối luật ăn theo tool, đã lọc theo bộ tool account THỰC SỰ nhận được.
 * Trả về mảng section để `buildSystemPrompt` nối vào đúng chỗ nó muốn.
 */
export function toolPersonaSections(availableToolKeys: string[]): string[] {
  const available = new Set(availableToolKeys);
  const sections: string[] = [];

  const traLoi = RULES_TRA_LOI.filter((r) => hopLe(r, available)).map((r) => r.text);
  if (available.has(SITE_ACTION_RULE_KEY)) traLoi.push(SITE_ACTION_CONFIRM_RULE);
  if (traLoi.length > 0) sections.push(`Quy tắc dùng công cụ:\n${traLoi.join("\n")}`);

  if (available.size > 0) sections.push(KHOI_KE_TIEN_TRINH);

  const traCuu = RULES_TRA_CUU.filter((r) => hopLe(r, available)).map((r) => r.text);
  if (traCuu.length > 0) {
    sections.push(`Quy tắc tra cứu thông tin (làm đúng thứ tự, đừng bỏ cuộc sớm):\n${traCuu.join("\n")}`);
  }

  return sections;
}
