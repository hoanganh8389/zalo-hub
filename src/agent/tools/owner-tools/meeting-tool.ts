// @axis twin-agent-axis@1 tool meeting
/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-18 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M2…M5 (doc 80 §3, Q121-27/28/31) — cuộc họp: mở → gom → biên bản nháp → chủ đồng ý ⇒ sổ + nhắc việc.
//
// Luồng (một chat 1-1 của chủ/nhân sự):
//   start  "bắt đầu họp <chủ đề>" ⇒ mở phiên (≤ 3 giờ). Từ đó mọi chữ / thoại (đã phiên âm) / ảnh / tệp người đó gửi được gom
//          (meeting-gather.ts) và tệp gửi lên site mang tag của cuộc họp.
//   end    "kết thúc họp" ⇒ đọc chữ trong ảnh (≤ 8 ảnh, "mắt thuê" sẵn có), gửi ghi chú + chữ đọc được lên sổ (một dòng common.note mang
//          tag), trả TƯ LIỆU cho model soạn biên bản NHÁP (chưa ghi gì vào sổ biên bản).
//   save   chủ đồng ý ở tin SAU ⇒ một dòng task.minutes (derived_from = các dòng mang tag), mỗi việc cần làm một dòng task.item
//          (derived_from = biên bản) và việc có hạn ⇒ lịch nhắc 08:00 ngày hạn (Q121-28). Cùng tin với bản nháp ⇒ từ chối.
//   cancel huỷ (tệp đã lưu vẫn ở sổ ngày như mọi tệp khác).
import { JOB_ID_RE } from "../../../sheets/journal-map.js";
import { tool } from "ai";
import { z } from "zod";
import { botTimeZone, getTuning } from "../../../config/runtime-tuning-settings.js";
import { loadStoredImage } from "../../../conversation/media-store.js";
import { turnSiteScopeOf } from "../../../brain-core/mcp/site-tools.js";
import type { HubMcpResult } from "../../../brain-core/mcp/hub-mcp-client.js";
import { brainApi, doorOf, JOURNAL_TOOL, type BrainCall, type BrainError } from "../../../brain-api/index.js"; // [2026-10-24 12:48 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B2
import { parseSchedule } from "../../../scheduler/schedule-parser.js";
import { getDateTimeParts } from "../../../shared/current-datetime.js";
import {
  awaitingSaveMeeting,
  cancelMeeting,
  collectingMeeting,
  endableMeeting,
  endMeeting,
  getMeeting,
  markMeetingSaved,
  meetingItemsOf,
  addMeetingItems,
  redraftMeeting,
  startMeeting,
  type MeetingItem,
  type MeetingSession,
} from "../../../meeting/meeting-store.js";
import { captureOwnerRemember, meetingCard } from "../../owner-capture.js";
import { clearMeetingLapse, scheduleMeetingLapse } from "../../../meeting/meeting-reminder.js"; // [2026-10-18 11:42 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3
import { readPack, type DocIndexItem } from "../../../brain-core/packs/store.js";
import { docScopeOf } from "./notebook-search-tool.js";
import { isAgentRole } from "../../turn-role.js";
import { askAboutImage } from "../../vision-sidecar.js";
import { interpretMcpResult, toolErrorText, failText } from "../mcp-result.js";
import { recordSiteCall } from "../site-call-ledger.js";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";

/** mode notebook; ghi sổ + đặt nhắc ⇒ nhóm hành động */
export const MEETING_GATE = { mode: "notebook", group: "action" } as const;
export const MEETING_SAVE_EXECUTOR = "meeting.minutes.save";
export const MEETING_OCR_MAX = 8;
export const MEETING_MATERIAL_MAX = 24_000;
const RECORD_TOOL = JOURNAL_TOOL.record;
/** [2026-10-24 12:48 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B2 — a brain-api error ⇒ the raw site result the ledger / failText expect (a door refusal has none ⇒ a synthetic site refusal) */
const rawOf = (e: BrainError): HubMcpResult => e.raw ?? { ok: false, kind: "site", code: e.code, status: 0, message: e.message, hint: e.hint };
const REMIND_TIME = "08:00";

const OCR_PROMPT =
  "Ảnh chụp trong một cuộc họp (bảng, giấy ghi tay, slide, tài liệu). Chép lại NGUYÊN VĂN mọi chữ và số đọc được, giữ thứ tự dòng; " +
  "chữ viết tay khó đọc thì ghi [không rõ]. Không tóm tắt, không thêm ý. Ảnh không có chữ thì trả lời đúng một chữ: KHÔNG_CO_CHU";

type Scope = NonNullable<ReturnType<typeof turnSiteScopeOf>>;
export type MeetingToolDeps = {
  scopeOf?: typeof turnSiteScopeOf;
  callSite?: (scope: Scope, name: string, args: Record<string, unknown>, readOnly: boolean) => Promise<HubMcpResult>;
  /** chữ đọc được trong một ảnh đã lưu ("" = không có chữ / không đọc được) */
  ocr?: (localPath: string) => Promise<string>;
  remember?: typeof captureOwnerRemember;
  now?: () => Date;
  /** [2026-10-18 11:42 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3 — tin nhắc hết giờ gom (tiêm được cho test) */
  lapse?: { schedule: typeof scheduleMeetingLapse; clear: typeof clearMeetingLapse };
  /** [2026-10-18 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3 — sổ tài liệu của người hỏi (gói doc_index); null = chưa có gói */
  docIndex?: () => Promise<DocIndexItem[] | null>;
};

type Ctx = Pick<ToolContext, "axis" | "isolated" | "batch" | "message" | "account" | "turnId">;

const actionItem = z.object({
  task: z.string().trim().min(2).max(200),
  assignee: z.string().trim().max(80).optional().describe("Người phụ trách (tên như trong cuộc họp)"),
  due_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Hạn YYYY-MM-DD; có hạn ⇒ nhắc 08:00 ngày đó"),
});

const DESC =
  'Cuộc họp của chủ/nhân sự trong chat này. action "start" khi chủ nói "bắt đầu họp …" (topic = chủ đề); "status" xem đang gom gì; ' +
  '"end" khi chủ nói "kết thúc / xong họp" ⇒ nhận tư liệu (ghi chú, ghi âm đã phiên âm, chữ trong ảnh, tệp) để soạn BIÊN BẢN NHÁP gửi chủ duyệt; ' +
  '"save" CHỈ khi chủ đã đồng ý bản nháp ở tin SAU (kèm summary, decisions, action_items) ⇒ ghi sổ biên bản + việc cần làm + lịch nhắc; "cancel" huỷ cuộc họp; ' +
  '"group" khi chủ nhờ gom các tài liệu ĐÃ gửi (doc_codes TL-/JE- trong sổ) thành một cuộc họp ⇒ nhận tư liệu để soạn nháp như "end".';

export function createMeetingTool(ctx: Ctx, deps: MeetingToolDeps = {}) {
  const now = deps.now ?? (() => new Date());
  return tool({
    description: DESC,
    inputSchema: z.object({
      action: z.enum(["start", "status", "end", "save", "cancel", "group"]),
      topic: z.string().trim().max(180).optional().describe('Chủ đề cuộc họp (action "start" / "group")'),
      doc_codes: z.array(z.string().trim().min(2).max(24)).max(30).default([]).describe('action "group": mã các tài liệu ĐÃ có trong sổ (TL-123 / JE-45) gom thành một cuộc họp'),
      title: z.string().trim().max(200).optional().describe('Tiêu đề biên bản (action "save"; bỏ trống = "Biên bản họp <chủ đề>")'),
      summary: z.string().trim().max(600).optional().describe('Tóm tắt 2-5 câu của biên bản ĐÃ được chủ đồng ý (action "save")'),
      participants: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
      decisions: z.array(z.string().trim().min(2).max(300)).max(20).default([]),
      action_items: z.array(actionItem).max(19).default([]),
    }),
    execute: async (input) => {
      const axis = ctx.axis;
      if (!axis || !isAgentRole(axis.role) || !axis.userHash) return ketQuaLoi("Chỉ chủ tài khoản hoặc nhân sự mới mở / lưu cuộc họp được.");
      if (ctx.message.isGroup) return ketQuaLoi("Cuộc họp chỉ ghi trong chat riêng 1-1 với trợ lý, không ghi trong nhóm.");
      const threadId = ctx.message.threadId;
      const t = now();
      try {
        if (input.action === "start") return await doStart(ctx, deps, threadId, input.topic ?? "", t);
        if (input.action === "status") return await doStatus(ctx.account.id, threadId, t);
        if (input.action === "cancel") {
          const s = (await endableMeeting(ctx.account.id, threadId, t)) ?? (await awaitingSaveMeeting(ctx.account.id, threadId, t));
          if (!s || !(await cancelMeeting(s.id, t))) return ketQuaLoi("Không có cuộc họp nào đang mở để huỷ.");
          await (deps.lapse?.clear ?? clearMeetingLapse)(ctx.account.id, threadId, s.id);
          return `Đã huỷ cuộc họp "${s.topic || "không tên"}". Ảnh / tệp đã gửi vẫn nằm trong sổ ngày như bình thường.`;
        }
        if (input.action === "end") return await doEnd(ctx, deps, threadId, t);
        if (input.action === "group") return await doGroup(ctx, deps, threadId, input.topic ?? "", input.doc_codes, t);
        return await doSave(ctx, deps, threadId, input, t);
      } catch (err) {
        return ketQuaLoi(`Cuộc họp lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}

function countsOf(items: readonly MeetingItem[]): string {
  const n = (k: MeetingItem["t"]) => items.filter((x) => x.t === k).length;
  const parts = [`${n("text")} ghi chú`, `${n("audio")} ghi âm`, `${n("image")} ảnh`, `${n("file")} tệp`].filter((p) => !p.startsWith("0 "));
  return parts.join(", ") || "chưa có mục nào";
}

async function doStart(ctx: Ctx, deps: MeetingToolDeps, threadId: string, topic: string, t: Date): Promise<string> {
  const axis = ctx.axis!;
  const { session, existed } = await startMeeting({ accountId: ctx.account.id, threadId, userHash: axis.userHash, topic, now: t, timeZone: botTimeZone() });
  if (existed) return `Đang có cuộc họp "${session.topic || "không tên"}" mở từ trước (${countsOf(session.items)}) - tiếp tục gom vào cuộc họp đó, không mở cuộc mới.`;
  // tin của chính lượt mở họp (vd ghi âm kèm "họp …") cũng là tư liệu
  const items = meetingItemsOf(ctx.batch ?? [], t);
  if (items.length > 0) await addMeetingItems(session.id, items, t);
  // [2026-10-18 11:42 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3 — hết 3 giờ mà chưa kết thúc ⇒ một tin nhắc trong chat này
  const reminded = await (deps.lapse?.schedule ?? scheduleMeetingLapse)(session, { threadType: ctx.message.threadType, senderId: ctx.message.senderId }, t);
  return (
    (reminded ? "" : "(Chat này đã đủ số lịch nên không đặt tin nhắc hết giờ họp.) ") +
    `Đã mở cuộc họp "${session.topic || "không tên"}" (gom tối đa 3 giờ). Từ giờ ghi chú, ghi âm, ảnh, tệp chủ gửi trong chat này đều vào cuộc họp. ` +
    'Báo chủ ngắn gọn: cứ gửi, khi xong nói "kết thúc họp" để trợ lý soạn biên bản.'
  );
}

async function doStatus(accountId: string, threadId: string, t: Date): Promise<string> {
  const open = await endableMeeting(accountId, threadId, t);
  if (open) {
    const collecting = !!(await collectingMeeting(accountId, threadId, t));
    return `Cuộc họp "${open.topic || "không tên"}" đang mở: ${countsOf(open.items)}.${collecting ? "" : " Đã quá 3 giờ nên không gom thêm; nói \"kết thúc họp\" để soạn biên bản."}`;
  }
  const waiting = await awaitingSaveMeeting(accountId, threadId, t);
  if (waiting) return `Cuộc họp "${waiting.topic || "không tên"}" đã kết thúc, biên bản nháp đang chờ chủ đồng ý để lưu.`;
  return "Không có cuộc họp nào đang mở trong chat này.";
}

function hhmm(iso: string): string {
  return getDateTimeParts(botTimeZone(), new Date(iso)).time;
}

/** Tư liệu cho model soạn biên bản (pure trừ OCR đã làm sẵn), cắt ≤ MEETING_MATERIAL_MAX */
export function meetingMaterials(s: Pick<MeetingSession, "topic" | "startedAt" | "items">, ocr: ReadonlyMap<string, string>): string {
  const lines: string[] = [`Cuộc họp: ${s.topic || "không tên"} - bắt đầu ${hhmm(s.startedAt)}`];
  for (const it of s.items) {
    const at = hhmm(it.at);
    if (it.t === "text" && it.text) lines.push(`[${at} ghi chú] ${it.text}`);
    else if (it.t === "audio") lines.push(`[${at} ghi âm] ${it.text ? it.text : "(chưa phiên âm được)"}`);
    else if (it.t === "file" && it.code) lines.push(`[tài liệu ${it.code} ${it.name || ""}] ${it.text ? it.text.slice(0, 3000) : "(chưa có tóm tắt - đọc bằng read_document nếu cần)"}`);
    else if (it.t === "file") lines.push(`[${at} tệp ${it.name || ""}] ${it.text ? it.text.slice(0, 3000) : "(chưa đọc được nội dung)"}`);
    else if (it.t === "image") {
      const txt = it.localPath ? ocr.get(it.localPath) : undefined;
      lines.push(txt ? `[${at} ảnh - chữ đọc được] ${txt}` : `[${at} ảnh] (không có chữ / chưa đọc)`);
    }
  }
  const out = lines.join("\n");
  return out.length > MEETING_MATERIAL_MAX ? `${out.slice(0, MEETING_MATERIAL_MAX)}\n…(cắt bớt)` : out;
}

async function defaultOcr(ctx: Ctx, localPath: string): Promise<string> {
  const data = loadStoredImage(localPath);
  if (!data) return "";
  const axis = ctx.axis!;
  const txt = (await askAboutImage({ ...data, cacheKey: `${localPath}#mtg` }, OCR_PROMPT, undefined, { tenantId: axis.tenantId, accountId: axis.accountId, turnId: ctx.turnId })).trim();
  return /^KHÔNG_CO_CHU\.?$/i.test(txt) ? "" : txt;
}

async function doEnd(ctx: Ctx, deps: MeetingToolDeps, threadId: string, t: Date) {
  const axis = ctx.axis!;
  let s = await endableMeeting(ctx.account.id, threadId, t);
  let redraft = false;
  if (!s) {
    s = await awaitingSaveMeeting(ctx.account.id, threadId, t);
    if (!s) return ketQuaLoi('Không có cuộc họp nào đang mở - muốn ghi họp thì nói "bắt đầu họp <chủ đề>" trước.');
    redraft = true;
  }
  if (s.items.length === 0) {
    if (!redraft) {
      await cancelMeeting(s.id, t);
      await (deps.lapse?.clear ?? clearMeetingLapse)(ctx.account.id, threadId, s.id);
    }
    return ketQuaLoi(`Cuộc họp "${s.topic || "không tên"}" chưa có ghi chú / ảnh / ghi âm nào nên không có gì để soạn biên bản - đã đóng cuộc họp.`);
  }
  // chữ trong ảnh (≤ 8 ảnh, Q121-31: phần phiên âm / đọc ảnh tính ở cell như mọi lần đọc ảnh)
  const ocr = new Map<string, string>();
  const images = s.items.filter((x) => x.t === "image" && x.localPath).slice(0, MEETING_OCR_MAX);
  for (const im of images) {
    const txt = await (deps.ocr ?? ((p: string) => defaultOcr(ctx, p)))(im.localPath!).catch(() => "");
    if (txt) ocr.set(im.localPath!, txt.slice(0, 4000));
  }
  if (!redraft) {
    if (!(await endMeeting(s.id, axis.anchorMsgId, t))) return ketQuaLoi("Cuộc họp vừa được kết thúc ở lượt khác - xem lại tin trước.");
    await (deps.lapse?.clear ?? clearMeetingLapse)(ctx.account.id, threadId, s.id); // [2026-10-18 11:42 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3
    // ghi chú chữ + chữ trong ảnh thành MỘT dòng sổ mang tag (tìm được theo nội dung, biên bản trỏ tới nó)
    const notes = [
      ...s.items.filter((x) => x.t === "text" && x.text).map((x) => `- ${x.text}`),
      ...[...ocr.values()].map((x) => `[ảnh] ${x}`),
    ].join("\n");
    if (notes.trim()) {
      await (deps.remember ?? captureOwnerRemember)(
        { tenantId: axis.tenantId, accountId: axis.accountId, userHash: axis.userHash, traceId: axis.traceId, role: axis.role },
        { msgId: axis.anchorMsgId, index: 90, title: `Ghi chú cuộc họp ${s.topic || ""}`.trim(), text: notes, card: { ...meetingCard(s.tag), kind: "common.note" } },
        t,
      ).catch(() => "unavailable" as const);
    }
  } else {
    await redraftMeeting(s.id, axis.anchorMsgId, t);
  }
  const unreadAudio = s.items.filter((x) => x.t === "audio" && !x.text).length;
  return {
    meeting: { topic: s.topic, items: countsOf(s.items), images_read: ocr.size, images_total: s.items.filter((x) => x.t === "image").length, audio_unread: unreadAudio },
    materials: meetingMaterials(s, ocr),
    next:
      "Soạn BIÊN BẢN NHÁP từ tư liệu trên (không thêm ý ngoài tư liệu): chủ đề, thời gian, người tham dự, nội dung chính, quyết định, việc cần làm (ai - việc - hạn). " +
      'Gửi nháp cho chủ và hỏi "đồng ý lưu biên bản này không?". CHƯA lưu gì vào sổ biên bản: chỉ gọi meeting action "save" khi chủ đồng ý ở tin SAU (kèm đúng nội dung đã duyệt). ' +
      (unreadAudio > 0 ? `Có ${unreadAudio} ghi âm chưa phiên âm được - nói rõ trong nháp. ` : ""),
  };
}

/**
 * [2026-10-18 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3 (doc 80 §3.3 đường 3) — "gom 3 file vừa gửi thành cuộc họp NCC gạch": mã phải có trong sổ của CHÍNH người hỏi (gói doc_index,
 * không đoán). Đang có cuộc họp mở ⇒ thêm vào đó. Không ⇒ mở rồi KẾT THÚC ngay (chờ chủ duyệt nháp như "end").
 */
async function doGroup(ctx: Ctx, deps: MeetingToolDeps, threadId: string, topic: string, codes: readonly string[], t: Date) {
  const axis = ctx.axis!;
  if (codes.length === 0) return ketQuaLoi('Thiếu mã tài liệu (doc_codes) để gom - mã nằm trong "Sổ tài liệu" (TL-… / JE-…); không đoán mã.');
  const items = await (deps.docIndex ?? (async () => {
    const p = await readPack<DocIndexItem>(axis.tenantId, axis.accountId, "doc_index", { role: axis.role, modes: axis.modes, userHash: axis.userHash }).catch(() => null);
    return p?.ok ? p.items : null;
  }))();
  if (!items) return ketQuaLoi("Chưa có sổ tài liệu ở máy chủ trả lời (vừa gửi thì đợi vài phút) - chưa gom được.");
  const scope = docScopeOf(codes, items);
  if (scope.codes.length === 0) return ketQuaLoi(`Không có mã ${scope.unknown.join(", ")} trong sổ của người hỏi - đừng đoán mã.`);
  const byCode = new Map(items.filter((r): r is Extract<DocIndexItem, { row: "doc" }> => r.row === "doc").map((r) => [r.code, r]));
  const linked: MeetingItem[] = scope.codes.map((c, i) => {
    const r = byCode.get(c);
    return { t: "file", msgId: `doc:${c}`, entryId: scope.entryIds[i]!, code: c, name: r?.title ?? "", ...(r?.summary ? { text: r.summary } : {}), at: t.toISOString() };
  });
  const open = await collectingMeeting(ctx.account.id, threadId, t);
  if (open) {
    await addMeetingItems(open.id, linked, t);
    return `Đã gom ${scope.codes.join(", ")} vào cuộc họp đang mở "${open.topic || "không tên"}".${scope.unknown.length ? ` Không có trong sổ: ${scope.unknown.join(", ")}.` : ""}`;
  }
  const { session } = await startMeeting({ accountId: ctx.account.id, threadId, userHash: axis.userHash, topic, now: t, timeZone: botTimeZone() });
  await addMeetingItems(session.id, linked, t);
  if (!(await endMeeting(session.id, axis.anchorMsgId, t))) return ketQuaLoi("Cuộc họp vừa được thay đổi ở lượt khác - xem lại tin trước.");
  const s = (await getMeeting(session.id))!;
  return {
    meeting: { topic: s.topic, items: countsOf(s.items), linked: scope.codes, not_in_register: scope.unknown },
    materials: meetingMaterials(s, new Map()),
    next:
      "Soạn BIÊN BẢN NHÁP từ tư liệu trên (cần chi tiết thì read_document theo mã). Gửi nháp cho chủ và hỏi có đồng ý lưu không. " +
      'CHƯA lưu: chỉ gọi meeting action "save" khi chủ đồng ý ở tin SAU.',
  };
}

async function doSave(ctx: Ctx, deps: MeetingToolDeps, threadId: string, input: { title?: string; summary?: string; participants: string[]; decisions: string[]; action_items: { task: string; assignee?: string; due_date?: string }[] }, t: Date) {
  const axis = ctx.axis!;
  const s = await awaitingSaveMeeting(ctx.account.id, threadId, t);
  if (!s) {
    const open = await endableMeeting(ctx.account.id, threadId, t);
    return ketQuaLoi(open ? 'Cuộc họp chưa kết thúc - gọi action "end" để soạn biên bản nháp trước.' : "Không có biên bản nháp nào đang chờ lưu.");
  }
  if (s.draftAnchor && s.draftAnchor === axis.anchorMsgId) {
    return ketQuaLoi("Chưa lưu: biên bản vừa soạn trong chính tin này - gửi nháp cho chủ đọc, chỉ lưu khi chủ đồng ý ở tin sau.");
  }
  if (!input.summary || input.summary.length < 10) return ketQuaLoi("Thiếu summary của biên bản đã được chủ đồng ý - không lưu biên bản rỗng.");
  const scope = (deps.scopeOf ?? turnSiteScopeOf)(axis, ctx.isolated === true, RECORD_TOOL);
  if (!scope || doorOf(axis.siteTools, null, RECORD_TOOL).state !== "ready") {
    return ketQuaLoi(`Website chưa mở sổ ghi việc (${RECORD_TOOL}) cho số này - chưa lưu được biên bản; nói thật với chủ, bản nháp vẫn còn trong chat.`);
  }
  // [2026-10-24 12:48 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B2 — every journal.* of the meeting goes through brain-api; the injected fake keeps its (scope, name, args, readOnly) shape
  const call: BrainCall | undefined = deps.callSite ? (sc, n, a, o) => deps.callSite!(sc as Scope, n, a, o.readOnly !== false) : undefined;
  const bo = { call, axis };

  // 1. tư liệu đã vào sổ (mang tag) - dòng nào site chưa nạp xong (cron) thì biên bản vẫn lưu, chỉ thiếu liên kết đó
  const children: number[] = [];
  for (let page = 0; page < 2; page++) {
    const o = await brainApi.find(scope, { tags: [s.tag], limit: 20, offset: page * 20 }, bo).catch(() => null);
    if (!o?.ok || o.source !== "site") break;
    const rows = o.items as { entry_id?: unknown; kind?: unknown }[];
    for (const row of rows) {
      const id = Number(row.entry_id);
      if (Number.isInteger(id) && id > 0 && row.kind !== "task.minutes" && row.kind !== "task.item" && !children.includes(id)) children.push(id);
    }
    if (rows.length < 20) break;
  }

  // [2026-10-18 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3 — tài liệu gom lại sau (mã đã có trong sổ) là tư liệu trực tiếp
  for (const it of s.items) if (it.entryId && it.entryId > 0 && !children.includes(it.entryId)) children.push(it.entryId);

  // 2. biên bản
  const key = s.id.replace(/^mtg_/, "");
  const meetingJob = JOB_ID_RE.test(`job_mtg${key}`) ? `job_mtg${key}` : "";
  const day = getDateTimeParts(botTimeZone(), new Date(s.startedAt)).date; // dd/mm/yyyy
  const [dd, mm, yyyy] = day.split("/");
  const docDate = yyyy && mm && dd ? `${yyyy}-${mm}-${dd}` : "";
  const title = (input.title || `Biên bản họp ${s.topic || day}`).slice(0, 200);
  const t0 = Date.now();
  const coverR = await brainApi.record(
    scope,
    {
      entries: [
        {
          kind: "task.minutes",
          title,
          summary: input.summary.slice(0, 600),
          ...(docDate ? { doc_date: docDate } : {}),
          card: { topic: s.topic, meeting_at: s.startedAt, participants: input.participants, decisions: input.decisions, action_count: input.action_items.length, materials: children.length },
          tags: [s.tag],
          derived_from: children.slice(0, 30),
          idempotency_key: `job:mtg-${key}`,
          origin: { ref: `meeting:${key}` },
          // [2026-10-20 11:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 S126-J4 (BS-5: several rows + reminders ⇒ ONE Job) — the saved meeting is a finished Job: cover + action items under one JB- header
          ...(meetingJob ? { job: { job_id: meetingJob, role: "output", status: "done", goal: title } } : {}),
        },
      ],
    },
    bo,
  );
  const cover = coverR.ok ? coverR.raw : rawOf(coverR);
  if (!coverR.ok) {
    const co = interpretMcpResult(cover);
    recordSiteCall(axis, MEETING_SAVE_EXECUTOR, cover, t0, false);
    return co.kind === "fail" ? failText(co, false) : co.kind === "tool_error" ? toolErrorText(co) : ketQuaLoi(coverR.message);
  }
  const coverId = coverR.entries[0]?.entry_id ?? 0;
  if (!(coverId > 0)) {
    recordSiteCall(axis, MEETING_SAVE_EXECUTOR, cover, t0, false);
    return ketQuaLoi("Website không trả mã dòng sổ của biên bản - chưa coi là đã lưu; thử lại sau.");
  }

  // 3. việc cần làm - mỗi việc một dòng task.item trỏ về biên bản
  const taskIds: number[] = [];
  if (input.action_items.length > 0) {
    const r = await brainApi.record(
      scope,
      {
        entries: input.action_items.map((a, i) => ({
          kind: "task.item",
          title: a.task,
          ...(a.due_date ? { doc_date: a.due_date } : {}),
          card: { status: "open", ...(a.assignee ? { assignee: a.assignee } : {}), ...(a.due_date ? { due_date: a.due_date } : {}), meeting: `JE-${coverId}` },
          tags: [s.tag],
          derived_from: [coverId],
          idempotency_key: `job:mtg-${key}-a${i + 1}`,
          origin: { ref: `meeting:${key}` },
          ...(meetingJob ? { job: { job_id: meetingJob, role: "output", status: "done", goal: title } } : {}),
        })),
      },
      bo,
    );
    if (r.ok) for (const e of r.entries) taskIds.push(e.entry_id || 0);
  }
  recordSiteCall(axis, MEETING_SAVE_EXECUTOR, cover, t0, true);
  await markMeetingSaved(s.id, coverId, t);

  // 4. nhắc việc có hạn (Q121-28: duyệt biên bản = đặt luôn nhắc), 08:00 ngày hạn, giờ của bot
  const reminders: string[] = [];
  const skipped: string[] = [];
  // nạp lười: scheduled-job-store → … → tool-catalog → tool này (vòng import khi module này được nạp trước catalog)
  const { createJob } = await import("../../../scheduler/scheduled-job-store.js");
  const { checkThreadJobCap } = await import("../../../scheduler/scheduled-job-thread-cap.js");
  for (const [i, a] of input.action_items.entries()) {
    if (!a.due_date) continue;
    const cap = await checkThreadJobCap(ctx.account.id, threadId);
    if (!cap.ok) {
      skipped.push(`${a.task} (đã đủ số lịch của chat)`);
      continue;
    }
    const parsed = parseSchedule({ kind: "once", date: a.due_date, time: REMIND_TIME }, { timeZone: botTimeZone(), minIntervalMinutes: getTuning("SCHEDULER_MIN_INTERVAL_MINUTES"), now: t });
    if (!parsed.ok) {
      skipped.push(`${a.task} (hạn ${a.due_date} đã qua hoặc sai)`);
      continue;
    }
    const code = taskIds[i] ? `JE-${taskIds[i]}` : `JE-${coverId}`;
    const tag = ` (${code})`;
    await createJob({
      accountId: ctx.account.id,
      threadId,
      threadType: ctx.message.threadType,
      name: `${a.task}`.slice(0, 80 - tag.length) + tag,
      kind: "message",
      payload: `Nhắc việc từ cuộc họp "${s.topic || title}": ${a.task}${a.assignee ? ` - phụ trách: ${a.assignee}` : ""} (hạn hôm nay).`,
      schedule: parsed.schedule,
      createdBy: ctx.message.senderId,
      now: t,
    });
    reminders.push(`${a.task} - ${a.due_date}`);
  }
  return (
    `Đã lưu biên bản JE-${coverId} ("${title}")` +
    (children.length ? `, liên kết ${children.length} tư liệu của cuộc họp` : "") +
    (taskIds.filter(Boolean).length ? `; ${taskIds.filter(Boolean).length} việc cần làm (${taskIds.filter(Boolean).map((x) => `JE-${x}`).join(", ")})` : "") +
    (reminders.length ? `; đặt nhắc 08:00 cho: ${reminders.join("; ")}` : "") +
    (skipped.length ? `; CHƯA đặt nhắc: ${skipped.join("; ")}` : "") +
    ". Báo lại chủ đúng các mã này."
  );
}
