// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-17 11:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B1/B4 — tool gửi thay chủ: find_recipient (R0) · send_to_contact (nháp) · approve_outbound (gửi).
import { tool } from "ai";
import { z } from "zod";
import { botTimeZone, getTuning } from "../../config/runtime-tuning-settings.js";
import { listStoredDocuments, loadStoredDocument } from "../../conversation/media-store.js";
import { noteContractSent } from "../../contract-templates/send-note.js"; // [2026-10-17 11:36 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT3
import { shaOf, versionStoreFor } from "../../file-versions/version-record.js"; // [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] doc 82 §13
import { contractCardLines, mismatchedRecipients, readGeneratedMeta, sha256 } from "../../contract-templates/generated-meta.js"; // [2026-10-17 11:27 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT3
import { claimDraft, createDraft, finishDraft, listOpenDrafts, rejectDraft, type OutreachAttachment, type OutreachDraft, type OutreachRecipient } from "../../outreach/outreach-store.js";
import { signatureForAccount, withSignature } from "../../outreach/outreach-signature.js";
import { findRecipients, resolveRef, tachSoDienThoai } from "../../outreach/recipient-search.js";
import { zonedWallClockToUtc } from "../../shared/zone-time.js";
import { zaloOf } from "../channel-port.js";
import { chanDocCheoThread } from "./cross-thread-gate.js";
import { pickDocument } from "./owner-tools/read-file-tool.js";
import type { ToolContext } from "./tool-catalog-types.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { turnSiteScopeOf } from "../../brain-core/mcp/site-tools.js"; // [2026-10-21 10:37 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 W3/W4
import { brainApi, doorOf, JOURNAL_TOOL } from "../../brain-api/index.js"; // [2026-10-24 12:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B2
import { deliveryEntry } from "../../outreach/journal-delivery.js";
import { contractGoal, contractJobId } from "../../contract-templates/contract-job.js"; // [2026-10-21 11:32 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 R120-06
import type { RecipientOutcome } from "../../outreach/outreach-store.js";

/**
 * PHASE-0.120 - chủ nhắn riêng với số: "nhắn anh Nam là…", cell tra người → soạn NHÁP → chủ "gửi" → cell gửi (kèm chữ ký) → báo lại.
 * deliver-to-thread / directory-sync / first-contact nạp bằng import() lúc chạy: chúng kéo account-manager, mà account-manager
 * nạp lại catalog tool ⇒ import tĩnh ở đây là vòng import (TOOL_KEYS chưa khởi tạo).
 * Ba luật không có ngoại lệ:
 *   - chỉ chủ, chỉ chat riêng (`chanDocCheoThread`, cùng cổng với list_threads/read_thread);
 *   - không gửi lạnh: người chưa từng nhắn với số ⇒ không gửi, giữ nháp chờ họ nhắn tới rồi hỏi lại chủ (D120-16);
 *   - nháp tạo ở lượt nào thì KHÔNG được duyệt trong chính lượt đó: chữ "gửi" phải đến từ một tin sau của chủ (D120-2).
 */

export const MAX_RECIPIENTS = 5;
export const MAX_BODY_CHARS = 4000;
export const MAX_SCHEDULE_DAYS = 30;

const fmtWhen = (iso: string | null): string => (iso ? new Date(iso).toLocaleString("vi-VN", { timeZone: getTuning("BOT_TIMEZONE") }) : "chưa có tin");

export function createFindRecipientTool(ctx: ToolContext) {
  return tool({
    description:
      "CHỈ CHỦ TÀI KHOẢN, chỉ trong chat riêng. Tìm người / nhóm Zalo của số này theo tên (không cần dấu) để GỬI THAY chủ. " +
      "Trả về ứng viên kèm `ref` (dùng cho send_to_contact), loại, lần nhắn gần nhất và `reachable`. reachable=false nghĩa là người đó " +
      "CHƯA TỪNG nhắn với số - không gửi được, phải báo chủ. Tìm theo TÊN; chủ đưa kèm SỐ ĐIỆN THOẠI thì cứ truyền nguyên vào `query` (cell tự tách số, so với danh bạ rồi hỏi Zalo; số không bao giờ được đọc ra). Không có ứng viên ⇒ nói thật là không tìm thấy, không đoán.",
    inputSchema: z.object({
      query: z.string().min(1).max(80).describe("Tên người hoặc nhóm, vd 'Nam', 'chị Lan', 'nhóm Kinh doanh'"),
      kind: z.enum(["person", "group"]).optional().describe("Chỉ tìm người (person) hoặc chỉ nhóm (group); bỏ trống = cả hai"),
      limit: z.number().int().min(1).max(30).optional().describe("Số kết quả tối đa (mặc định 5). Chủ gửi cho NHIỀU nhóm cùng mẫu tên ('các nhóm Lớp học …') thì xin nhiều hơn"),
    }),
    execute: async ({ query, kind, limit }) => {
      const chan = chanDocCheoThread(ctx);
      if (chan) return chan;
      const { ensureDirectoryFresh } = await import("../../outreach/directory-sync.js");
      await ensureDirectoryFresh(ctx.account.id, ctx.port.zalo).catch(() => undefined);
      // Chủ hay gõ "Trang Hana 0973878338": tách số ra khỏi từ khoá; tên tra theo tên, số tra theo (1) số bạn bè lưu ẩn trong danh bạ,
      // (2) số contact tự khai, (3) hỏi Zalo (findUser) khi (1)(2) không ra. Số CHỈ dùng để so khớp - không bao giờ in ra.
      const { name: tenKhongSo, hadPhone, phoneDigits } = tachSoDienThoai(query);
      const q = tenKhongSo.replace(/^(anh|chị|chi|em|cô|co|chú|chu|bác|bac|bạn|ban|nhóm|nhom)\s+/i, "").trim() || tenKhongSo;
      const base = { accountId: ctx.account.id, ownerThreadId: ctx.message.senderId, kind, ...(limit ? { limit } : {}) };
      let found = q ? await findRecipients({ ...base, query: q }) : [];
      let approx = false;
      let zaloNote = "";
      if (found.length === 0) {
        // Không khớp đủ tên (hoặc chỉ có số): liệt kê người GẦN GIỐNG (khớp một phần tên) và người trùng số chủ đưa,
        // để chủ chọn thay vì bị hỏi ngược.
        found = await findRecipients({ ...base, query: q || "-", loose: true, phoneDigits });
        if (hadPhone && kind !== "group" && !found.some((c) => c.approx === "phone") && ctx.port.zalo) {
          const { lookupPhoneOnZalo, zaloFinder } = await import("../../outreach/phone-lookup.js");
          const lk = await lookupPhoneOnZalo({ accountId: ctx.account.id, phoneDigits, now: new Date() }, zaloFinder(ctx.port.zalo));
          if (lk.status === "found") found = await findRecipients({ ...base, query: q || "-", loose: true, phoneDigits, zaloHit: lk.hit });
          else
            zaloNote =
              lk.status === "capped" ? " Hôm nay đã hết lượt tra số điện thoại trên Zalo."
              : lk.status === "off" ? " Tra số điện thoại trên Zalo đang tắt."
              : lk.status === "none" ? " Đã hỏi Zalo: không có tài khoản nào dùng số đó (hoặc người đó tắt cho tìm theo số)."
              : " Hỏi Zalo theo số bị lỗi, thử lại sau.";
        }
        approx = found.length > 0;
      }
      if (found.length === 0) {
        return {
          ok: true,
          candidates: [],
          note:
            (q ? `Không thấy ai/nhóm nào tên "${q}", kể cả khớp một phần tên, trong danh bạ hay tin nhắn của số này.` : "Không có ai trong danh bạ hay tin nhắn của số này trùng số điện thoại chủ đưa.") +
            zaloNote +
            " Nói đúng như vậy với chủ; KHÔNG đoán. Đừng đọc lại số điện thoại. Nhờ chủ cho tên đúng như trong danh bạ Zalo nếu cần.",
        };
      }
      return {
        ok: true,
        candidates: found.map((c) => ({
          ref: c.ref,
          name: c.name,
          kind: c.kind === "group" ? "nhóm" : "người",
          reachable: c.reachable,
          last_message: fmtWhen(c.lastAt),
          ...(c.memberCount ? { members: c.memberCount } : {}),
          ...(c.approx
            ? { match: c.viaZalo ? "Zalo tra ra theo số điện thoại chủ đưa - KHÔNG nằm trong danh bạ / hội thoại của số này" : c.approx === "phone" ? "trùng số điện thoại chủ đưa" : "gần giống tên (khớp một phần)" }
            : {}),
        })),
        note: approx
          ? `KHÔNG có ai tên đúng "${q || "…"}". Đây là những người GẦN GIỐNG / trùng số chủ đưa: liệt kê đánh số (tên, loại, lần nhắn gần nhất, đã nhắn hay chưa) và hỏi chủ đó có phải người mình cần không. ` +
            "TUYỆT ĐỐI không tự chọn thay chủ, không gọi send_to_contact khi chủ chưa xác nhận đúng người. Không đọc ra số điện thoại. " +
            "Người do Zalo tra ra theo số mà chưa từng nhắn với số này (reachable=false) thì CHƯA gửi được: nói rõ cho chủ biết đã thấy tên người đó trên Zalo, và cần người đó nhắn tới số này trước."
          : "Nhiều ứng viên ⇒ đánh số liệt kê (tên, loại, lần nhắn gần nhất) và hỏi chủ chọn ai. Một ứng viên khớp rõ ⇒ đi thẳng tới send_to_contact. " +
            "reachable=false ⇒ vẫn gọi send_to_contact được: cell sẽ KHÔNG gửi mà giữ nháp và báo đúng lý do.",
      };
    },
  });
}

/** Giờ hẹn: cùng hai dạng an toàn như schedule_task - KHÔNG nhận chuỗi datetime tự do (bẫy lệch múi giờ) */
const sendAtSchema = z
  .union([
    z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("YYYY-MM-DD theo giờ Việt Nam"), time: z.string().regex(/^\d{2}:\d{2}$/).describe("HH:mm 24h") }),
    z.object({ in_minutes: z.number().int().min(1).max(MAX_SCHEDULE_DAYS * 24 * 60).describe("Số phút kể từ bây giờ") }),
  ])
  .optional()
  .describe("Hẹn giờ gửi (chỉ tin CHỮ). Bỏ trống = gửi ngay khi chủ duyệt");

export const sendToContactSchema = z.object({
  refs: z.array(z.string().min(2).max(20)).min(1).max(MAX_RECIPIENTS).describe("ref của người nhận (từ find_recipient), tối đa 5"),
  text: z.string().min(1).max(MAX_BODY_CHARS).describe("Nội dung tin chung, đúng ý chủ"),
  personal: z
    .array(z.object({ ref: z.string().min(2).max(20), text: z.string().min(1).max(MAX_BODY_CHARS) }))
    .max(MAX_RECIPIENTS)
    .optional()
    .describe("Nội dung RIÊNG cho từng người (gọi đúng tên, nhắc đúng chuyện của họ) khi gửi nhiều người; người không có ở đây nhận `text`"),
  confirm_recipient_mismatch: z.boolean().optional().describe("Chỉ khi file là HỢP ĐỒNG và tool đã báo tên bên B khác người nhận: true = chủ ĐÃ xác nhận vẫn gửi cho người này"),
  attachment: z.string().max(200).optional().describe("Một phần TÊN FILE cần gửi kèm (file em vừa soạn hoặc chủ đã gửi trong chat này)"),
  send_at: sendAtSchema,
});

/** Giờ hẹn → ISO UTC, hoặc lý do từ chối; null = gửi ngay */
export function resolveSendAt(v: z.infer<typeof sendAtSchema>, now: Date, tz: string): { iso: string } | { error: string } | null {
  if (!v) return null;
  const iso = "in_minutes" in v ? new Date(now.getTime() + v.in_minutes * 60_000).toISOString() : zonedWallClockToUtc(v.date, v.time, tz);
  if (!iso) return { error: "Ngày giờ không hợp lệ." };
  const ms = Date.parse(iso) - now.getTime();
  if (ms < 60_000) return { error: "Giờ hẹn đã qua hoặc quá sát - muốn gửi ngay thì bỏ send_at." };
  if (ms > MAX_SCHEDULE_DAYS * 86_400_000) return { error: `Chỉ hẹn trong vòng ${MAX_SCHEDULE_DAYS} ngày.` };
  return { iso };
}

function previewOf(d: OutreachDraft): string {
  const lines: string[] = [];
  const shared = d.recipients.filter((r) => !r.body);
  if (shared.length > 0) lines.push(`→ ${shared.map((r) => r.name).join(", ")}:\n${withSignature(d.body, d.signature)}`);
  for (const r of d.recipients) if (r.body) lines.push(`→ ${r.name}:\n${withSignature(r.body, d.signature)}`);
  if (d.attachment) lines.push(`📎 kèm file: ${d.attachment.fileName}`);
  if (d.sendAt) lines.push(`⏰ gửi lúc: ${fmtWhen(d.sendAt)}`);
  lines.push(`[mã nháp ${d.code}]`);
  return lines.join("\n\n");
}

export function createSendToContactTool(ctx: ToolContext) {
  return tool({
    description:
      "CHỈ CHỦ TÀI KHOẢN, chỉ trong chat riêng. Soạn NHÁP tin gửi thay chủ cho 1-5 người/nhóm (ref lấy từ find_recipient), có thể kèm MỘT file " +
      "(file vừa soạn hoặc chủ đã gửi trong chat này) hoặc hẹn giờ gửi (chỉ tin chữ). KHÔNG gửi gì: trả bản xem trước (đã kèm chữ ký trợ lý) để chủ duyệt. " +
      "Gửi nhiều người thì viết `personal` riêng từng người (gọi đúng tên) thay vì một câu y hệt cho tất cả. " +
      "Sau đó hiện NGUYÊN VĂN preview và hỏi \"gửi\" / \"sửa: …\" / \"huỷ\". KHÔNG tự thêm chữ ký (cell tự thêm).",
    inputSchema: sendToContactSchema,
    execute: async ({ refs, text, personal, attachment, send_at, confirm_recipient_mismatch }) => {
      const chan = chanDocCheoThread(ctx);
      if (chan) return chan;
      const owner = ctx.message.senderId;
      const now = new Date();
      const when = resolveSendAt(send_at, now, getTuning("BOT_TIMEZONE"));
      if (when && "error" in when) return ketQuaLoi(when.error);
      if (when && attachment) return ketQuaLoi("Hẹn giờ chỉ dùng cho tin chữ. Muốn gửi file thì gửi ngay (bỏ send_at), hoặc hẹn tin chữ nhắc người nhận.");

      let att: OutreachAttachment | null = null;
      if (attachment !== undefined) {
        const pick = pickDocument(listStoredDocuments(ctx.account.id, ctx.message.threadId), { file_name: attachment });
        if (!pick.chosen) {
          return ketQuaLoi(
            pick.reason === "none_stored"
              ? "Chưa có file nào trong chat này để gửi kèm. Nhờ chủ gửi file vào đây (hoặc em soạn file trước) rồi làm lại."
              : `Không thấy file khớp "${attachment}". Các file đang có: ${pick.others.slice(0, 5).map((x) => x.fileName).join(", ")}.`,
          );
        }
        att = { relPath: pick.chosen.relPath, fileName: pick.chosen.fileName };
      }

      const bodies = new Map((personal ?? []).map((p) => [p.ref.trim(), p.text.trim()]));
      const reachable: OutreachRecipient[] = [];
      const cold: OutreachRecipient[] = [];
      for (const r of [...new Set(refs.map((x) => x.trim()))]) {
        const e = resolveRef(r, ctx.account.id, owner);
        if (!e) return ketQuaLoi(`ref "${r}" không còn hiệu lực (hết hạn 10 phút hoặc không phải của cuộc trò chuyện này). Gọi lại find_recipient.`);
        const body = bodies.get(r);
        (e.reachable ? reachable : cold).push({ threadId: e.threadId, threadType: e.threadType, name: e.name, ...(body ? { body } : {}) });
      }
      // [2026-10-17 11:27 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT3 (doc 70 BR-7/BR-9): file là HỢP ĐỒNG do cell soạn ⇒ thẻ hợp đồng; tên bên B không liên quan người nhận ⇒ hỏi lại trước khi tạo nháp
      let contractCard: string[] | undefined;
      if (att) {
        const bytes = loadStoredDocument(att.relPath);
        const meta = bytes ? readGeneratedMeta(ctx.account.id, sha256(bytes)) : null;
        if (meta) {
          const wrong = mismatchedRecipients(meta.party, [...reachable, ...cold].map((x) => x.name), meta.parties ?? []); // [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] doc 82 §12 C4 — bên A hoặc bên B đều là người nhận đúng
          if (wrong.length > 0 && !confirm_recipient_mismatch) {
            return ketQuaLoi(`Hợp đồng này lập cho «${meta.party || (meta.parties ?? []).join(" / ")}» nhưng người nhận là ${wrong.map((n) => `«${n}»`).join(", ")}. Hỏi chủ: gửi đúng người này không? Chủ xác nhận thì gọi lại với confirm_recipient_mismatch=true; không thì tìm lại người nhận.`);
          }
          contractCard = contractCardLines(meta);
        }
      }
      const signature = await signatureForAccount(ctx.account.id, ctx.account.ownerUserId ?? owner);
      const ttl = getTuning("OUTREACH_DRAFT_TTL_MINUTES");
      const base = { accountId: ctx.account.id, ownerThreadId: owner, body: text.trim(), signature, attachment: att, sendAt: when?.iso ?? "", createdTurnId: ctx.turnId, now };
      const out: Record<string, unknown> = { ok: true };
      if (contractCard) out.contract_card = `Đọc cho chủ NGUYÊN VĂN thẻ hợp đồng này cùng bản xem trước (chủ duyệt tên khách, số tiền, ngày): ${contractCard.join(" | ")}`;
      if (reachable.length > 0) {
        const d = await createDraft({ ...base, recipients: reachable, status: "pending", ttlMinutes: ttl });
        out.draft = { code: d.code, preview: previewOf(d), expires_in_minutes: ttl };
        out.next = "Hiện nguyên văn preview cho chủ rồi hỏi \"gửi\" để gửi. TUYỆT ĐỐI không gọi approve_outbound trong lượt này - phải đợi chủ trả lời.";
      }
      if (cold.length > 0) {
        const w = await createDraft({ ...base, recipients: cold, status: "waiting_first_contact", ttlMinutes: Math.max(ttl, 24 * 60) });
        (await import("../../outreach/first-contact.js")).markAccountHasWaitingDraft(ctx.account.id);
        out.not_sent_never_messaged = {
          names: cold.map((x) => x.name),
          held_code: w.code,
          tell_owner:
            `${cold.map((x) => x.name).join(", ")} có trong danh bạ nhưng CHƯA TỪNG nhắn tin với số này, nên em không gửi được (Zalo dễ coi là tin rác và khoá số). ` +
            "Boss nhờ người đó nhắn một tin bất kỳ tới số này (hoặc tự nhắn họ bằng điện thoại); khi họ nhắn tới em sẽ hỏi lại trước khi gửi nội dung đã soạn.",
        };
      }
      return out;
    },
  });
}

export function createApproveOutboundTool(ctx: ToolContext) {
  return tool({
    description:
      "CHỈ CHỦ TÀI KHOẢN, chỉ trong chat riêng. Gọi KHI VÀ CHỈ KHI chủ vừa trả lời đồng ý (\"gửi\", \"ok\", \"gửi đi\") hoặc từ chối (\"huỷ\") một nháp gửi thay ĐÃ hiện ở lượt trước. " +
      "decision=send gửi thật (kèm chữ ký; nháp có giờ hẹn thì đặt lịch), decision=cancel bỏ nháp. Có nhiều nháp đang chờ thì truyền `code`. Muốn SỬA thì soạn lại bằng send_to_contact.",
    inputSchema: z.object({
      decision: z.enum(["send", "cancel"]),
      code: z.string().max(12).optional().describe("Mã nháp (4 ký tự) khi có nhiều nháp đang chờ"),
    }),
    execute: async ({ decision, code }) => {
      const chan = chanDocCheoThread(ctx);
      if (chan) return chan;
      const now = new Date();
      const open = await listOpenDrafts(ctx.account.id, ctx.message.senderId, now);
      if (open.length === 0) return ketQuaLoi("Không có nháp gửi thay nào đang chờ (có thể đã hết hạn hoặc đã gửi). Hỏi chủ có muốn soạn lại không.");
      const wanted = (code ?? "").trim().toUpperCase();
      const d = wanted ? open.find((x) => x.code === wanted) : open.length === 1 ? open[0] : undefined;
      if (!d) {
        return ketQuaLoi(
          `Có ${open.length} nháp đang chờ, cần mã: ` + open.map((x) => `${x.code} (gửi ${x.recipients.map((r) => r.name).join(", ")})`).join("; ") + ". Hỏi chủ muốn duyệt nháp nào.",
        );
      }
      if (ctx.turnId !== undefined && d.createdTurnId !== 0 && d.createdTurnId === ctx.turnId) {
        return ketQuaLoi("Nháp vừa được tạo trong chính lượt này - chưa có lời duyệt của chủ. Hiện nháp và đợi chủ trả lời \"gửi\".");
      }
      if (decision === "cancel") {
        await rejectDraft(d.id, now);
        return { ok: true, cancelled: d.code };
      }
      if (!(await claimDraft(d.id, now))) return ketQuaLoi("Nháp này vừa được xử lý ở lượt khác hoặc đã hết hạn.");
      const dispatch = await import("../../outreach/outreach-dispatch.js");
      const results = d.sendAt ? await dispatch.scheduleDraft(d) : await dispatch.sendDraftNow(d, zaloOf(ctx), now);
      const done = results.filter((x) => x.status === "sent" || x.status === "scheduled").length;
      const status = d.sendAt ? (done > 0 ? "scheduled" : "failed") : done === results.length ? "sent" : done === 0 ? "failed" : "partial";
      const firstBad = results.find((x) => x.status === "blocked" || x.status === "failed");
      await finishDraft(d.id, status, results, (firstBad?.reason ?? "").slice(0, 60));
      // [2026-10-21 10:37 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 W3/W4 (doc 90 R120-01/02/05/06) — a sent file = ONE job + ONE product row with its recipients (delivered_to) in the owner's journal;
      // the free-text notebook line below stays only as the way back for a site without journal.record
      if (!(await journalDelivery(ctx, d, results)))
        await noteContractSent(ctx.account.id, d.attachment, results, ctx.axis); // [2026-10-17 11:36 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT3: hợp đồng do cell soạn đã gửi thật ⇒ một dòng vào notebook (không ném lỗi)
      // [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] doc 82 §13 FV-3 — bản nào đã gửi cho ai (sổ phiên bản; "lịch sử sửa" hiện "đã gửi: …")
      try {
        const sentTo = results.filter((x) => x.status === "sent").map((x) => x.name);
        const bytes = d.attachment && sentTo.length > 0 ? loadStoredDocument(d.attachment.relPath) : null;
        if (bytes) for (const n of sentTo) versionStoreFor(ctx.account.id).markSent(shaOf(bytes), n, new Date().toISOString());
      } catch {
        /* chỉ mất dấu "đã gửi" trong lịch sử */
      }
      return {
        ok: done > 0,
        code: d.code,
        results: results.map((x) => ({
          name: x.name,
          status: x.status === "sent" ? "đã gửi" : x.status === "scheduled" ? `đã hẹn ${fmtWhen(d.sendAt)}` : "chưa gửi",
          ...(x.reason ? { reason: x.reason } : {}),
        })),
        note: "Báo chủ ngắn gọn ai đã nhận / đã hẹn, ai chưa và vì sao (đúng lý do trong reason).",
      };
    },
  });
}


/** [2026-10-21 10:37 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 W3/W4 — journal.record of one delivered draft (true = recorded); never throws (a ledger hiccup never breaks the report to the owner) */
async function journalDelivery(ctx: ToolContext, d: OutreachDraft, results: readonly RecipientOutcome[]): Promise<boolean> {
  try {
    const axis = ctx.axis;
    // [2026-10-24 12:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B2 — door + record through brain-api
    if (!axis || !d.attachment || doorOf(axis.siteTools, null, JOURNAL_TOOL.record).state !== "ready") return false;
    const scope = turnSiteScopeOf(axis, ctx.isolated === true, JOURNAL_TOOL.record);
    if (!scope) return false;
    const bytes = loadStoredDocument(d.attachment.relPath);
    const fileSha = bytes ? sha256(bytes) : "";
    const meta = bytes ? readGeneratedMeta(ctx.account.id, fileSha) : null;
    const at = new Intl.DateTimeFormat("vi-VN", { timeZone: botTimeZone(), dateStyle: "short", timeStyle: "short" }).format(new Date());
    // [2026-10-21 11:32 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 R120-06 — a cell-composed contract is sent under the SAME JB- as its draft
    const contractJob = meta ? { job_id: contractJobId(ctx.account.id, meta, fileSha), goal: contractGoal(meta) } : null;
    const entry = deliveryEntry(d, results, at, meta ? contractCardLines(meta) : [], contractJob);
    if (!entry) return false;
    const o = await brainApi.record(scope, { entries: [entry as unknown as Record<string, unknown>] }, { axis });
    // [2026-10-24 06:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-E3 — bytes that came out of send_document (TL-…@v<n> pinned by sha) ⇒ one delivery-evidence@1 per real recipient (h:… ref); detached
    if (fileSha) void import("../../brain-api/evidence-record.js").then(async (ev) => { const v = ev.sentDocOf(fileSha); if (v) for (const to of entry.delivered_to) await ev.bizcityRecordDelivery(scope, { versionRef: v, recipientRef: to, sha256: fileSha, jobId: entry.job.job_id }); }).catch(() => false);
    return o.ok && o.entries.length === 1;
  } catch {
    return false;
  }
}
