/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
/**
 * [2026-10-18 00:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-N2 (doc 80 D120-35, §5) — câu cell trả lời chủ trong luồng gửi thay: tự nhiên, ngắn, không cứng ("CHƯA gửi gì", nhãn "→ tên:").
 * Ba biến thể xoay theo mã nháp (cùng mã ⇒ cùng câu, nên test ổn định). Mã nháp chỉ hiện khi có ≥ 2 nháp đang chờ. Không bao giờ in ref hay số điện thoại. Pure module.
 */

export type Who = { name: string; kind?: "người" | "nhóm" };

const pick = <T,>(seed: string, options: readonly T[]): T => {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) % 9973;
  return options[h % options.length]!;
};

const names = (w: readonly Who[]): string => w.map((x) => (x.kind === "nhóm" ? `nhóm ${x.name.replace(/^nhóm\s+/i, "")}` : x.name)).join(", ");

/** "00:48 hôm nay" / "20:00 ngày 18/10" theo múi `tz` */
export function whenLabel(at: Date, now: Date, tz: string): string {
  const d = new Intl.DateTimeFormat("en-GB", { timeZone: tz, day: "2-digit", month: "2-digit", year: "numeric" });
  const t = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false });
  const day = d.format(at);
  const today = d.format(now);
  const tomorrow = d.format(new Date(now.getTime() + 86_400_000));
  const rel = day === today ? "hôm nay" : day === tomorrow ? "ngày mai" : `ngày ${day.slice(0, 5)}`;
  return `${t.format(at)} ${rel}`;
}

export type DraftCopyInput = {
  seed: string;
  to: readonly Who[];
  text: string;
  signature?: string;
  /** nhãn giờ hẹn (đã dựng bằng whenLabel); bỏ trống = gửi ngay khi chủ duyệt */
  when?: string | null;
  attachmentName?: string | null;
  /** lời gốc của chủ, chỉ truyền khi bản viết lại KHÁC nhiều (cell nhắc "nguyên văn") */
  originalIfRewritten?: string | null;
  code?: string;
  showCode?: boolean;
  /** nhóm/người bị bỏ qua (chưa từng nhắn) + lý do ngắn */
  skipped?: readonly { name: string; why: string }[];
  /** số người/nơi nhận từ 2 trở lên ⇒ liệt kê gạch đầu dòng */
  listRecipients?: boolean;
};

export function draftCopy(i: DraftCopyInput): string {
  const body = `“${i.text.trim()}”${i.signature ? `\n${i.signature}` : ""}`;
  const head = pick(i.seed, ["Em soạn thế này, anh xem nhé:", "Anh xem giúp em tin này trước nhé:", "Em nháp xong rồi ạ, anh xem nhé:"] as const);
  const lines: string[] = [head, "", body, ""];
  if (i.attachmentName) lines.push(`Kèm file: ${i.attachmentName}`);
  if (i.to.length >= 2 || i.listRecipients) {
    lines.push(`Gửi cho ${i.to.length} nơi:`, ...i.to.map((w) => `- ${w.kind === "nhóm" ? "Nhóm " : ""}${w.name.replace(/^nhóm\s+/i, "")}`));
  } else {
    lines.push(`Gửi cho: ${names(i.to)}`);
  }
  lines.push(i.when ? `Giờ gửi: ${i.when}` : "Giờ gửi: ngay khi anh đồng ý");
  if (i.skipped && i.skipped.length > 0) lines.push("", `Em bỏ qua ${i.skipped.map((s) => `${s.name} (${s.why})`).join("; ")}.`);
  lines.push("");
  lines.push(
    i.to.length >= 2
      ? pick(i.seed, ["Anh bảo “ok” là em gửi cho cả nhóm này nhé, hoặc anh sửa giúp em.", "Anh “ok” là em gửi đủ các nơi trên, không thì anh nói em sửa.", "Anh đồng ý thì em gửi hết luôn ạ, cần đổi gì anh cứ nói."] as const)
      : pick(i.seed, ["Anh bảo “ok” là em gửi liền, hoặc anh sửa giúp em.", "Anh “ok” là em gửi ngay, cần sửa anh cứ nói.", "Anh đồng ý thì em gửi luôn ạ, hoặc anh nhắn lại nội dung khác."] as const),
  );
  if (i.originalIfRewritten) lines.push(`(Em có viết lại cho mượt. Anh gõ “nguyên văn” nếu muốn em giữ đúng câu anh viết: “${i.originalIfRewritten.trim()}”)`);
  if (i.showCode && i.code) lines.push(`[mã nháp ${i.code}]`);
  return lines.join("\n");
}

export type ApproveResult = { name: string; status: string; reason?: string };

/** `status` là chữ của approve_outbound: "đã gửi" | "đã hẹn <giờ>" | "chưa gửi" */
export function approveCopy(seed: string, ok: boolean, results: readonly ApproveResult[]): string {
  const sent = results.filter((r) => r.status === "đã gửi");
  const planned = results.filter((r) => r.status.startsWith("đã hẹn"));
  const failed = results.filter((r) => r.status === "chưa gửi");
  const parts: string[] = [];
  if (sent.length > 0) parts.push(pick(seed, [`Em gửi ${sent.map((r) => r.name).join(", ")} rồi ạ ✅`, `Đã gửi xong cho ${sent.map((r) => r.name).join(", ")} ạ ✅`, `Xong rồi ạ, em đã gửi ${sent.map((r) => r.name).join(", ")} ✅`] as const));
  if (planned.length > 0) parts.push(`Em đã hẹn gửi ${planned.map((r) => `${r.name} (${r.status.replace(/^đã hẹn\s*/, "")})`).join(", ")}; tới giờ em tự gửi và báo anh.`);
  if (failed.length > 0) parts.push(`Chưa gửi được ${failed.map((r) => `${r.name}${r.reason ? ` (${r.reason})` : ""}`).join(", ")}.`);
  if (parts.length === 0) return ok ? "Em đã xử lý xong nháp ạ." : "Em chưa gửi được nháp này ạ.";
  return parts.join("\n");
}

export function cancelCopy(): string {
  return "Dạ em huỷ nháp rồi, không gửi gì ạ.";
}

/** Nhắc chính chủ đã được đặt lịch */
export function selfReminderCopy(whenText: string, text: string): string {
  return `Em sẽ nhắc anh lúc ${whenText}: “${text.trim()}”\n(Anh nói “huỷ nhắc” nếu không cần nữa.)`;
}

export type ChooseOption = { name: string; kind?: "người" | "nhóm"; lastMessage?: string; members?: number; reachable?: boolean };

/** Trùng tên: liệt kê tên đầy đủ để chủ chọn — không bao giờ tự chọn */
export function chooseCopy(query: string, options: readonly ChooseOption[]): string {
  const lines = options.slice(0, 8).map((o, i) => {
    const kind = o.kind === "nhóm" ? `nhóm${o.members ? `, ${o.members} thành viên` : ""}` : "người";
    const state = o.reachable === false ? "chưa từng nhắn với số này, em chưa gửi được" : o.lastMessage ? `nhắn gần nhất ${o.lastMessage}` : "";
    return `${i + 1}. ${o.name} (${kind})${state ? ` - ${state}` : ""}`;
  });
  return `Em thấy ${options.length} kết quả cho “${query}”, anh muốn gửi cho ai ạ?\n${lines.join("\n")}\n\nAnh trả lời số (có thể “1 và 3”, “cả hai”) hoặc tên đầy đủ nhé.`;
}

export function notFoundCopy(query: string): string {
  return `Em tra danh bạ và tin nhắn của số này mà không thấy ai hay nhóm nào tên “${query}” ạ. Anh cho em tên đúng như trong danh bạ Zalo nhé.`;
}

export function askFileCopy(options: readonly string[]): string {
  if (options.length === 0) return "Em chưa thấy tài liệu nào anh gửi gần đây. Anh gửi file vào đây giúp em rồi nhắn lại nhé.";
  return `Gần đây anh gửi ${options.length} tài liệu, anh muốn gửi file nào ạ?\n${options.slice(0, 6).map((f, i) => `${i + 1}. ${f}`).join("\n")}`;
}

export function askWhenCopy(text: string): string {
  return `Em cần biết giờ cụ thể anh nhé (ví dụ “30 phút nữa” hoặc “20h tối nay”) để em hẹn: “${text.trim()}”.`;
}

export function pastWhenCopy(label: string): string {
  return `Giờ đó (${label}) đã qua rồi ạ. Anh muốn em hẹn sang hôm sau hay giờ khác?`;
}
