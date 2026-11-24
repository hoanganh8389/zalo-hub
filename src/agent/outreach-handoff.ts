/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
/**
 * [2026-10-18 03:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 80 §ca B mở rộng — câu GỘP "soạn hợp đồng cho công ty ABC rồi gửi cho chị Trang": việc TẠO do lượt agent thường làm (model gọi công cụ tạo file),
 * việc GỬI do cell làm SAU khi file đã có. Hai nguy cơ nếu để luồng gửi đọc câu này như "gửi tài liệu này cho chị Trang": (1) file chưa tạo xong ⇒ đính kèm nhầm file CŨ trong 60 phút;
 * (2) chủ không thấy cell nhớ việc gửi. Nên cell: nhận ra câu gộp ⇒ KHÔNG chạy luồng gửi ở lượt này, ghi nhớ "bàn giao" (người nhận + mốc giờ) ⇒ lượt tạo xong thì file MỚI (lưu sau mốc) được đính kèm vào nháp.
 * Pure module.
 */

const OBJECTS = "hợp đồng|báo giá|báo cáo|biên bản|thư mời|tờ rơi|bảng tính|bảng giá|bảng|tài liệu|văn bản|kế hoạch|file|tệp|excel|word|pdf|slide|powerpoint|ảnh|hình|poster|banner|logo|video|đơn hàng|đơn";
const CREATE_INTENT = new RegExp(String.raw`(?<!\p{L})(?:soạn|tạo|làm|viết|lập|vẽ|xuất|dựng|thiết kế|chuẩn bị)\s+(?:\p{L}+\s+){0,3}?(?:${OBJECTS})(?!\p{L})`, "iu");

/** Câu có yêu cầu TẠO một sản phẩm (hợp đồng, file, ảnh…). "tạo lịch 20h", "lên lịch" KHÔNG tính (không phải sản phẩm). */
export function hasCreateIntent(text: string): boolean {
  return CREATE_INTENT.test(text.normalize("NFC"));
}

const GAP = String.raw`(?:rồi|sau đó|xong rồi|xong|và|thì|rồi hãy)`;
const THING = String.raw`(?:file|tài liệu|tệp|nó|bản đó|hợp đồng|ảnh|hình|bản|cái đó|luôn|video)`;
// [2026-10-18 04:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §11 — "rồi gửi anh Truyền cho mình nhé" (không có "cho" trước tên): người nhận bắt đầu bằng danh xưng cũng là người nhận
const KIN = String.raw`(?:anh|chị|em|cô|chú|bác|ông|bà|bạn|cậu|dì|thím|mợ|nhóm|sếp|thầy)`;
const SPLIT = new RegExp(String.raw`^(.+?)(?:[,;]\s*|\s+)(?:${GAP}\s+)?(?:gửi|chuyển|đưa)\s+(?:${THING}\s+)*(?:(?:cho|tới|đến|vào)\s+|(?=${KIN}\s))(.{2,70}?)[^\p{L}\p{N}]*$`, "isu");

export type HandoffTarget = { who: string; kind: "person" | "group" };

/** "Soạn hợp đồng cho công ty ABC rồi gửi cho chị Trang" → { who: "chị Trang", kind: "person" }; câu không phải 'tạo rồi gửi' ⇒ undefined */
/** danh xưng ĐỨNG MỘT MÌNH ("anh", "em nhé") = chính người đang nói, không phải người nhận để tra danh bạ */
export function isBarePronoun(who: string): boolean {
  return /^(?:anh|chị|em|mình|tôi|tao|tớ|ta|con|cháu|bố|mẹ|ba|má|sếp|thầy|cô|chú|bác)(?:\s+(?:nhé|nha|ạ|luôn|đi))*$/iu.test(who.normalize("NFC").trim());
}

export function splitCreateThenSend(text: string): HandoffTarget | undefined {
  const t = text.normalize("NFC").trim();
  if (t.length < 10 || t.length > 600) return undefined;
  const m = SPLIT.exec(t);
  if (!m || !hasCreateIntent(m[1]!)) return undefined;
  const who = m[2]!
    .trim()
    .replace(/^vào\s+/i, "")
    .replace(/(?:\s+(?:nhé|nha|nhen|nhỉ|đi|ạ|luôn))+$/iu, "")
    .replace(/\s+(?:cho|giúp|hộ|giùm)\s+(?:mình|tôi|tao|anh|chị|em)$/iu, "")
    .replace(/(?:\s+(?:nhé|nha|nhen|nhỉ|đi|ạ|luôn))+$/iu, "");
  // [2026-10-19 05:40 PM Johnny Chu - Chu Hoàng Anh] ca 17:06 lượt 13012: "research … rồi làm file word gửi anh nhé" ⇒ who = "anh" ⇒ cell đem "anh" đi tra danh bạ (8 người tên Anh) và kẹt chờ chọn.
  // Danh xưng ĐỨNG MỘT MÌNH (không kèm tên) là CHÍNH người đang nói ("gửi anh" = gửi cho anh ngay trong chat này): không phải gửi thay.
  if (isBarePronoun(who)) return undefined;
  return { who, kind: /^nhóm\s/i.test(who) ? "group" : "person" };
}

/** phần TẠO của câu gộp ("soạn lại hợp đồng … rồi gửi anh Truyền" ⇒ "soạn lại hợp đồng …"); không phải câu gộp ⇒ cả câu. Để model trích giá trị không lấy người NHẬN làm bên ký. */
export function createPartOf(text: string): string {
  const t = text.normalize("NFC").trim();
  const m = SPLIT.exec(t);
  return m && hasCreateIntent(m[1]!) ? m[1]!.trim() : t;
}

export type Handoff = HandoffTarget & { sinceMs: number; text: string };

export type StoredDoc = { fileName: string; savedAt: number };

/** file lưu SAU mốc bàn giao (mới nhất trước) */
// [2026-10-18 15:10 PM Johnny Chu - Chu Hoàng Anh] cùng một file có thể được lưu HAI lần trong lượt tạo (bản `gen-…` của tool và bản của `deliverFile`): tính MỘT theo tên file (bản mới nhất)
export function newDocsSince(docs: readonly StoredDoc[], sinceMs: number): StoredDoc[] {
  const seen = new Set<string>();
  const out: StoredDoc[] = [];
  for (const d of docs.filter((x) => x.savedAt > sinceMs).sort((a, b) => b.savedAt - a.savedAt)) {
    const k = d.fileName.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(d);
  }
  return out;
}
