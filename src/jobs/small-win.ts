/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-24 09:07 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-7 — R-SMALL-WIN-FIRST (owner ok 2026-10-24: "kịch bản luôn đưa ra phương án small win ra kết quả sớm để người dùng xem,
// sau đó mới là output bằng artifact") — new file. Pure; env only.
//
//   SW-1 a background job of ≥ 3 steps whose result is a FILE has ONE writing step (executor = null) BEFORE the first file step: a short draft (outline · key points · assumptions);
//   SW-2 that draft goes to the chat the moment its step is done ("📝 Bản nháp để anh xem trước"), the file follows;
//   SW-3 the file step uses the draft (in / depends_on) — the owner's notes on the draft reach it at the step boundary;
//   SW-4 trace: the planner log line carries small_win = ok | missing | n/a.
// SMALL_WIN=off ⇒ no rule line in the planner prompt and no early draft message (the way back; with DISPATCH=off too the prompt is the q46 one).

import type { PlanStep } from "./quest-contracts.js";

export function smallWinOn(): boolean {
  return (process.env.SMALL_WIN ?? "on").trim().toLowerCase() !== "off";
}

/** the one rule line for the planner prompt (empty when off) */
export function smallWinRule(): string {
  return smallWinOn()
    ? "SMALL WIN: việc mà kết quả là FILE (Word / Excel / slide) thì PHẢI có MỘT bước viết chữ (executor=null) ĐỨNG TRƯỚC bước tạo file — ngay sau bước tìm / đọc nếu có — viết CÂU TRẢ LỜI / BẢN NHÁP (khung, ý chính, số liệu, giả định) để chủ xem trước trong chat; bước tạo file dựng file TỪ bản đó (in + depends_on).\n"
    : "";
}

type StepLike = Pick<PlanStep, "id" | "n"> & { product?: PlanStep["product"] };

/**
 * PURE — does the plan follow SW-1? n/a = the rule does not apply (one step, or no file).
 * [2026-10-24 10:16 AM Johnny Chu - Chu Hoàng Anh] owner 10:1x ("hỏi đáp + làm tài liệu: gửi LLM ra kết quả luôn, rồi mới tạo tài liệu sau"): from 2 steps (was 3) — research ⇒ Excel also gets the answer first.
 */
export function smallWinOf(steps: readonly StepLike[]): { verdict: "ok" | "missing" | "n/a"; draft: string | null } {
  const firstFile = steps.find((s) => s.product?.kind === "file");
  if (steps.length < 2 || !firstFile) return { verdict: "n/a", draft: null };
  const draft = steps.find((s) => s.product?.kind === "text" && s.n < firstFile.n);
  return draft ? { verdict: "ok", draft: draft.id } : { verdict: "missing", draft: null };
}

/**
 * PURE — SW-5 (chat road, owner 10:1x): the request NAMED a file format and the turn made no file ⇒ the one file tool the wrap-up step must call, or why not.
 * Case 10:11 (account 100001): the chat turn spent every step on web searches, the wrap-up said "hết lượt gọi công cụ" and no Excel was made.
 */
const FILE_TOOL_OF: Record<string, string> = { Excel: "create_excel_file", Word: "create_word_document", PowerPoint: "create_powerpoint_file" };
const FILE_TOOLS = new Set(["create_excel_file", "create_csv_file", "create_word_document", "create_powerpoint_file", "create_html_file", "create_markdown_file", "create_text_file"]);
/** W6-23: the tools that MAKE a file — taken out of the main loop when the answer must come first */
export const FILE_TOOL_KEYS: ReadonlySet<string> = FILE_TOOLS;
type StepCalls = { toolCalls: readonly { toolName: string }[]; toolResults?: readonly { toolName: string; output?: unknown }[] };
/** a tool result the file tool REFUSED (ketQuaLoi ⇒ { ok: false, loi }) — the reason, or null */
const refusedOf = (output: unknown): string | null =>
  output && typeof output === "object" && (output as { ok?: unknown }).ok === false ? String((output as { loi?: unknown }).loi ?? "bị từ chối").slice(0, 200) : null;
/**
 * [2026-10-24 12:39 PM Johnny Chu - Chu Hoàng Anh] W6-21 (owner case 12:3x): a file call the tool REFUSED is not a file made — it was counted as "made", so no wrap-up retried it.
 * With tool results present: made = a file tool result that is not a refusal. Without results (older callers): the call counts, as before.
 */
export function requestedFileAction(format: string | null, steps: readonly StepCalls[], available: (key: string) => boolean): { action: "none" | "made" | "unavailable" | "force"; toolKey: string | null; refused?: string } {
  const toolKey = format ? (FILE_TOOL_OF[format] ?? null) : null;
  if (!smallWinOn() || !toolKey) return { action: "none", toolKey: null };
  const results = steps.flatMap((s) => (s.toolResults ?? []).filter((r) => FILE_TOOLS.has(r.toolName)));
  const made = results.length ? results.some((r) => refusedOf(r.output) === null) : steps.some((s) => s.toolCalls.some((c) => FILE_TOOLS.has(c.toolName)));
  if (made) return { action: "made", toolKey };
  // [2026-11-14 09:49 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-15 (ca thật 21:47–21:48: "soạn hợp đồng …" ⇒ send_document re-sent the draft TL-7303 AND the wrap-up built a 2nd Word) —
  // a file of the asked format already DELIVERED in this turn (send_document / send_file, not refused) is the file: no second one is forced
  if (sentFileOfFormat(steps, format!)) return { action: "made", toolKey };
  const refused = results.map((r) => refusedOf(r.output)).find((x): x is string => !!x);
  return { action: available(toolKey) ? "force" : "unavailable", toolKey, ...(refused ? { refused } : {}) };
}
const EXT_OF_FORMAT: Record<string, RegExp> = { Word: /\.docx?(?![a-z])/i, Excel: /\.(?:xlsx?|csv)(?![a-z])/i, PowerPoint: /\.pptx?(?![a-z])/i };
/** [2026-11-14 09:49 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-15 — send_document / send_file delivered a file of this format in these steps (its success text names the file). Pure. */
export function sentFileOfFormat(steps: readonly StepCalls[], format: string): boolean {
  const ext = EXT_OF_FORMAT[format];
  if (!ext) return false;
  return steps.some((s) => (s.toolResults ?? []).some((r) => {
    if (r.toolName !== "send_document" && r.toolName !== "send_file") return false;
    if (refusedOf(r.output) !== null) return false;
    const o = r.output as unknown;
    const t = typeof o === "string" ? o : o && typeof o === "object" && typeof (o as { value?: unknown }).value === "string" ? String((o as { value: string }).value) : "";
    return ext.test(t);
  }));
}
/** [2026-10-24 09:28 PM Johnny Chu - Chu Hoàng Anh] W6-23 — a file tool really made a file in these steps (a refusal is not a file). Pure. */
export function fileMadeIn(steps: readonly StepCalls[]): boolean {
  return steps.some((s) => (s.toolResults ?? []).some((r) => FILE_TOOLS.has(r.toolName) && refusedOf(r.output) === null));
}

/** "chưa phải file / không có công cụ tạo file / chưa gửi được file / hết lượt gọi công cụ … file" — a sentence that denies the file */
// [2026-11-14 07:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-15 (ca thật 19:52–19:54: "Hiện công cụ tạo và gửi file Word không được bật … nên em chưa thể đính kèm tệp .docx" then the
// Word file arrived) — + "công cụ … file/Word … không được bật / chưa hỗ trợ / không có" and "chưa thể đính kèm / gửi kèm tệp"; still removed only when a file really follows (fileComing)
const FILE_DENIAL = /(chưa\s+(phải|là)\s+(một\s+)?(file|tệp)|không\s+có\s+(công\s+cụ|tool)[^.!?\n]{0,50}(file|tệp|excel|word|pdf|csv)|(công\s+cụ|tool)[^.!?\n]{0,60}(file|tệp|excel|word|docx|pdf|csv|powerpoint)[^.!?\n]{0,40}(không|chưa)\s+(được\s+)?(bật|mở|kích\s+hoạt|hỗ\s+trợ|có\s+sẵn)|(chưa|không)\s+(thể\s+)?(đính\s+kèm|gửi\s+kèm)\s+(được\s+)?(file|tệp)|(chưa|không)\s+(thể\s+)?(gửi|tạo|xuất|dựng)\s+(được\s+)?(file|tệp)|hết\s+lượt\s+gọi\s+công\s+cụ[^.!?\n]{0,80}(file|tệp))/i;

/**
 * [2026-10-24 09:28 PM Johnny Chu - Chu Hoàng Anh] W6-23 inverse guard (case 14114/14115): when the turn's file IS sent — made in the turn, or built right after this answer — the
 * reply must not tell the reader it is not a file / there is no file tool / the file cannot be sent. Those sentences are removed (the rest of the answer stays); when one was removed
 * and the reply does not already say so, one closing line tells where the file is. Pure.
 */
export function stripFileDenial(text: string, fileComing: boolean, format: string | null = null): { text: string; removed: number } {
  if (!fileComing || !text || !FILE_DENIAL.test(text)) return { text, removed: 0 };
  let removed = 0;
  const lines = text.split("\n").map((line) => {
    if (!FILE_DENIAL.test(line)) return line;
    const kept = line.split(/(?<=[.!?…])\s+/).filter((s) => {
      const bad = FILE_DENIAL.test(s);
      if (bad) removed++;
      return !bad;
    });
    return kept.join(" ");
  });
  let out = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  if (removed && !/gửi ngay (sau|bên dưới)|ngay sau tin này|đính kèm/i.test(out)) out += `\n\n📎 File${format ? ` ${format.toUpperCase()}` : ""} em gửi ngay sau tin này.`;
  return { text: out, removed };
}

/** the wrap-up instruction for SW-5 — the answer already written in the turn becomes the file */
export function requestedFilePrompt(format: string, toolKey: string, refused?: string, afterAnswer = false): string {
  // [2026-10-24 12:57 PM Johnny Chu - Chu Hoàng Anh] W6-23 (owner 12:5x "LLM trả lời nội dung khách cần trước, rồi mới gửi tài liệu artifact sau"): the answer is already sent ⇒ the file is built FROM it
  if (afterAnswer) {
    return [
      `Câu trả lời đầy đủ đã gửi cho Boss ngay ở trên. Giờ dựng file ${format} TỪ CHÍNH câu trả lời đó: cùng nội dung, cùng số liệu, chia sheet / phần rõ ràng theo các mục của câu trả lời, có mục «Giả định» nếu câu trả lời có.`,
      `Gọi \`${toolKey}\` NGAY BÂY GIỜ. Không thêm thông tin mới ngoài câu trả lời và dữ liệu đã thu thập; không bịa link, không bịa số.`,
    ].join(" ");
  }
  return [
    `Boss đã yêu cầu kết quả là một file ${format} nhưng lượt này chưa tạo file.`,
    refused ? `Lần gọi trước bị từ chối: «${refused}». Gọi lại GỌN hơn (ít dòng, mỗi ô ngắn), tool tự rút gọn phần vượt trần.` : "",
    `Gọi \`${toolKey}\` NGAY BÂY GIỜ, dựng file TỪ nội dung đã soạn và dữ liệu đã thu thập ở trên: đủ các phần chính, có mục «Giả định» cho những gì còn thiếu.`,
    "Chỉ dùng nguồn thật đã đọc được; không bịa link, không bịa số.",
  ]
    .filter(Boolean)
    .join(" ");
}

/** PURE — the early-draft message for a finished step, or null (not the draft step of SW-1, nothing to show, or the rule is off) */
export function earlyDraftMessage(steps: readonly StepLike[], stepId: string, summary: string): string | null {
  if (!smallWinOn()) return null;
  const sw = smallWinOf(steps);
  const text = (summary ?? "").trim();
  if (sw.draft !== stepId || text.length < 40) return null;
  // [2026-10-24 05:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-16/21 — information, not a question (the chain keeps running); the owner is "Boss"
  return `📝 Bản nháp để Boss xem trước (file đầy đủ em gửi khi xong cả chuỗi):\n${text.length > 1200 ? `${text.slice(0, 1200)}…` : text}\n(Em vẫn chạy tiếp, Boss không cần trả lời — có ý sửa thì cứ nhắn, em áp vào bước làm file.)`;
}
