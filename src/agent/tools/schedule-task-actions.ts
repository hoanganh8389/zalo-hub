import { botTimeZone, getTuning } from "../../config/runtime-tuning-settings.js";
import { parseSchedule, type ParsedSchedule } from "../../scheduler/schedule-parser.js";
import {
  createJob,
  deleteJob,
  getJob,
  listJobsForCreator,
  listJobsForThread,
  scheduleOf,
  setEnabled,
  updateJob,
  type ScheduledJob,
} from "../../scheduler/scheduled-job-store.js";
import { computeNextRun } from "../../scheduler/next-run.js";
import { scheduleColumns } from "../../scheduler/scheduled-job-record.js";
// [2026-10-27 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B9/B10/B11/B14 — owner check, confirm token, read-back, journal row, quick ask
import { callerOf, issueConfirmToken, lockOf, mayChange, resolveJob, sourceOf, takeConfirmToken, type ConfirmRecord, type ScheduleCaller } from "./schedule-task-guard.js";
import { recordScheduleChange, snapshotOf, type ScheduleChangeAction } from "./schedule-task-audit.js";
import { clearPending, pendingKey, rememberPending } from "./pending-confirmation.js";
import { maybeAskCaseFeedback } from "../../ops/case-feedback-ask.js";
import { checkThreadJobCap } from "../../scheduler/scheduled-job-thread-cap.js";
import { bizcitySetJobPublishScenario, bizcitySetJobSkill } from "../../scheduler/job-publish-scenario.js"; // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B7
import { isAgentRole } from "../turn-role.js";
import { getDateTimeParts } from "../../shared/current-datetime.js";
import { senderTrustFrom } from "../history-to-model-messages.js";
import { ketQuaLoi, type KetQuaLoiTool } from "./tool-failure-result.js";
import { createLogger } from "../../shared/logger.js";

const log = createLogger("schedule-task"); // [2026-10-26 09:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B12
import type { ToolContext } from "./index.js";
import { MAX_NAME_CHARS, MAX_PAYLOAD_CHARS, type CreateScheduleTaskInput, type UpdateScheduleTaskInput } from "./schedule-task-tool-schema.js";
import { BATCH_REF_RE, batchRefOf, mergeCronItems, newBatchRef, tagName, type BatchItem } from "./schedule-batch.js"; // [2026-10-26 10:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B14

/**
 * Logic 4 action của `schedule_task`, tách khỏi `schedule-task-tool.ts` (giữ
 * phần wiring `tool()`) để mỗi file chỉ lo một việc. PHẠM VI THREAD
 * `(accountId, threadId)` đã ràng buộc sẵn ở TẦNG STORE
 * (`scheduled-job-store.ts`) - các hàm ở đây chỉ việc gọi đúng hàm có phạm vi,
 * không tự viết lại điều kiện WHERE.
 */

/**
 * Chỉ người trong allowlist tạo được job - lớp chặn ĐẦU trong 4 lớp của mục
 * "An toàn" (thiet-ke-scheduler.md): 1 tin soạn khéo mới đủ để đẻ ra tác vụ
 * lặp lại không ai để ý. Dùng lại chính điều kiện `allowlist-filter.ts` đang
 * xác định "người này có trong danh sách không" qua `senderTrustFrom` (đã
 * export sẵn, dùng ở `agent-turn-content.ts`) - không viết lại luật allowlist
 * ở một chỗ thứ hai.
 */
function isAllowedToCreate(ctx: ToolContext): boolean {
  return !senderTrustFrom(ctx.account.allowlist).isUnverified(ctx.message.senderId);
}

/**
 * Mô tả lịch bằng lời, đọc từ `nextRunAt` ĐÃ LƯU thay vì suy lại từ input gốc:
 * đây là nguồn đáng tin nhất để đọc lại cho người dùng xác nhận, vì đã đi qua
 * đúng `computeNextRun` mà store dùng để quyết khi nào job thật sự chạy - đúng
 * dặn dò của persona "đọc lại là cách rẻ nhất để bắt lỗi hiểu sai ý".
 */
function describeSchedule(job: ScheduledJob): string {
  if (!job.nextRunAt) return "không còn lần chạy nào sắp tới";
  const p = getDateTimeParts(botTimeZone(), new Date(job.nextRunAt));
  const mocKe = `lần kế tiếp ${p.time} ngày ${p.date} (giờ Việt Nam)`;
  if (job.scheduleKind === "once") return `chạy 1 lần lúc ${p.time} ngày ${p.date} (giờ Việt Nam)`;
  if (job.scheduleKind === "every") return `lặp mỗi ${job.everyMinutes} phút, ${mocKe}`;
  return `theo lịch cron "${job.cronExpr}", ${mocKe}`;
}

export async function doCreate(
  ctx: ToolContext,
  input: CreateScheduleTaskInput,
): Promise<string | KetQuaLoiTool> {
  if (!isAllowedToCreate(ctx)) {
    return ketQuaLoi(
      "Chỉ người trong danh sách được phép (allowlist) mới đặt được lịch hẹn. Nói thật với người dùng là bạn không tạo được lịch này.",
    );
  }

  const cap = await checkThreadJobCap(ctx.account.id, ctx.message.threadId);
  if (!cap.ok) {
    return ketQuaLoi(
      `${cap.reason} Gọi action='list' rồi hủy bớt lịch cũ (action='cancel') trước khi đặt lịch mới.`,
    );
  }

  // [2026-10-09 11:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-W14 — kịch bản đăng theo lịch đặt qua chat: chỉ lượt agent, chat 1-1,
  // chủ/nhân sự có mode automation, kịch bản có trong gói và dùng được. Tới giờ chạy như dòng neo workflow (site-workflow-job.ts).
  // [2026-10-26 09:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B12 (D141-15, ca 26/10 22:19 "tin nóng 8h + 13h" ⇒ "kịch bản không hợp lệ" ×2) — model điền mã kịch bản / skill KHÔNG có trên website:
  // bỏ đi và nói rõ, KHÔNG từ chối cả lịch (kind='agent', chat 1-1). Chỉ từ chối khi mã ĐÚNG mà người đặt thiếu quyền / kịch bản chưa cấu hình.
  const notes: string[] = [];
  let pub = input.publish_scenario ?? "";
  let skill = input.skill ?? "";
  if (input.kind === "agent" && !ctx.message.isGroup) {
    if (pub && !(ctx.axis?.automationItems ?? []).some((x) => x.slug === pub)) {
      notes.push(`Kịch bản «${pub}» không có trên website nên em bỏ qua, không đăng tự động`);
      log.info({ event: "schedule", step: "publish_scenario_dropped", slug: pub }, "Bỏ publish_scenario không có trên website");
      pub = "";
    }
    if (skill && !(ctx.axis?.skillNames ?? []).includes(skill)) {
      notes.push(`Skill «${skill}» không có trên website nên em bỏ qua`);
      log.info({ event: "schedule", step: "skill_dropped", skill }, "Bỏ skill không có trên website");
      skill = "";
    }
  }
  if (pub) {
    const why = bizcityPublishScenarioRefusal(ctx, input.kind, pub);
    if (why) return ketQuaLoi(why);
  }

  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B7 — lịch chạy skill: chỉ lượt agent, chat 1-1, chủ/nhân sự có mode notebook, skill có trong gói đã duyệt
  if (skill) {
    const why = bizcitySkillJobRefusal(ctx, input.kind, skill);
    if (why) return ketQuaLoi(why);
  }

  // [2026-10-18 02:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A3-2 (W3) — a reminder about ONE document: the code must be in the asker's own register; the name carries it so the site's calendar row does too
  let name = input.name;
  let payload = input.payload;
  if (input.doc_code) {
    const why = await bizcityDocReminderRefusal(ctx, input.doc_code);
    if (why) return ketQuaLoi(why);
    const tag = ` (${input.doc_code})`;
    name = name.replace(/\s*\((TL|JE)-\d{1,12}\)\s*$/, "").slice(0, MAX_NAME_CHARS - tag.length) + tag;
    if (!payload.includes(input.doc_code)) payload = `${payload} (tài liệu ${input.doc_code})`.slice(0, MAX_PAYLOAD_CHARS);
  }

  const parsed = parseSchedule(input.schedule, {
    timeZone: botTimeZone(),
    minIntervalMinutes: getTuning("SCHEDULER_MIN_INTERVAL_MINUTES"),
  });
  if (!parsed.ok) return ketQuaLoi(parsed.error);

  const job = await createJob({
    accountId: ctx.account.id,
    threadId: ctx.message.threadId,
    threadType: ctx.message.threadType,
    name,
    kind: input.kind,
    payload,
    schedule: parsed.schedule,
    createdBy: ctx.message.senderId,
  });
  if (pub) await bizcitySetJobPublishScenario(job.id, pub);
  if (skill) await bizcitySetJobSkill(job.id, skill);

  const dang = (pub ? ` Tới giờ trợ lý viết xong sẽ chạy kịch bản «${pub}» một lần (không hỏi lại) rồi báo link.` : "") + (skill ? ` Tới giờ trợ lý làm đúng skill «${skill}» rồi gửi kết quả vào đây.` : "");
  return `Đã tạo lịch "${job.name}" (id: ${job.id}) - ${describeSchedule(job)}.${dang} ${notes.length ? ` Lưu ý: ${notes.join("; ")}. Nói rõ điều này với người dùng, lịch vẫn được đặt.` : ""} Đọc lại mốc giờ này cho người dùng nghe để họ xác nhận đúng ý.`;
}

/** [2026-10-18 02:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A3-2 (W3) — refusal for a document reminder ("" = ok): owner/staff 1-1 only, and the code must be in THEIR register (gói doc_index; never guessed) */
export async function bizcityDocReminderRefusal(ctx: Pick<ToolContext, "message" | "axis">, code: string): Promise<string> {
  if (ctx.message.isGroup) return "Lịch nhắc theo tài liệu chỉ đặt trong chat 1-1 với chủ/nhân sự.";
  const axis = ctx.axis;
  if (!axis || !isAgentRole(axis.role)) return "Chỉ chủ/nhân sự mới đặt lịch nhắc theo tài liệu trong sổ.";
  const { readPack } = await import("../../brain-core/packs/store.js");
  const pack = await readPack<{ row: string; code?: string }>(axis.tenantId, axis.accountId, "doc_index", { role: axis.role, modes: axis.modes, userHash: axis.userHash }).catch(() => null);
  if (!pack?.ok) return "Chưa có sổ tài liệu ở máy chủ trả lời - đặt lịch nhắc không kèm doc_code (ghi tên tài liệu vào nội dung).";
  return pack.items.some((r) => r.row === "doc" && r.code === code) ? "" : `Không có ${code} trong sổ của người hỏi - đừng đoán mã; đặt lại không kèm doc_code hoặc hỏi lại tên tài liệu.`;
}

/** [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B7 — lý do từ chối gắn skill vào lịch (THUẦN trên ctx), "" = được */
export function bizcitySkillJobRefusal(ctx: Pick<ToolContext, "message" | "axis">, kind: "message" | "agent", name: string): string {
  if (kind !== "agent") return "skill chỉ dùng với kind='agent' (trợ lý làm theo skill). Đặt lại với kind='agent'.";
  if (ctx.message.isGroup) return "Lịch chạy skill chỉ đặt được trong chat 1-1 với chủ/nhân sự, không đặt trong nhóm.";
  const axis = ctx.axis;
  if (!axis || !isAgentRole(axis.role) || !(axis.modes as readonly string[]).includes("notebook")) return "Người nhắn chưa có quyền dùng skill của website. Nói thật với người dùng, cần liên hệ quản trị viên website để bổ sung quyền; không đặt lịch theo skill. Nhắc lịch bằng tin nhắn (kind='message') vẫn đặt bình thường."; // [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.97 S97-W2 (R-NB-13)
  if (!(axis.skillNames ?? []).includes(name)) return `Website không có skill «${name}» đã duyệt. Kiểm tra tên trong mục 'Skill của website' hoặc nhờ chủ duyệt skill trước.`;
  return "";
}

/** [2026-10-09 11:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-W14 — lý do từ chối gắn kịch bản đăng vào lịch (THUẦN trên ctx), "" = được */
export function bizcityPublishScenarioRefusal(ctx: Pick<ToolContext, "message" | "axis">, kind: "message" | "agent", slug: string): string {
  if (kind !== "agent") return "publish_scenario chỉ dùng với kind='agent' (trợ lý viết rồi đăng). Đặt lại với kind='agent'.";
  if (ctx.message.isGroup) return "Lịch tự đăng chỉ đặt được trong chat 1-1 với chủ/nhân sự, không đặt trong nhóm.";
  const axis = ctx.axis;
  if (!axis || !isAgentRole(axis.role) || !(axis.modes as readonly string[]).includes("automation")) {
    // [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.97 S97-W2 (R-NB-13) — nói đúng việc nào thiếu quyền, hướng dẫn liên hệ admin, và KHÔNG kéo theo nhắc lịch bằng tin nhắn (kind='message' không cần mode nào).
    return "Người nhắn chưa có quyền chạy kịch bản website (mode automation) nên chưa đặt được lịch tự đăng. Nói thật, ngắn gọn: «Bạn chưa đủ quyền đăng bài tự động, cần liên hệ quản trị viên website để bổ sung quyền.» Các nhắc lịch bằng tin nhắn (kind='message') thì vẫn đặt bình thường — hãy đặt chúng, đừng báo là không đặt được.";
  }
  const it = axis.automationItems?.find((x) => x.slug === slug);
  if (!it) return `Website không có kịch bản «${slug}» trong danh sách kịch bản của trợ lý. Kiểm tra lại mã (vd web_post) hoặc nói với người dùng.`;
  if (it.status === "not_configured") return `Kịch bản «${it.name}» chưa dùng được (chủ cần cấu hình ở Automation) - chưa đặt lịch tự đăng.`;
  return "";
}

/**
 * [2026-10-27 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B10 (doc 20 §5 H9) — scope "thread" (default, the line format `- id: … | "name" | …`
 * is read by outreach-flow.ts "huỷ nhắc": keep it) or "mine" (every job of this number the caller created, any chat; the owner / a manager also sees the
 * number's outreach sends). Each line says where the job comes from and whether the caller may change it; site rows are locked (web Lịch tab), outreach
 * sends are read-only (Q145-4). In a group, a member who is not the owner / a manager sees only their own jobs.
 */
export async function doList(ctx: ToolContext, scope: "thread" | "mine" = "thread"): Promise<string> {
  const caller = callerOf(ctx);
  const jobs = scope === "mine" ? await jobsOfCaller(ctx, caller) : await listJobsForThread(ctx.account.id, ctx.message.threadId);
  const visible = scope === "thread" && ctx.message.isGroup && !caller.isOwner && !caller.isManager ? jobs.filter((j) => j.createdBy === caller.senderId) : jobs;
  if (visible.length === 0) return scope === "mine" ? "Bạn chưa đặt lịch hẹn nào ở số này." : "Cuộc trò chuyện này chưa có lịch hẹn nào.";

  return visible
    .map((j) => {
      const src = sourceOf(j);
      const lock = lockOf(j);
      const canEdit = !lock && mayChange(j, caller);
      const extra = src === "cell" && canEdit ? "" : ` | nguồn: ${src}${lock === "site" ? " (khoá — sửa trong tab Lịch trên web)" : lock === "outreach" ? " (gửi thay — chỉ xem)" : ""}${canEdit ? "" : " | chỉ xem"}`;
      const where = scope === "mine" && j.threadId !== ctx.message.threadId ? " | ở cuộc trò chuyện khác" : "";
      return `- id: ${j.id} | "${j.name}" | ${j.kind} | ${j.enabled ? "đang bật" : "đã tắt"} | ${describeSchedule(j)}${where}${extra}`;
    })
    .join("\n");
}

/** this chat's jobs ∪ the caller's own jobs of the number (deduped) — what cancel / update / pause / resume may name */
async function jobsOfCaller(ctx: ToolContext, caller: ScheduleCaller): Promise<ScheduledJob[]> {
  const mine = await listJobsForCreator(ctx.account.id, caller.senderId, { includeOutreach: caller.isOwner || caller.isManager });
  return mine;
}

async function candidateJobs(ctx: ToolContext, caller: ScheduleCaller): Promise<ScheduledJob[]> {
  const [thread, mine] = await Promise.all([listJobsForThread(ctx.account.id, ctx.message.threadId), jobsOfCaller(ctx, caller)]);
  const seen = new Set<string>();
  return [...thread, ...mine].filter((j) => (seen.has(j.id) ? false : (seen.add(j.id), true)));
}

/**
 * [2026-10-26 10:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B14/B15 (D141-16, doc 50 §3.2–3.3) — action='create_many': several reminders in ONE call ("8h nhắc uống thuốc, 12h nhắc ăn trưa, thứ 2 9h họp").
 * The whole batch is checked BEFORE anything is written; a bad item is reported and the others are still set (R-NB-13). Same-job cron items at different hours merge into one cron;
 * an item equal to an enabled job of this chat is skipped. The reply is built by CODE (no "đã đặt" the tool did not do). The batch ref "SB-xxxx" is in the job name; action='cancel' accepts it.
 */
export async function doCreateMany(ctx: ToolContext, rawItems: readonly CreateScheduleTaskInput[], invalid: readonly { i: number; reason: string }[]): Promise<string | KetQuaLoiTool> {
  if (!isAllowedToCreate(ctx)) return ketQuaLoi("Chỉ người trong danh sách được phép (allowlist) mới đặt được lịch hẹn. Nói thật với người dùng là bạn không tạo được lịch này.");
  if (rawItems.length === 0 && invalid.length === 0) return ketQuaLoi("action='create_many' cần mảng items (1–10 lịch, mỗi lịch có name, kind, payload, schedule).");
  const ref = newBatchRef();
  const merge = mergeCronItems(rawItems as unknown as BatchItem[]);
  const items = merge.items as unknown as CreateScheduleTaskInput[];
  const existing = (await listJobsForThread(ctx.account.id, ctx.message.threadId)).filter((j) => j.enabled);
  const done: string[] = [];
  const skipped: string[] = invalid.map((x) => `Lịch số ${x.i + 1}: ${x.reason}`);
  for (const it of items) {
    const dup = existing.find((j) => j.payload.trim() === it.payload.trim() && j.kind === it.kind && it.schedule.kind === "cron" && j.cronExpr === it.schedule.expr);
    if (dup) {
      skipped.push(`«${it.name}»: đã có lịch id ${dup.id} giống hệt`);
      continue;
    }
    const r = await doCreate(ctx, { ...it, name: tagName(it.name, ref, MAX_NAME_CHARS) });
    if (typeof r === "string") done.push(r.replace(/ Đọc lại mốc giờ này cho người dùng nghe để họ xác nhận đúng ý\.$/, "").trim());
    else skipped.push(`«${it.name}»: ${(r as { loi?: string }).loi ?? "bị từ chối"}`);
  }
  if (merge.merged.length) log.info({ event: "schedule", step: "batch_merged", merged: merge.merged }, "Gộp các giờ cùng một việc thành một lịch cron");
  const head = done.length ? `Đã đặt ${done.length} lịch (${ref}):\n${done.map((d, i) => `${i + 1}. ${d}`).join("\n")}` : "Chưa đặt được lịch nào.";
  const tail = skipped.length ? `\nChưa đặt:\n${skipped.map((x) => `- ${x}`).join("\n")}` : "";
  const note = merge.merged.length ? "\n(Các giờ cùng một việc đã gộp thành MỘT lịch cron.)" : "";
  const guide = done.length ? `\nĐọc lại từng mốc giờ cho người dùng nghe để họ xác nhận; muốn huỷ cả lô: «huỷ ${ref}».` : "";
  const out = head + note + tail + guide;
  return done.length ? out : ketQuaLoi(out);
}

/* ───────── PHASE-0.145 S145-B9/B10/B11 — cancel · update · pause · resume ───────── */

/**
 * [2026-10-27 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B9/B11 — the store + ledger calls of the chat path, behind ONE object so a test can
 * make the backend lie (delete that deletes nothing ⇒ the read-back catches it) or watch the order (journal row BEFORE the delete).
 */
export const scheduleBackend = {
  getJob,
  deleteJob,
  updateJob,
  setEnabled,
  recordChange: recordScheduleChange,
};

/** options of a change call: `confirmToken` = turn 2 of the card; `system` = a code path that already has the owner's explicit order (outreach-flow "huỷ nhắc") ⇒ no card */
export type ChangeOpts = { confirmToken?: string; system?: boolean };

type ErrCode = "schedule_not_found" | "schedule_not_owner" | "schedule_locked_site" | "schedule_locked_outreach" | "schedule_ambiguous" | "schedule_backend_failed";
type ScheduleError = KetQuaLoiTool & { code: ErrCode; candidates?: { id: string; name: string; schedule: string }[] };
const fail = (code: ErrCode, loi: string, extra: Partial<ScheduleError> = {}): ScheduleError => ({ ...ketQuaLoi(loi), code, ...extra });

const BACKEND_FAILED_TEXT =
  "Hệ thống lịch chưa ghi được thay đổi này (đọc lại không khớp). TUYỆT ĐỐI không nói là đã xong; xin lỗi ngắn gọn và hỏi người dùng một câu: có muốn em thử lại một lần không.";

const EXPIRED_TOKEN_TEXT = "Mã xác nhận đã hết hạn (15 phút) hoặc không thuộc người đang nhắn — CHƯA thay đổi gì. Gọi lại với id lịch (không kèm confirm_token) để hỏi lại người dùng một lần.";

function channelOf(ctx: ToolContext): string {
  return ctx.axis?.surface ?? ctx.port?.surface ?? "zalo_personal";
}

/** id / prefix / name ⇒ one job the caller may change, or the error to give the model */
async function targetOf(ctx: ToolContext, caller: ScheduleCaller, query: string, verb: string): Promise<{ job: ScheduledJob } | ScheduleError> {
  const jobs = await candidateJobs(ctx, caller);
  const r = resolveJob(jobs, query, botTimeZone());
  if (r.kind === "none") return fail("schedule_not_found", `Không tìm thấy lịch hẹn "${query}" trong cuộc trò chuyện này hay trong các lịch bạn đã đặt. Gọi action='list' (scope='mine' để xem mọi lịch của mình) lấy đúng id trước khi ${verb}.`);
  if (r.kind === "ambiguous") {
    const mine = r.candidates.filter((j) => mayChange(j, caller));
    if (mine.length === 1) return { job: mine[0]! };
    if (mine.length === 0) return fail("schedule_not_owner", `Các lịch khớp "${query}" không do bạn tạo — chỉ người tạo lịch, chủ số hoặc quản trị mới ${verb} được. Nói thật với người dùng, không nêu nội dung lịch của người khác.`);
    const candidates = mine.slice(0, 10).map((j) => ({ id: j.id, name: j.name, schedule: describeSchedule(j) }));
    return fail("schedule_ambiguous", `Có ${mine.length} lịch khớp "${query}" — CHƯA ${verb} lịch nào. Đưa người dùng chọn đúng một (lựa chọn 1 = lịch đầu, "ok" = 1), rồi gọi lại với id đã chọn:\n${candidates.map((c, i) => `${i + 1}. id ${c.id} | "${c.name}" | ${c.schedule}`).join("\n")}`, { candidates });
  }
  const job = r.job;
  if (!mayChange(job, caller)) return fail("schedule_not_owner", `Lịch này không do người đang nhắn tạo — chỉ người tạo lịch, chủ số hoặc quản trị mới ${verb} được. Nói thật với người dùng, không nêu nội dung lịch.`);
  const lock = lockOf(job);
  if (lock === "site") return fail("schedule_locked_site", `Lịch "${job.name}" được đặt từ trang web (tab Lịch) nên bị khoá ở chat. Hướng dẫn người dùng ${verb} trong tab Lịch trên web.`);
  if (lock === "outreach") return fail("schedule_locked_outreach", `"${job.name}" là tin gửi thay đã hẹn giờ — chỉ xem ở đây. Muốn huỷ thì huỷ nháp gửi thay (luồng gửi thay), không dùng schedule_task.`);
  return { job };
}

const short = (id: string): string => id.slice(0, 6);
const cut = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function confirmCard(ctx: ToolContext, caller: ScheduleCaller, rec: Omit<ConfirmRecord, "expiresAtMs" | "accountId" | "threadId" | "senderId">, question: string): string {
  const token = issueConfirmToken({ accountId: ctx.account.id, threadId: ctx.message.threadId, senderId: caller.senderId, ...rec });
  rememberPending(pendingKey(ctx.account.id, ctx.message.threadId), { toolKey: "schedule_task", args: rec.args, token });
  return [
    `CHƯA thay đổi gì — cần người dùng xác nhận một lần: ${question}`,
    `Hỏi đúng MỘT câu dạng thẻ chọn: "1 · Đồng ý / 2 · Thôi" ("ok" = 1).`,
    `Khi người dùng đồng ý, gọi lại schedule_task action='${rec.action}' kèm confirm_token="${token}" (hết hạn 15 phút, chỉ dùng một lần). Từ chối / nói chuyện khác ⇒ không dùng mã này.`,
  ].join("\n");
}

async function askLine(ctx: ToolContext, caller: ScheduleCaller, caseId: string): Promise<string> {
  const line = await maybeAskCaseFeedback({ accountId: ctx.account.id, tenantId: ctx.account.tenantId ?? 0, threadId: ctx.message.threadId, senderId: caller.senderId, principal: caller.principal, role: caller.role }, caseId).catch(() => null);
  return line ? `\n(Cuối câu trả lời, thêm nguyên văn dòng hỏi nhanh này cho người dùng: ${line})` : "";
}

async function journal(ctx: ToolContext, caller: ScheduleCaller, job: ScheduledJob, action: ScheduleChangeAction, before: ScheduledJob | null, after: ScheduledJob | null, receipt: { ok: boolean | null; read_back: boolean | null }): Promise<void> {
  await scheduleBackend
    .recordChange(ctx, { job, action, before: before ? snapshotOf(before) : null, after: after ? snapshotOf(after) : null, caller, channel: channelOf(ctx), receipt, at: new Date().toISOString() })
    .catch(() => false);
}

/** journal row (before) ⇒ hard delete (Q145-3) ⇒ getJob must be null; true = gone */
async function deleteWithReceipt(ctx: ToolContext, caller: ScheduleCaller, job: ScheduledJob): Promise<boolean> {
  await journal(ctx, caller, job, "cancel", job, null, { ok: null, read_back: null });
  try {
    await scheduleBackend.deleteJob(job.accountId, job.threadId, job.id);
  } catch (err) {
    log.warn({ event: "schedule", step: "delete_failed", err: err instanceof Error ? err.message : String(err) }, "Xoá lịch lỗi");
    return false;
  }
  const still = await scheduleBackend.getJob(job.accountId, job.threadId, job.id).catch(() => job);
  if (still) log.warn({ event: "schedule", step: "read_back_mismatch", action: "cancel" }, "Đọc lại sau xoá vẫn thấy lịch");
  return !still;
}

export async function doCancel(ctx: ToolContext, id: string, opts: ChangeOpts = {}): Promise<string | KetQuaLoiTool> {
  const caller = callerOf(ctx);
  const pkey = pendingKey(ctx.account.id, ctx.message.threadId);
  const tok = takeConfirmToken(opts.confirmToken, { accountId: ctx.account.id, threadId: ctx.message.threadId, senderId: caller.senderId, action: "cancel" });
  const reAsk = !!opts.confirmToken && !tok;

  // turn 2 — the token carries what the card showed (the model only needs to send the token back)
  if (tok) {
    clearPending(pkey);
    const done: ScheduledJob[] = [];
    const gone: string[] = [];
    for (const jid of tok.jobIds) {
      const job = (await candidateJobs(ctx, caller)).find((j) => j.id === jid);
      if (!job) {
        gone.push(jid);
        continue;
      }
      if (!mayChange(job, caller) || lockOf(job)) return fail("schedule_not_owner", "Lịch này không còn đổi được từ chat (quyền / khoá đã thay đổi). Nói thật với người dùng.");
      if (!(await deleteWithReceipt(ctx, caller, job))) return fail("schedule_backend_failed", BACKEND_FAILED_TEXT);
      done.push(job);
    }
    if (done.length === 0) return `Lịch này đã được huỷ trước đó rồi (id: ${gone.join(", ")}) — không còn gì để huỷ.`;
    const batch = typeof tok.args.id === "string" && BATCH_REF_RE.test(tok.args.id) ? ` của lô ${tok.args.id}` : "";
    const head = done.length === 1 && !batch ? `Đã hủy lịch "${done[0]!.name}" (id: ${done[0]!.id}).` : `Đã huỷ ${done.length} lịch${batch}: ${done.map((j) => `"${j.name}"`).join(", ")}.`;
    return `${head} Đọc lại hệ thống: không còn lịch này, các lần sau sẽ không chạy (lần đang chạy dở, nếu có, vẫn chạy xong).${await askLine(ctx, caller, "B145-25")}`;
  }

  if (reAsk && !id.trim()) return ketQuaLoi(EXPIRED_TOKEN_TEXT);
  // [2026-10-26 10:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B14 — "huỷ SB-xxxx" huỷ cả lô (mã lô nằm trong tên job)
  const ref = id.trim().toUpperCase();
  if (BATCH_REF_RE.test(ref)) {
    const jobs = (await listJobsForThread(ctx.account.id, ctx.message.threadId)).filter((j) => batchRefOf(j.name) === ref);
    if (jobs.length === 0) return fail("schedule_not_found", `Không có lịch nào thuộc lô ${ref} trong cuộc trò chuyện này. Gọi action='list' để xem.`);
    if (jobs.some((j) => !mayChange(j, caller))) return fail("schedule_not_owner", `Lô ${ref} có lịch không do người đang nhắn tạo — chỉ người tạo, chủ số hoặc quản trị mới huỷ được.`);
    if (!opts.system) return confirmCard(ctx, caller, { action: "cancel", jobIds: jobs.map((j) => j.id), args: { action: "cancel", id: ref } }, `${reAsk ? "(mã xác nhận cũ đã hết hạn) " : ""}Huỷ ${jobs.length} lịch của lô ${ref}: ${jobs.map((j) => `"${cut(j.name, 40)}"`).join(", ")}?`);
    for (const j of jobs) if (!(await deleteWithReceipt(ctx, caller, j))) return fail("schedule_backend_failed", BACKEND_FAILED_TEXT);
    return `Đã huỷ ${jobs.length} lịch của lô ${ref}: ${jobs.map((j) => `"${j.name}"`).join(", ")}.`;
  }

  const t = await targetOf(ctx, caller, id, "hủy");
  if (!("job" in t)) return t;
  const job = t.job;
  if (!opts.system) return confirmCard(ctx, caller, { action: "cancel", jobIds: [job.id], args: { action: "cancel", id: job.id } }, `${reAsk ? "(mã xác nhận cũ đã hết hạn) " : ""}Huỷ lịch ${short(job.id)} '${cut(job.name, 60)}' (${describeSchedule(job)})?`);
  if (!(await deleteWithReceipt(ctx, caller, job))) return fail("schedule_backend_failed", BACKEND_FAILED_TEXT);
  return `Đã hủy lịch "${job.name}" (id: ${job.id}).`;
}

/** PURE-ish — the job as it would be after the patch (for the card's "old → new"); never written */
function previewOf(job: ScheduledJob, patch: { name?: string; payload?: string; schedule?: ParsedSchedule }): ScheduledJob {
  if (!patch.schedule) return { ...job, name: patch.name ?? job.name, payload: patch.payload ?? job.payload };
  const cols = scheduleColumns(patch.schedule);
  return { ...job, name: patch.name ?? job.name, payload: patch.payload ?? job.payload, scheduleKind: patch.schedule.kind, runAt: cols.runAt, everyMinutes: cols.everyMinutes, cronExpr: cols.cronExpr, nextRunAt: computeNextRun(patch.schedule, new Date()) };
}

/** does the re-read row carry what was asked? (name, payload, schedule columns) */
function matchesPatch(after: ScheduledJob, patch: { name?: string; payload?: string; schedule?: ParsedSchedule }): boolean {
  if (patch.name !== undefined && after.name !== patch.name) return false;
  if (patch.payload !== undefined && after.payload !== patch.payload) return false;
  if (patch.schedule) {
    const c = scheduleColumns(patch.schedule);
    if (after.scheduleKind !== patch.schedule.kind || after.runAt !== c.runAt || after.everyMinutes !== c.everyMinutes || after.cronExpr !== c.cronExpr) return false;
  }
  return true;
}

const readBackText = (before: ScheduledJob, after: ScheduledJob): string =>
  `read_back: ${JSON.stringify({ before: { name: before.name, schedule: describeSchedule(before), enabled: before.enabled }, after: { name: after.name, schedule: describeSchedule(after), enabled: after.enabled } })}`;

export async function doUpdate(ctx: ToolContext, input: UpdateScheduleTaskInput, opts: ChangeOpts = {}): Promise<string | KetQuaLoiTool> {
  const caller = callerOf(ctx);
  const tok = takeConfirmToken(opts.confirmToken ?? input.confirm_token, { accountId: ctx.account.id, threadId: ctx.message.threadId, senderId: caller.senderId, action: "update" });
  const reAsk = !!(opts.confirmToken ?? input.confirm_token) && !tok;
  // turn 2 — the arguments shown on the card win over what the model re-sent
  const args = tok ? (tok.args as Pick<UpdateScheduleTaskInput, "id" | "name" | "payload" | "schedule">) : input;
  if (tok) clearPending(pendingKey(ctx.account.id, ctx.message.threadId));
  if (reAsk && !args.id?.trim()) return ketQuaLoi(EXPIRED_TOKEN_TEXT);

  const t = await targetOf(ctx, caller, tok ? tok.jobIds[0]! : args.id, "sửa");
  if (!("job" in t)) return t;
  const existing = t.job;

  let schedule: ParsedSchedule | undefined;
  if (args.schedule) {
    const parsed = parseSchedule(args.schedule, {
      timeZone: botTimeZone(),
      minIntervalMinutes: getTuning("SCHEDULER_MIN_INTERVAL_MINUTES"),
    });
    if (!parsed.ok) return ketQuaLoi(parsed.error);
    schedule = parsed.schedule;
  }
  const patch = { name: args.name, payload: args.payload, schedule };

  // D145-10: a change of time or content needs the card; a rename alone does not
  const needsCard = !opts.system && !tok && (schedule !== undefined || (args.payload !== undefined && args.payload !== existing.payload));
  if (needsCard) {
    const p = previewOf(existing, patch);
    const lines = [`Sửa lịch ${short(existing.id)} '${cut(existing.name, 60)}'${p.name !== existing.name ? ` → '${cut(p.name, 60)}'` : ""}:`];
    if (schedule) lines.push(`giờ: ${describeSchedule(existing)} → ${describeSchedule(p)}`);
    if (args.payload !== undefined && args.payload !== existing.payload) lines.push(`nội dung: "${cut(existing.payload, 80)}" → "${cut(args.payload, 80)}"`);
    return confirmCard(ctx, caller, { action: "update", jobIds: [existing.id], args: { action: "update", id: existing.id, ...(args.name !== undefined ? { name: args.name } : {}), ...(args.payload !== undefined ? { payload: args.payload } : {}), ...(args.schedule ? { schedule: args.schedule } : {}) } }, `${reAsk ? "(mã xác nhận cũ đã hết hạn) " : ""}${lines.join(" · ")}?`);
  }

  let ok = false;
  try {
    ok = await scheduleBackend.updateJob(existing.accountId, existing.threadId, existing.id, patch);
  } catch (err) {
    log.warn({ event: "schedule", step: "update_failed", err: err instanceof Error ? err.message : String(err) }, "Sửa lịch lỗi");
  }
  const after = ok ? await scheduleBackend.getJob(existing.accountId, existing.threadId, existing.id).catch(() => undefined) : undefined;
  if (!after || !matchesPatch(after, patch)) {
    if (ok) log.warn({ event: "schedule", step: "read_back_mismatch", action: "update" }, "Đọc lại sau sửa không khớp");
    return fail("schedule_backend_failed", BACKEND_FAILED_TEXT);
  }
  await journal(ctx, caller, after, "update", existing, after, { ok: true, read_back: true });
  return `Đã cập nhật lịch "${after.name}" (id: ${after.id}) - ${describeSchedule(after)}. Đọc lại mốc giờ này cho người dùng nghe để họ xác nhận đúng ý.\n${readBackText(existing, after)}`;
}

/** D145-10 (P0): pause / resume = setEnabled (+ computeNextRun from now on resume) ⇒ read back enabled + next_run_at; no card (nothing is lost) */
export async function doSetEnabled(ctx: ToolContext, id: string, enabled: boolean): Promise<string | KetQuaLoiTool> {
  const caller = callerOf(ctx);
  const verb = enabled ? "bật lại" : "tạm dừng";
  const t = await targetOf(ctx, caller, id, verb);
  if (!("job" in t)) return t;
  const job = t.job;
  if (job.enabled === enabled && (!enabled || job.nextRunAt)) return `Lịch "${job.name}" (id: ${job.id}) vốn đã ${enabled ? "đang bật" : "tạm dừng"} - không cần đổi. ${enabled ? describeSchedule(job) : ""}`.trim();
  let next: string | null | undefined;
  if (enabled) {
    if (job.maxRuns !== null && job.runCount >= job.maxRuns) return ketQuaLoi(`Lịch "${job.name}" đã chạy đủ ${job.maxRuns} lần nên không bật lại được. Đặt lịch mới nếu người dùng cần.`);
    try {
      next = computeNextRun(scheduleOf(job, botTimeZone()), new Date());
    } catch {
      next = job.nextRunAt;
    }
  }
  let ok = false;
  try {
    ok = await scheduleBackend.setEnabled(job.accountId, job.threadId, job.id, enabled, next);
  } catch (err) {
    log.warn({ event: "schedule", step: "set_enabled_failed", err: err instanceof Error ? err.message : String(err) }, "Bật / tắt lịch lỗi");
  }
  const after = ok ? await scheduleBackend.getJob(job.accountId, job.threadId, job.id).catch(() => undefined) : undefined;
  if (!after || after.enabled !== enabled || (enabled && next !== undefined && after.nextRunAt !== next)) return fail("schedule_backend_failed", BACKEND_FAILED_TEXT);
  await journal(ctx, caller, after, enabled ? "resume" : "pause", job, after, { ok: true, read_back: true });
  return enabled
    ? `Đã bật lại lịch "${after.name}" (id: ${after.id}) - ${describeSchedule(after)}.\n${readBackText(job, after)}`
    : `Đã tạm dừng lịch "${after.name}" (id: ${after.id}) - sẽ không chạy cho tới khi bật lại.\n${readBackText(job, after)}`;
}
