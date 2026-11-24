/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 12:37 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B1/B3 — ONE renderer of "what was checked" (doc 20 §4, Q131-2): "Em tra chỉ mục (N dòng) và nội dung (M sổ)…".
// Replaces the "Phạm vi" line of notebook_search. Pure. The model may only say "không có" when the renderer says both layers were empty.
import type { Door } from "./types.js";

export type SayIndex = { rows: number; source: "site" | "pack"; as_of?: string | null };
export type SayContent = { /** null = the site's own layered set (count unknown) */ notebooks: number | null; passages?: number | null; names?: readonly string[] };
export type SayInput = { index: SayIndex | null; content?: SayContent | null; door?: Door | null };

/** "HH:MM" of an ISO time in the bot's zone — only when the index came from the pack (Q131-1 "theo chỉ mục lúc HH:MM") */
function hhmm(iso: string | null | undefined, tz = "Asia/Ho_Chi_Minh"): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("vi-VN", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
  } catch {
    return "";
  }
}

/** The opening half-sentence the model starts the answer with */
export function sayOpening(i: SayInput): string {
  const idx = i.index;
  const c = i.content ?? null;
  const idxPart = idx ? `chỉ mục (${idx.rows} dòng khớp${idx.source === "pack" ? `, theo chỉ mục lúc ${hhmm(idx.as_of) || "gần nhất"}` : ""})` : "";
  const names = c?.names?.length ? `: ${c.names.join(", ")}` : "";
  const contentPart = c ? `nội dung (${c.notebooks === null ? "các sổ" : `${c.notebooks} sổ`}${names})` : "";
  if (idxPart && contentPart) return `Em tra ${idxPart} và ${contentPart}`;
  if (idxPart) return `Em tra ${idxPart}`;
  if (contentPart) return `Em tra ${contentPart}`;
  return "Em chưa tra được lớp nào";
}

/** both layers empty? (null content = content not searched ⇒ not "both empty") */
export function bothEmpty(i: SayInput): boolean {
  const idxEmpty = !!i.index && i.index.rows === 0;
  const c = i.content;
  const contentEmpty = !!c && (c.passages ?? 0) === 0;
  return idxEmpty && contentEmpty;
}

/**
 * The instruction block for the model (replaces notebook_search's "Phạm vi" line): opening sentence + the only two conclusions allowed.
 * `door` closed ⇒ the fixed door sentence is the opening instead (doc 20 §1).
 */
export function sayLine(i: SayInput): string {
  const open = sayOpening(i);
  const rows = i.index?.rows ?? 0;
  const passages = i.content?.passages ?? null;
  const parts = [`Mở đầu câu trả lời bằng nửa câu «${open}».`];
  const hasIdx = !!i.index;
  const hasContent = !!i.content;
  // [2026-10-24 01:01 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B3 — a conclusion is drawn only over the layers that were checked (an unchecked index is never "0 rows")
  if (hasIdx && hasContent && bothEmpty(i)) parts.push(`Cả hai lớp đều không có: nói rõ "chỉ mục không có dòng nào khớp; nội dung ${i.content!.notebooks === null ? "các sổ" : `${i.content!.notebooks} sổ`} cũng không" — không đoán.`);
  else if (hasIdx && rows > 0 && (passages === 0 || passages === null)) parts.push("Chỉ mục CÓ dòng khớp (mã + tên ở dưới): trả lời bằng mã và tên đó; chưa đọc nội dung thì nói rõ, KHÔNG kết luận \"không có\".");
  else if (hasIdx && rows === 0 && (passages ?? 0) > 0) parts.push("Chỉ mục không khớp nhưng nội dung có đoạn: trả lời từ đoạn, nêu nguồn.");
  else if (hasIdx && !hasContent && rows === 0) parts.push("Mới tra MỘT lớp (chỉ mục) — chưa được kết luận \"không có\"; nói đã tra chỉ mục, chưa tra nội dung.");
  else if (!hasIdx && hasContent && passages === 0) parts.push("Nội dung không có đoạn khớp nhưng CHỈ MỤC chưa tra được — nói đã tra nội dung, KHÔNG kết luận \"không có\".");
  return parts.join(" ");
}
