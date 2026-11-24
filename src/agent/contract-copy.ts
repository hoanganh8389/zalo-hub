/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-18 14:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 K3/K5/K7 — câu cell trả lời chủ trong luồng soạn hợp đồng từ file mẫu: tự nhiên, ngắn, không bịa. Thuần hàm.

export const LEGAL_REMINDER = "Điều khoản pháp lý Boss hoặc luật sư xem lại trước khi ký ạ.";

const oneLine = (s: string, max: number): string => s.replace(/\s+/g, " ").trim().slice(0, max);

export function askNoTemplate(hint: string): string {
  const what = hint.trim() ? ` khớp “${oneLine(hint, 50)}”` : "";
  return `Em chưa có hợp đồng mẫu hoặc tài liệu mẫu nào${what}. Boss gửi file mẫu (Word .docx) vào đây rồi nhắn lại, hoặc em tự soạn một mẫu mới nhé?`;
}

export type SampleLine = { name: string; savedAt: number; source: "recent" | "template" | "chat" | "journal" };
const day = (ms: number): string => (ms > 0 ? new Date(ms).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit" }) : "");
const sourceNote = (s: SampleLine): string => (s.source === "recent" ? "Boss vừa gửi" : s.source === "template" ? `mẫu đã lưu${s.savedAt ? ` ${day(s.savedAt)}` : ""}` : s.source === "journal" ? `trong sổ tài liệu${s.savedAt ? `, ${day(s.savedAt)}` : ""}` : `trong chat${s.savedAt ? `, ${day(s.savedAt)}` : ""}`);

export function askConfirmSample(s: SampleLine): string {
  return `Em tìm thấy file mẫu hợp đồng «${oneLine(s.name, 80)}» (${sourceNote(s)}). Boss muốn soạn theo hợp đồng này không ạ?`;
}

export function askPickSample(list: readonly SampleLine[]): string {
  const lines = list.slice(0, 6).map((s, i) => `${i + 1}. ${oneLine(s.name, 80)} - ${sourceNote(s)}`);
  return `Em tìm thấy ${list.length} file mẫu hợp đồng:\n${lines.join("\n")}\n\nBoss muốn soạn theo mẫu nào ạ? (nhắn số, hoặc “không” nếu không mẫu nào đúng)`;
}

export function askOtherSample(): string {
  return "Dạ, Boss gửi file mẫu khác (Word .docx) vào đây rồi nhắn lại “soạn hợp đồng theo file này”, hoặc nói tên mẫu giúp em nhé.";
}

const NOTES_Q = "Boss cần lưu ý gì thêm cho hợp đồng không (điều khoản riêng, thời hạn, cách thanh toán…)?";

export function askValuesAndNotes(missing: readonly string[], party: string, askNotes: boolean): string {
  const who = party ? ` cho ${oneLine(party, 60)}` : "";
  return `Để soạn hợp đồng${who}, em còn cần: ${missing.slice(0, 12).join(", ")}.${askNotes ? ` ${NOTES_Q}` : ""}\n(Boss cứ nhắn một tin gộp, thiếu gì em hỏi lại.)`;
}

export function askNotes(): string {
  return `Em đã đủ thông tin để soạn. ${NOTES_Q}\n(Không có thì Boss nhắn “không” hoặc “soạn đi”.)`;
}

export function askFixValues(errors: readonly string[]): string {
  return `Có thông tin em chưa hiểu đúng ạ:\n- ${errors.slice(0, 6).join("\n- ")}\nBoss nhắn lại giúp em phần này nhé (tiền ghi số nguyên đồng, ví dụ 36.000.000; ngày dạng 20/11/2026).`;
}

export function cantReadAnswer(): string {
  return "Em chưa đọc được thông tin Boss vừa nhắn. Boss nhắn lại giúp em (bên B, mã số thuế, địa chỉ, số lượng, đơn giá…) nhé.";
}

export const noProviderCopy = (): string => "Em đang chưa gọi được bộ phận soạn thảo (nhà cung cấp AI). Boss thử lại sau ít phút nhé.";
export const cancelContractCopy = (): string => "Dạ em dừng việc soạn hợp đồng rồi ạ.";
export const cantOpenCopy = (name: string): string => `Em không mở được file mẫu «${oneLine(name, 80)}» (có thể đã quá hạn lưu). Boss gửi lại file giúp em nhé.`;
export const journalUnavailableCopy = (name: string): string => `Em thấy «${oneLine(name, 80)}» trong sổ tài liệu nhưng chưa lấy được file gốc về (website chưa cho tải hoặc file đã quá hạn). Boss gửi lại file Word (.docx) vào đây giúp em nhé.`;
export const journalNotDocxCopy = (name: string): string => `«${oneLine(name, 80)}» trong sổ không phải file Word (.docx) nên em chưa dựng theo mẫu được. Boss gửi bản .docx, hoặc nói “tự soạn” để em soạn mới nhé.`;
export const scanCopy = (name: string): string => `File «${oneLine(name, 80)}» không có chữ đọc được (có thể là bản scan). Mẫu cần file Word có chữ thật ạ.`;
export const noFieldsCopy = (name: string): string =>
  `Em chưa nhận ra được các chỗ thay đổi theo từng khách trong file «${oneLine(name, 80)}». Boss kiểm giúp file là Word (.docx) có chữ thật; em chưa soạn được ạ.`;

/* ───────────── doc 82 §12 B: giao lại file cho chủ ───────────── */

export const resendCaption = (name: string): string => `Em gửi lại file «${oneLine(name, 80)}» ạ.`;
export const resentCopy = (name: string): string =>
  `Em đã gửi lại file «${oneLine(name, 80)}» ở trên ạ. Boss xem ổn thì nói “gửi file đó cho anh/chị …” để em soạn tin gửi, hoặc “sửa …” để em chỉnh.`;
export const noFileToResendCopy = (): string =>
  "Em chưa soạn file nào trong lúc này nên chưa có file để gửi lại ạ. Boss nhắn “soạn (lại) hợp đồng …” là em soạn và gửi file Word ngay.";

/* ───────────── doc 82 §11: giám đốc đã đưa mẫu ⇒ làm luôn, nói rõ đã dùng gì ───────────── */

export const usingSampleCopy = (s: SampleLine): string => `Em soạn theo file «${oneLine(s.name, 80)}» (${sourceNote(s)}).`;
export const usingContextCopy = (names: readonly string[]): string =>
  `Chưa có file Word mẫu nên em soạn bản mới dựa trên ${names.slice(0, 3).map((n) => `«${oneLine(n, 60)}»`).join(", ")} Boss vừa gửi.`;
export const askWhatToChange = (name: string): string =>
  `Em mở «${oneLine(name, 80)}» rồi nhưng chưa rõ Boss muốn sửa chỗ nào. Boss nói cụ thể giúp em (ví dụ: “đổi thanh toán sang đặt cọc trước 30%”, “bên B là công ty XYZ, MST …”, “ngày ký 25/10/2026”).`;

export type DoneInput = {
  /** [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] doc 82 §13 — "Bản v3 (sửa từ v2) · 18/10 16:24" đứng đầu câu trả lời */
  versionLine?: string;
  fileName: string;
  sampleName: string;
  changes: readonly { label: string; from: string; to: string; occurrences: number }[];
  /** câu điều khoản đã sửa nguyên văn trong file */
  edits?: readonly { from: string; to: string }[];
  /** soạn lại chính hợp đồng này (phần không nhắc giữ nguyên) */
  revise?: boolean;
  extras: readonly { text: string; placed: "after" | "fallback" | "failed" }[];
  blanks: readonly string[];
  warnings: readonly string[];
  /** mẫu đã đăng ký từ trước ⇒ không gợi ý "lưu làm mẫu" */
  registered: boolean;
};

export function doneCopy(i: DoneInput): string {
  const lines: string[] = [
    i.revise
      ? `Em soạn lại xong «${oneLine(i.fileName, 80)}» từ «${oneLine(i.sampleName, 60)}» theo đúng ý Boss, phần Boss không nhắc giữ nguyên. Đã gửi file ở trên để Boss xem.`
      : `Em soạn xong «${oneLine(i.fileName, 80)}» theo mẫu «${oneLine(i.sampleName, 60)}» và lời dặn của Boss, đã gửi file ở trên để Boss xem.`,
  ];
  if (i.changes.length > 0) lines.push("", "Đã thay:", ...i.changes.map((c) => `- ${c.label}: «${oneLine(c.from, 40)}» → «${oneLine(c.to, 50)}»${c.occurrences > 1 ? ` (${c.occurrences} chỗ)` : ""}`));
  if (i.edits && i.edits.length > 0) lines.push("", "Đã sửa điều khoản:", ...i.edits.map((e) => `- «${oneLine(e.from, 90)}»\n  → «${oneLine(e.to, 160)}»`));
  if (i.extras.length > 0) {
    lines.push("", "Đã thêm (tô vàng trong file):", ...i.extras.map((e) => `- ${oneLine(e.text, 140)}${e.placed === "after" ? "" : " (em đặt trước phần chữ ký vì không thấy đoạn để đặt sau, Boss chuyển đúng chỗ giúp em)"}`));
  }
  if (i.blanks.length > 0) lines.push("", `Để trống cho Boss tự điền trong Word: ${i.blanks.join(", ")}.`);
  if (i.warnings.length > 0) lines.push("", "Cần xem kỹ:", ...i.warnings.slice(0, 6).map((w) => `- ${w}`));
  lines.push("", LEGAL_REMINDER);
  lines.push(i.registered ? "Boss nói “sửa …” để đổi thông tin, hoặc “gửi cho chị …” để em soạn tin gửi khách nhé." : "Boss nói “sửa …” để đổi thông tin, “lưu làm mẫu” để lần sau dùng lại, hoặc “gửi cho chị …” để em soạn tin gửi khách nhé.");
  if (i.versionLine) lines.push("(“lịch sử sửa” để xem các bản; “gửi bản v1” để nhận lại một bản cũ.)");
  return i.versionLine ? `${i.versionLine}\n${lines.join("\n")}` : lines.join("\n");
}

export const fileCaption = (sampleName: string): string => `Bản nháp hợp đồng theo mẫu «${oneLine(sampleName, 60)}» - Boss xem kỹ trước khi gửi khách nhé.`;

export function savedTemplateCopy(name: string, fieldLabels: readonly string[]): string {
  return `Em đã lưu hợp đồng mẫu «${oneLine(name, 60)}» với ${fieldLabels.length} chỗ thay đổi theo khách (${fieldLabels.slice(0, 8).join(", ")}${fieldLabels.length > 8 ? "…" : ""}). Lần sau Boss chỉ cần nói “soạn hợp đồng …” là em tìm thấy mẫu này.`;
}
export const alreadyTemplateCopy = (name: string): string => `Mẫu «${oneLine(name, 60)}» đã được lưu từ trước rồi ạ.`;
export const saveFailedCopy = (msg: string): string => `Em chưa lưu được mẫu ạ: ${oneLine(msg, 200)}`;
// [2026-10-27 12:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 fix (owner 27/10 00:15: "ok" / "lưu đi em" after a drafted contract) — a bare "ok" after the draft: one short line, no new question
export const okAfterBuiltCopy = (): string => "Dạ. Boss cần chỉnh thì nhắn “sửa …”; muốn dùng lại lần sau thì nhắn “lưu”.";
export const nothingToSaveCopy = (): string => "Em chưa thấy file Word (.docx) nào Boss vừa gửi hoặc vừa soạn để lưu làm mẫu. Boss gửi file vào đây rồi nhắn “lưu làm mẫu” nhé.";

/* ───────────── K8: tự soạn một bản hợp đồng ───────────── */

export function askSelfWrite(): string {
  return "Dạ, em tự soạn một bản mẫu cho Boss. Boss cho em biết: hợp đồng về việc gì (dịch vụ, mua bán, thuê…), bên A và bên B là ai, giá trị và thời hạn, điều khoản cần lưu ý. Chỗ nào chưa biết em để trống (………) cho Boss điền.";
}

export function draftDoneCopy(fileName: string): string {
  return `Em soạn xong bản nháp «${oneLine(fileName, 80)}», đã gửi file ở trên để Boss xem. Em để trống (………) những chỗ chưa có thông tin (tên, mã số thuế, địa chỉ, số tiền, ngày). Đây là bản do trợ lý AI soạn nên Boss hoặc luật sư xem lại kỹ trước khi dùng.\nHài lòng thì Boss nói “lưu làm mẫu” để lần sau dùng lại; cần đổi thì nói “sửa …” (em soạn lại theo lời Boss).\n👉 Em đề xuất: Boss nhắn “sửa: bên A …, bên B …, giá …, thời hạn …” là em điền luôn vào bản này.`;
}

/* ───────────── [2026-10-24 06:07 PM Johnny Chu - Chu Hoàng Anh] R-DIRECT-FIRST: kết quả trước, không hỏi trước ───────────── */

export const noSampleDraftCopy = (): string => "Trong sổ chưa có hợp đồng mẫu nào khớp, nên em soạn ngay một bản chuẩn để Boss có bản dùng trước. Có file mẫu riêng thì Boss gửi vào đây, em soạn lại theo đúng mẫu đó.";
export const sampleSentCaption = (s: SampleLine): string => `📎 Mẫu «${oneLine(s.name, 70)}» (${sourceNote(s)}) - em soạn bản mới theo mẫu này, gửi ngay sau đây.`;
export function draftFromSampleCopy(s: SampleLine, sent: boolean, found: number): string {
  const others = found > 1 ? ` (em thấy ${found} mẫu, chọn mẫu khớp nhất; muốn mẫu khác thì Boss nói tên)` : "";
  return `📎 Em tìm thấy mẫu «${oneLine(s.name, 80)}» ${sourceNote(s)}${others}${sent ? ", đã gửi Boss xem ở trên" : ""}; bản mới em soạn theo cấu trúc và điều khoản của mẫu đó, thông tin của khách cũ không chép sang.`;
}
export const sampleNotUsedCopy = (name: string, why: "no_text" | "unavailable"): string =>
  `Em thấy «${oneLine(name, 80)}» trong sổ nhưng ${why === "no_text" ? "file không có chữ đọc được (có thể là bản scan)" : "chưa lấy được file gốc về (website chưa cho tải hoặc file không phải Word)"}, nên em soạn ngay một bản chuẩn trước. Boss gửi file Word mẫu vào đây là em soạn lại theo đúng mẫu đó.`;

export const draftFailedCopy = (): string => "Em chưa soạn được bản hợp đồng theo yêu cầu (nhà cung cấp AI trả về chưa đúng dạng). Boss thử nói lại ngắn gọn hơn giúp em, hoặc gửi file mẫu (Word .docx) nhé.";
