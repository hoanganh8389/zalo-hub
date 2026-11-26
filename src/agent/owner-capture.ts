// @axis twin-agent-axis@1 seam SEAM-7
import { createHash } from "node:crypto";
import { getTuning } from "../config/runtime-tuning-settings.js"; // [2026-10-27 09:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B6 — OWNER_CAPTURE_BATCH
import { batchOverflowOf } from "../middleware/message-batcher.js";
import { enqueueOutboxOnce } from "../hub-sink/outbox-store.js";
import { hubSinkEnabled, drainOutbox } from "../hub-sink/hub-sink.js";
import { schedulePackSync } from "../brain-core/packs/sync.js";
import { notebookDayFresh } from "./notebook-freshness.js";
import type { JournalCard, OwnerCaptureEvent } from "../hub-sink/events.js";
import { createLogger } from "../shared/logger.js";
import { extensionFromFileName, type ParsedMessage } from "../zalo/zalo-message-parser.js";
import { RECORDING_EXTS } from "../voice/recording-transcribe.js";
import type { TurnRole } from "./turn-role.js";

const log = createLogger("owner-capture");

/**
 * PHASE-0.87 BC-13/BC-14 - the only write path from an axis turn into the site's knowledge (owner-capture@1,
 * twin-agent-turn@1 §5). Asynchronous through the cell outbox - never a synchronous call inside the turn.
 *
 * - `kind:"file"`: every image / file / voice of the OWNER's 1-1 batch, one request per attachment, written by the cell
 *   itself (no model decision). Idempotency `oc:<key_id>:<account_id>:<msg_id>:<i>` ⇒ a replayed batch sends nothing new.
 * - `kind:"remember"`: the owner tool `notebook_remember`.
 * Callers pass the role check (`resolveTurnRole`) first; this module never decides who is owner.
 */

export const OWNER_CAPTURE_CONTRACT = "owner-capture@1.0.0";
/** W2-10 (fixture `taa/owner-capture.staff.json`): a staff turn adds `role`; owner payloads keep the 1.0.0 bytes (no role = owner) */
export const OWNER_CAPTURE_STAFF_CONTRACT = "owner-capture@1.1.0";
// [2026-10-12 10:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 D100-25 owner-only — 1.2.0 = thẻ (journal_note) của CHỦ; đã gỡ nhãn khách (S100-B9); 1.0/1.1 giữ nguyên byte
/** [2026-10-17 04:22 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-B1 — tên executor (contracts/executors/document.file.capture.json) trên hàng sổ của một lượt có file vào hộp thư */
export const DOCUMENT_FILE_CAPTURE = "document.file.capture";
export const OWNER_CAPTURE_CARD_CONTRACT = "owner-capture@1.2.0";

/**
 * `role` absent / owner ⇒ wave-1 payload; `staff` ⇒ 1.1.0 with `role` + that person's `user_hash` (the site files it in
 * THEIR notebook). No guest/customer capture (D100-25).
 */
export type CaptureTarget = {
  tenantId: number;
  accountId: string;
  userHash: string;
  traceId: string;
  role?: TurnRole;
  /** [2026-10-18 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3 — a meeting is open in this chat: every file item carries `card.tags = [tag]` so the journal groups them (absent ⇒ payload byte-identical) */
  meetingTag?: string;
};

/** [2026-10-18 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3 — the card a meeting file carries: tags only; kind "" ⇒ the site keeps its own kind hint (photo / voice / document), confidence 0 ⇒ not "verified" */
export function meetingCard(tag: string): JournalCard {
  return { kind: "", title: "", tags: [tag], fields: {}, confidence: 0 };
}

function contractFields(t: CaptureTarget): Pick<OwnerCaptureEvent, "contract" | "role"> {
  if (t.role === "staff") return { contract: OWNER_CAPTURE_STAFF_CONTRACT, role: "staff" };
  return { contract: OWNER_CAPTURE_CONTRACT };
}

type FileItem = { kind: "image" | "file" | "audio"; url: string; file_name: string; msg_id: string };

/** Attachments of a batch, in order, as owner-capture items (pure) */
export function attachmentsOf(batch: readonly ParsedMessage[]): { msgId: string; index: number; item: FileItem }[] {
  const out: { msgId: string; index: number; item: FileItem }[] = [];
  for (const m of batch) {
    if (m.isSelf) continue;
    let i = 0;
    const push = (item: FileItem) => out.push({ msgId: m.msgId, index: i++, item });
    // Sticker: ảnh tĩnh của nó nằm trong `images` sau resolveBatchStickers - không phải tài liệu của chủ
    if (!m.stickerRef) {
      for (const img of m.images) if (img.url) push({ kind: "image", url: img.url, file_name: "", msg_id: m.msgId });
    }
    // [2026-10-18 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M1 — a recording sent as a FILE (.m4a/.mp3/…) is a voice note, not a document
    if (m.documentUrl) push({ kind: RECORDING_EXTS.has(extensionFromFileName(m.documentFileName ?? "")) ? "audio" : "file", url: m.documentUrl, file_name: m.documentFileName ?? "", msg_id: m.msgId });
    if (m.voiceUrl) push({ kind: "audio", url: m.voiceUrl, file_name: "", msg_id: m.msgId });
  }
  return out;
}

export function captureKey(keyId: number, accountId: string, msgId: string, i: number): string {
  return `oc:${keyId}:${accountId}:${msgId}:${i}`;
}

type WriteOutcome = "queued" | "duplicate" | "failed";

/** "failed" = nothing is (or was already) in the outbox: hub sink off, tenant unknown, or the DB write threw */
async function writeOutcome(t: CaptureTarget, ev: OwnerCaptureEvent): Promise<WriteOutcome> {
  if (!hubSinkEnabled() || t.tenantId <= 0) return "failed";
  try {
    const id = await enqueueOutboxOnce(t.tenantId, t.accountId, ev);
    if (id !== null) void drainOutbox();
    // [2026-10-11 09:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P8 — re-pull this number's copy once the site has had time to file it
    if (id !== null && notebookDayFresh()) schedulePackSync(t.tenantId, t.accountId, 120_000);
    return id !== null ? "queued" : "duplicate";
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err), kind: ev.kind }, "Không ghi được owner-capture vào outbox");
    return "failed";
  }
}

async function write(t: CaptureTarget, ev: OwnerCaptureEvent): Promise<boolean> {
  return (await writeOutcome(t, ev)) === "queued";
}

/** One attachment ⇒ one owner_capture "file" event (pure). [2026-10-18 11:43 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3: a meeting open ⇒ the item carries the meeting card (tags only). */
export function fileCaptureEvent(t: CaptureTarget, a: ReturnType<typeof attachmentsOf>[number], now: Date): OwnerCaptureEvent {
  return {
    event: "owner_capture",
    ...contractFields(t),
    idempotency_key: captureKey(t.tenantId, t.accountId, a.msgId, a.index),
    account_id: t.accountId,
    user_hash: t.userHash,
    trace_id: t.traceId,
    sent_at: now.toISOString(),
    kind: "file",
    items: [t.meetingTag ? { ...a.item, card: meetingCard(t.meetingTag) } : a.item],
  };
}

/**
 * [2026-10-27 09:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B6 — the batch key: "CB-" + first 6 hex of sha256(account_id|thread_id|first message id). The batcher replays
 * the same messages after a restart (batch_journal), so the ref is stable and the event key does not change. Pure.
 */
export function captureBatchRef(accountId: string, batch: readonly ParsedMessage[]): string {
  const first = batch[0];
  return `CB-${createHash("sha256").update(`${accountId}|${first?.threadId ?? ""}|${first?.msgId ?? ""}`).digest("hex").slice(0, 6)}`;
}

/**
 * [2026-10-27 09:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B6 (doc 20 §1) — ONE owner_capture "file" event for the whole batch: items[N] = every attachment, each with
 * its own key `oc:<key>:<acct>:<msgId>:<i>` (unchanged); the event key = the first item's key, so a replayed batch enqueues 0 new rows. `overflow` = messages the batcher
 * cap dropped (TRAN_TIN_DON). Old fields (kind/url/file_name/msg_id) stay for a site that ignores the batch keys. null when the batch has no attachment. Pure.
 */
export function batchCaptureEvent(t: CaptureTarget, batch: readonly ParsedMessage[], now: Date, overflow = 0): OwnerCaptureEvent | null {
  const all = attachmentsOf(batch);
  if (!all.length) return null;
  const items = all.map((a, i) => {
    const key = captureKey(t.tenantId, t.accountId, a.msgId, a.index);
    return { ...a.item, i, key, message_id: a.msgId, name: a.item.file_name, ...(t.meetingTag ? { card: meetingCard(t.meetingTag) } : {}) };
  });
  return {
    event: "owner_capture",
    ...contractFields(t),
    idempotency_key: items[0]!.key,
    account_id: t.accountId,
    user_hash: t.userHash,
    trace_id: t.traceId,
    sent_at: now.toISOString(),
    kind: "file",
    origin: "owner_capture",
    batch_ref: captureBatchRef(t.accountId, batch),
    batch_total: items.length,
    overflow: Math.max(0, Math.floor(overflow)),
    items,
  };
}

/** BC-13: one outbox item per attachment. Returns how many were NEWLY queued (a replay returns 0). */
export async function captureOwnerFiles(t: CaptureTarget, batch: readonly ParsedMessage[], now = new Date()): Promise<number> {
  return (await captureOwnerFilesDetailed(t, batch, now)).queued;
}

/**
 * Same as captureOwnerFiles but tells apart "already queued by an earlier run" from "could not be queued at all".
 * [2026-10-27 09:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B6 — OWNER_CAPTURE_BATCH on (default) ⇒ one event for the batch, the counts are its items; off ⇒ one event per attachment (before).
 */
export async function captureOwnerFilesDetailed(
  t: CaptureTarget,
  batch: readonly ParsedMessage[],
  now = new Date(),
  opts: { batch?: boolean; overflow?: number } = {},
): Promise<{ queued: number; duplicate: number; failed: number }> {
  const r = { queued: 0, duplicate: 0, failed: 0 };
  if (opts.batch ?? ownerCaptureBatchOn()) {
    const ev = batchCaptureEvent(t, batch, now, opts.overflow ?? batchOverflowOf(batch));
    if (!ev) return r;
    r[await writeOutcome(t, ev)] += ev.items.length;
    return r;
  }
  for (const a of attachmentsOf(batch)) {
    const out = await writeOutcome(t, fileCaptureEvent(t, a, now));
    r[out]++;
  }
  return r;
}

/** [2026-10-27 09:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B6 — tuning OWNER_CAPTURE_BATCH (default on; a broken config never stops a capture) */
export function ownerCaptureBatchOn(): boolean {
  try {
    return getTuning("OWNER_CAPTURE_BATCH") !== false;
  } catch {
    return true;
  }
}

/** BC-14: `notebook_remember` - key anchored on the message that asked (+ call index) so a retried turn does not duplicate */
export async function captureOwnerRemember(
  t: CaptureTarget,
  input: { msgId: string; index: number; text: string; title?: string; /** [2026-10-18 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M2 */ card?: JournalCard },
  now = new Date(),
): Promise<"queued" | "duplicate" | "unavailable"> {
  if (!hubSinkEnabled() || t.tenantId <= 0) return "unavailable";
  const ok = await write(t, {
    event: "owner_capture",
    ...contractFields(t),
    idempotency_key: `${captureKey(t.tenantId, t.accountId, input.msgId, input.index)}:r`,
    account_id: t.accountId,
    user_hash: t.userHash,
    trace_id: t.traceId,
    sent_at: now.toISOString(),
    kind: "remember",
    items: [{ kind: "text", title_hint: (input.title ?? "").slice(0, 200), text: input.text.slice(0, 8000), ...(input.card ? { card: input.card } : {}) }],
  });
  return ok ? "queued" : "duplicate";
}

/**
 * [2026-10-12 09:46 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B8 — `journal_note`: thẻ do cell trích GẮN LẠI vào
 * item đã capture trước đó (file luôn đi trước, vì tool chạy TRONG lượt agent còn capture chạy TRƯỚC lượt - xem
 * message-turn-processor.ts). Khoá idempotency = khoá của chính file đó + `:card` - gọi lại (retry) không tạo thẻ trùng.
 */
export async function captureOwnerCard(
  t: CaptureTarget,
  input: { msgId: string; index: number; card: JournalCard },
  now = new Date(),
): Promise<"queued" | "duplicate" | "unavailable"> {
  if (!hubSinkEnabled() || t.tenantId <= 0) return "unavailable";
  const ok = await write(t, {
    event: "owner_capture",
    ...contractFields(t),
    contract: OWNER_CAPTURE_CARD_CONTRACT, // thẻ luôn 1.2.0 dù role là owner/staff
    idempotency_key: `${captureKey(t.tenantId, t.accountId, input.msgId, input.index)}:card`,
    account_id: t.accountId,
    user_hash: t.userHash,
    trace_id: t.traceId,
    sent_at: now.toISOString(),
    kind: "card",
    items: [{ msg_id: input.msgId, index: input.index, card: input.card }],
  });
  return ok ? "queued" : "duplicate";
}

/** "dd/mm" in the bot's time zone - the day the site files the capture under */
export function captureDayLabel(now: Date, timeZone: string): string {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone, day: "2-digit", month: "2-digit" });
  return f.format(now);
}

/**
 * "Ghi chú ngày dd/mm/yyyy" - tên sổ TẤT ĐỊNH theo mặc định `bizcity_kg_capture_notebook_grouping = day`
 * (`class-kg-channel-notebook-bridge.php` `capture_notebook_identity()`, PHASE-0.99 S99-P41). Lệch múi giờ với giờ
 * WP site (site dùng `current_time('Ymd')`, hàm này dùng giờ bot) là rủi ro ĐÃ CÓ TỪ TRƯỚC ở `captureDayLabel`, không
 * phải rủi ro mới - chỉ sai lệch quanh ranh giới nửa đêm, và đoán sai tên không làm mất file đã lưu.
 *
 * [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P45.
 */
export function captureNotebookName(now: Date, timeZone: string): string {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone, day: "2-digit", month: "2-digit", year: "numeric" });
  return `Ghi chú ngày ${f.format(now)}`;
}

/** Honest counterpart: the file(s) could NOT be queued, so the model must not say "đã lưu" */
export function captureFailedNoteLine(count: number): string {
  // [2026-11-14 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B3 (R-VAULT-FIRST: files go to the Vault, the user-facing word is "Kho tri thức")
  return `Hệ thống: ${count} tệp vừa gửi CHƯA được gửi đi lưu vào Kho tri thức (lỗi hệ thống). TUYỆT ĐỐI không nói "đã lưu" cho tệp đó; hãy nói thật là chưa lưu được và nhờ gửi lại sau.`;
}

/** Line the turn gives the model after BC-13 queued files (the agent confirms in its own words) */
export function captureNoteLine(count: number, day: string, role: TurnRole = "owner"): string {
  if (role === "staff") {
    // [2026-11-14 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B3 — Vault-first (S149-C3): the files go to Kho tri thức, not to a day notebook
    return `Hệ thống: ${count} tệp người này vừa gửi (ngày ${day}) đã được gửi đi lưu vào Kho tri thức của riêng họ. Hãy xác nhận ngắn gọn "đã lưu vào Kho tri thức" trong câu trả lời.`;
  }
  return `Hệ thống: ${count} tệp chủ tài khoản vừa gửi (ngày ${day}) đã được gửi đi lưu vào Kho tri thức. Hãy xác nhận ngắn gọn "đã lưu vào Kho tri thức" trong câu trả lời.`;
}

/**
 * Cùng vai trò `captureNoteLine`, nhưng nói TÊN SỔ tất định (`captureNotebookName`) thay vì chỉ ngày, và dạy sẵn câu
 * lệnh gọi lại sổ đó - dùng khi `captureStatusNoteOn()`. Way back (`CAPTURE_STATUS_NOTE=off`) quay về `captureNoteLine`
 * nguyên bản, bằng chữ, không đổi.
 *
 * [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P45.
 */
export function captureNoteLineNamed(count: number, _notebookName: string, role: TurnRole = "owner"): string {
  // [2026-11-14 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B3 — the day-notebook name is no longer said: files go Vault-first (S149-C3); the receipt carries the TL- codes to find them again
  if (role === "staff") {
    return `Hệ thống: ${count} tệp người này vừa gửi đã được gửi đi lưu vào Kho tri thức của riêng họ. Hãy xác nhận ngắn gọn đã lưu vào Kho tri thức trong câu trả lời, có thể gợi ý lần sau tìm lại bằng tên tệp hoặc mã TL- trong biên nhận.`;
  }
  // [2026-10-18 Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — chủ góp ý: câu trả lời khi nhận file phải MỞ ĐẦU bằng "đã lưu vào Zalo Second Brain", rồi mới gợi ý làm gì với file; không tự bịa kế hoạch/giao hàng.
  return `Hệ thống: ${count} tệp chủ tài khoản vừa gửi đã được gửi đi lưu vào Kho tri thức. Trả lời ĐÚNG hai phần, ngắn, tự nhiên: (1) mở đầu báo đã đưa tệp vào Kho tri thức (biên nhận chi tiết sẽ có ngay sau đó, đừng tự liệt kê mã hay kết quả lưu); (2) rồi hỏi Boss muốn làm gì với tệp này, gợi ý 2-3 việc hợp với tên/loại tệp (ví dụ tóm tắt, soạn bản mới theo mẫu này; KHÔNG gợi ý gửi cho ai đó). TUYỆT ĐỐI không tự hứa tạo file/Excel/checklist hay thời gian hoàn thành, không bịa nội dung tệp - chưa đọc thì chưa nói gì về nội dung; có thể nhắc lần sau tìm lại bằng tên tệp hoặc mã TL- trong biên nhận.`;
}

/** [2026-10-18 Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — câu cell trả lời chủ khi chỉ gửi tệp: báo đã đưa vào Zalo Second Brain TRƯỚC, rồi gợi ý việc tiếp theo. Thuần hàm. */
export function captureAckReply(names: readonly string[], _notebook: string, extra: { images?: number; overflow?: number } = {}): string {
  // [2026-11-14 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B3 — "Em đang lưu vào Kho tri thức của Boss": the day-notebook name ("sổ Ghi chú ngày …") is gone, files go Vault-first (S149-C3)
  // [2026-10-27 09:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B6 — one sentence for the WHOLE batch, photos included ("… và 2 ảnh"); messages the batcher cap dropped are said
  // honestly ("còn N tin em chưa nhận"). No images / no overflow ⇒ the text is byte-identical to before.
  const images = Math.max(0, Math.floor(extra.images ?? 0));
  const overflow = Math.max(0, Math.floor(extra.overflow ?? 0));
  const fileList = names.slice(0, 3).map((n) => `«${n.replace(/\s+/g, " ").trim().slice(0, 70)}»`).join(", ") + (names.length > 3 ? ` và ${names.length - 3} tệp nữa` : "");
  const withImages = images > 0 ? (fileList ? `${fileList} và ${images} ảnh` : `${images} ảnh`) : fileList;
  const list = withImages + (overflow > 0 ? ` (còn ${overflow} tin em chưa nhận kịp, Boss gửi lại giúp em)` : "");
  const exts = names.map((n) => (/\.([a-z0-9]+)$/i.exec(n.trim())?.[1] ?? "").toLowerCase());
  // [2026-10-24 10:22 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — chủ 10:07: không còn câu "Em đã đưa … ; biên nhận … sẽ báo" + "muốn em làm gì": file chữ được TỰ TÓM TẮT sau biên nhận
  // (scheduler/auto-summary.ts) nên câu mở đầu ngắn, đẹp; chỉ tệp không tự tóm tắt được (ảnh, âm thanh…) mới còn gợi ý việc tiếp theo. Cùng danh sách đuôi với site SUMMARIZE_EXT.
  const auto = exts.some((e) => AUTO_SUMMARY_EXTS.has(e));
  // [2026-10-25 01:22 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.137 S137-A12 (D137-2/10) — the receipt speaks the four step words of the one file bar (Ghi sổ · Đọc · Vào kho); the Bảng nhanh / TwinChat bar shows the same
  if (auto) {
    return [`📥 **Đã nhận** ${list}`, `Em đang lưu vào Kho tri thức của Boss — Ghi sổ ✓ · Đọc · Vào kho; biên nhận và 📝 tóm tắt gửi ngay sau đây.`].join("\n");
  }
  const hints: string[] = ["tóm tắt nội dung"];
  if (exts.some((e) => e === "docx" || e === "doc")) hints.push("soạn văn bản/hợp đồng mới theo mẫu này");
  if (exts.some((e) => e === "xlsx" || e === "xls" || e === "csv")) hints.push("đọc và tính số liệu trong bảng");
  // [2026-10-28 04:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 (chủ 28/10: "bỏ gợi ý muốn gửi cho ai đó") — no "gửi cho ai đó" suggestion on a receipt
  return [`📥 **Đã nhận** ${list}`, `Em đang lưu vào Kho tri thức của Boss — biên nhận gửi ngay sau đây.`, "", `Boss muốn em làm gì với tệp này? Ví dụ: ${hints.join(", ")}.`].join("\n");
}

/** [2026-10-24 10:22 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — đuôi file chữ mà cell tự tóm tắt (khớp BizCity_Zalo_Personal_Knowledge_Capture::SUMMARIZE_EXT ở site). */
export const AUTO_SUMMARY_EXTS: ReadonlySet<string> = new Set(["docx", "pdf", "xlsx", "xls", "pptx", "csv", "txt", "md"]);

/**
 * Dòng BỀN ghi thẳng vào LỊCH SỬ HỘI THOẠI thật (không chỉ system prompt của đúng một lượt như `axis.captureNote`) -
 * để một lượt SAU, không còn `captureNote` trong ngữ cảnh, vẫn còn thấy sự thật này khi đọc lại lịch sử. Ngoặc vuông
 * cùng quy ước với các dòng hệ thống khác đã ghi thẳng vào nội dung tin (vd `[File ... - định dạng chưa hỗ trợ đọc]`,
 * `media-store.ts`).
 *
 * [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P44 §1.3 doc 90.
 */
export function captureHistoryLine(count: number, _notebookName: string): string {
  // [2026-11-14 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B3 — files go Vault-first (S149-C3): the history line names Kho tri thức, not a day notebook
  return `[Hệ thống: đã lưu ${count} tệp vào Kho tri thức. Có thể tìm lại bằng tên tệp hoặc mã TL- trong biên nhận.]`;
}

/**
 * Tệp/ảnh/thoại vừa gửi NHƯNG công tắc lưu tệp đang TẮT cho đúng người này (K2, doc 90 §1.3) - không có gì để ghi
 * bền, nên lượt NÀY phải nói thật thay vì để model tự đoán hoặc im lặng rồi bịa một lý do khác (ca thật trong ảnh:
 * "chưa có công cụ..."). Chỉ gọi khi batch thật sự có tệp đính kèm (gọi khi không có tệp sẽ làm prompt lạc đề).
 *
 * [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P44 (K2).
 */
export function captureFilesOffLine(role: TurnRole = "owner"): string {
  if (role === "staff") {
    return 'Hệ thống: người này vừa gửi tệp/ảnh/tin thoại, nhưng tính năng tự lưu vào Kho tri thức đang TẮT cho họ. Nói thật là tệp NÀY CHƯA được tự lưu (đừng nói "đã lưu" hay bịa lý do khác); muốn bật, nhờ chủ tài khoản vào Bot Studio → số này → khối Owner Agent → bật "Lưu tệp vào sổ ghi chú" cho nhân sự này.';
  }
  return 'Hệ thống: chủ tài khoản vừa gửi tệp/ảnh/tin thoại, nhưng tính năng tự lưu vào Kho tri thức đang TẮT cho số này. Nói thật là tệp NÀY CHƯA được tự lưu (đừng nói "đã lưu" hay bịa lý do khác); muốn bật, vào Bot Studio → số này → khối Owner Agent → bật "Lưu tệp vào sổ ghi chú".';
}

