// @axis twin-agent-axis@1 surface zalo_personal
/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-22 01:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W1 S128-B6 (GE-4, doc 20 §3) — new file.
//
// The CLOSED list of gate codes. Every code has its layer (G1 schema · G2 permission · G3 evidence · G4 business · G5 approval), one sentence for the
// owner (`say`) and one fix sentence for the model (`fix`). No code outside this list may appear in a gate-report@1 (gateReportProblems checks it).

export const GATE_LAYERS = ["G1", "G2", "G3", "G4", "G5"] as const;
export type GateLayer = (typeof GATE_LAYERS)[number];
export const GATE_LAYER_NAMES: Record<GateLayer, string> = { G1: "schema", G2: "permission", G3: "evidence", G4: "business", G5: "approval" };

type CodeDef = { g: GateLayer; say: string; fix: string };

export const GATE_CODES = {
  // G1 — the shape of the step's data (the five codes of R-PROMPT-CHAIN PC-4 + items_empty keep their meaning)
  data_missing: { g: "G1", say: "Bước chưa trả dữ liệu có cấu trúc.", fix: "thiếu khối <ket_qua> có data — trả lại đúng khối đó" },
  schema_mismatch: { g: "G1", say: "Dữ liệu của bước sai khuôn.", fix: "data chưa đúng khuôn của bước (sai kiểu / sai tên trường) — trả lại data đúng khuôn" },
  sources_missing: { g: "G1", say: "Bước tìm nguồn chưa liệt kê nguồn nào.", fix: "data.sources đang trống — liệt kê mọi nguồn đã dùng" },
  count_mismatch: { g: "G1", say: "Số mục nói ra không khớp số mục thật.", fix: "số nêu trong summary phải đúng bằng số phần tử của danh sách trong data" },
  items_empty: { g: "G1", say: "Danh sách mục của tệp đang trống.", fix: "data.sections đang trống — liệt kê tên các mục thật của tệp" },
  context_insufficient: { g: "G1", say: "Bước thiếu kết quả của bước trước.", fix: "thiếu dữ liệu đầu vào của bước trước" },
  // G2 — who may do what (the session decides, never the XML)
  tool_not_allowed: { g: "G2", say: "Bước đã dùng công cụ không được giao — em dừng để an toàn.", fix: "chỉ dùng công cụ trong danh sách được phép của bước" },
  tool_calls_exceeded: { g: "G2", say: "Bước gọi công cụ quá số lần cho phép.", fix: "gọi công cụ ít hơn — chỉ những lần cần thiết" },
  scope_mismatch: { g: "G2", say: "Bước chạy sai phạm vi (số / cuộc chat / site) — em dừng để an toàn.", fix: "chỉ làm trong phạm vi của việc" },
  // G3 — evidence that exists
  source_without_link: { g: "G3", say: "Có nguồn không kèm DOI hoặc link.", fix: "mỗi nguồn phải có doi hoặc url thật" },
  ref_unverifiable: { g: "G3", say: "Có bằng chứng em chưa đối chiếu được.", fix: "chỉ nêu bằng chứng có thật từ kết quả công cụ" },
  artifact_missing: { g: "G3", say: "Bước nói đã tạo tệp nhưng không có tệp.", fix: "tạo tệp thật bằng công cụ rồi mới báo xong" },
  // [2026-10-23 12:27 AM Johnny Chu - Chu Hoàng Anh] S127-FB1 (doc 59 RF-1, web-83 ask) — a submitted step with nothing to show (no file, no data, no ref, no sentence)
  step_silent: { g: "G3", say: "Bước báo xong mà không có kết quả nào để xem.", fix: "nêu kết quả bằng một câu ngắn, hoặc tạo sản phẩm thật bằng công cụ" },
  checksum_mismatch: { g: "G3", say: "Tệp bàn giao khác tệp đã kiểm.", fix: "dùng đúng tệp đã tạo ở bước này" },
  family_changed: { g: "G3", say: "Bước sửa tệp nhưng lưu thành tệp khác.", fix: "sửa ĐÚNG tệp cũ (lưu bản kế tiếp của chính tệp đó, giữ tên gốc) — không tạo tệp mới" },
  // G4 — business rules of the schema
  required_missing: { g: "G4", say: "Thiếu thông tin bắt buộc.", fix: "điền trường bắt buộc còn thiếu (lấy từ lời chủ / dữ liệu bước trước, không bịa)" },
  optional_missing: { g: "G4", say: "Thiếu thông tin phụ — em dùng giá trị mặc định.", fix: "trường phụ còn thiếu dùng giá trị mặc định" },
  value_out_of_range: { g: "G4", say: "Có giá trị không hợp lệ.", fix: "sửa giá trị không hợp lệ (số tiền > 0, ngày không ở tương lai, loại đúng danh sách)" },
  reconcile_mismatch: { g: "G4", say: "Đọc lại hệ thống đích không khớp với điều bước báo.", fix: "báo đúng điều hệ thống đích đã ghi — không ghi lại" },
  duplicate_write: { g: "G4", say: "Dòng này đã được ghi trước đó — em không ghi lần hai.", fix: "không ghi lại dòng đã có" },
  // G5 — approval bound to THIS step
  approval_required: { g: "G5", say: "Bước này cần anh duyệt trước khi làm.", fix: "tạo bản nháp để chủ duyệt, không làm thật" },
  approval_expired: { g: "G5", say: "Bản duyệt đã hết hạn.", fix: "tạo lại bản nháp để chủ duyệt" },
} as const satisfies Record<string, CodeDef>;

export type GateCode = keyof typeof GATE_CODES;
export const isGateCode = (s: string): s is GateCode => Object.prototype.hasOwnProperty.call(GATE_CODES, s);

/** GE-1: a reviewer doubt outside the fixed rubric (a G3/G4 question) is dropped by code and counted under this name — it is not a gate code */
export const REVIEWER_OUT_OF_SCOPE = "reviewer_out_of_scope";
