/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
/**
 * [2026-10-17 11:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — live Zalo 23:11: the cell ran `find_recipient` itself ("Thu Trang", "Tranghana Nutritionist, Chị Btne…" found) and put the
 * result into the system prompt, but deepseek-chat (76k input tokens) ignored it and answered "không có liên hệ nào tên Trang". A pure LOOKUP request ("tìm trong danh bạ …") has a
 * fully determined answer, so the cell writes it from the real result and the model's text is dropped. Pure module: no phone number is ever printed (find_recipient never returns one).
 */

type Candidate = { ref?: string; name?: string; kind?: string; reachable?: boolean; last_message?: string; members?: number; match?: string };
type LookupOutput = { ok?: boolean; candidates?: Candidate[]; note?: string; loi?: string };

const MAX_LISTED = 8;

function parse(out: unknown): LookupOutput | undefined {
  let o = out;
  if (o && typeof o === "object" && "value" in o) o = (o as { value: unknown }).value;
  if (typeof o === "string") {
    try {
      o = JSON.parse(o);
    } catch {
      return undefined;
    }
  }
  return o && typeof o === "object" ? (o as LookupOutput) : undefined;
}

/** the reply for a pure lookup, or undefined when the output is not a usable find_recipient result (then the model's own text stays) */
export function formatLookupReply(query: string, out: unknown): string | undefined {
  const o = parse(out);
  if (!o || o.ok !== true || !Array.isArray(o.candidates)) return undefined;
  const list = o.candidates.filter((c) => typeof c?.name === "string" && c.name !== "");
  if (list.length === 0) {
    return `Em đã tra danh bạ và các tin nhắn của số này: không thấy ai hay nhóm nào tên "${query}", kể cả khớp một phần tên. Anh cho em tên đúng như trong danh bạ Zalo (hoặc số điện thoại của chị ấy) để em tra lại nhé.`;
  }
  const approx = list.some((c) => c.match);
  const head = approx
    ? `Em đã tra danh bạ: không có ai tên đúng "${query}", nhưng có ${list.length} người/nhóm gần giống:`
    : `Em đã tra danh bạ: có ${list.length} kết quả cho "${query}":`;
  const lines = list.slice(0, MAX_LISTED).map((c, i) => {
    const kind = c.kind === "nhóm" ? "nhóm" : "người";
    const size = c.members ? `, ${c.members} thành viên` : "";
    const state = c.reachable === false ? "chưa từng nhắn với số này nên em chưa gửi được" : `nhắn gần nhất: ${c.last_message ?? "không rõ"}`;
    return `${i + 1}. ${c.name} (${kind}${size}) - ${state}`;
  });
  const more = list.length > MAX_LISTED ? `\n(và ${list.length - MAX_LISTED} kết quả nữa - anh cho em thêm tên để thu hẹp)` : "";
  return `${head}\n${lines.join("\n")}${more}\n\nAnh chọn số mấy và cho em nội dung, em soạn bản nháp để anh duyệt - em chỉ gửi sau khi anh trả lời "gửi".`;
}

/**
 * [2026-10-17 11:59 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 (chủ chọn "để model soạn nháp, đưa kết quả tra vào NGAY TRƯỚC câu của chủ") — kết quả tra đặt ở cuối system prompt (~76k token) bị
 * deepseek-chat bỏ qua. Đặt nó làm phần ĐẦU của tin người dùng cuối cùng: model đọc kết quả rồi mới đọc câu của chủ, không có gì chen giữa. Không đổi mảng gốc.
 */
export function prependToLastUser<T extends { role: string; content: unknown }>(messages: readonly T[], block: string): T[] {
  const out = [...messages];
  if (block.trim() === "") return out;
  for (let i = out.length - 1; i >= 0; i--) {
    const m = out[i]!;
    if (m.role !== "user") continue;
    const c = m.content;
    const content = typeof c === "string" ? `${block}\n\n${c}` : Array.isArray(c) ? [{ type: "text", text: block }, ...c] : c;
    out[i] = { ...m, content } as T;
    return out;
  }
  return out;
}
