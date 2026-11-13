/**
 * Bizcity Central Brain - nhận lịch từ Lịch của site (job_upsert) thành job của cell: cell là đồng hồ duy nhất (D92-11).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
import { createHash } from "node:crypto";
import { ThreadType } from "zca-js";
import type { ChannelJobUpsertInbound, OnAnomaly } from "../agent/channel-turn.js";
import { listAccountsOfTenant, type AccountConfig } from "../config/account-store.js";
import { getTuning } from "../config/runtime-tuning-settings.js";
import { ensureWebHomeAccount } from "../conversation/web-home-store.js";
import { createLogger } from "../shared/logger.js";
import { claimOutbound, completeOutbound, failOutbound } from "../wp-surface/outbound-idempotency-store.js";
import { getRunningAccountApi } from "../zalo/account-manager.js";
import { bizcityResolveJobResultRecipient } from "./job-result-delivery.js";
import { parseSchedule, type ParsedSchedule } from "./schedule-parser.js";
import {
  bizcityCancelSiteJob,
  bizcityGetJobBySiteEvent,
  bizcityUpdateSiteJob,
  createJob,
  type ScheduledJob,
} from "./scheduled-job-store.js";
import { checkThreadJobCap, type ThreadJobCapResult } from "./scheduled-job-thread-cap.js";
import { bizcitySetSiteJobWorkflow } from "./site-workflow-job.js";
import { bizcityApplyBroadcastJob, type BroadcastIntakeAck } from "../broadcast/broadcast-schedule.js";
import type { JobKind } from "./scheduled-job-record.js";

const log = createLogger("site-job-intake");

/**
 * [2026-10-06 10:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-10 — một thư `job_upsert` (channel-inbound@1.2, doc 71 §3/§4.3).
 * Route đã kiểm khoá cấm, hình dạng, tenant, kênh `scheduler`, client instance. Thứ tự ở đây:
 *   1. idem: gửi lại cùng thư ⇒ ack `duplicate`; cùng idem khác thân (= cùng rev) ⇒ rơi xuống bước 2 ⇒ `duplicate`.
 *   2. job theo (tenant, site_event_id): rev cell giữ > rev thư ⇒ 409 stale_rev; bằng ⇒ `duplicate` (giữ bản đầu).
 *   3. cancel ⇒ tắt job (mirror thấy "cancelled"); không có job ⇒ accepted, job_id null.
 *   4. upsert ⇒ người nhận = owner/staff mang hash `contact.platform_uid` trên một số của tenant (ưu tiên `number_ref`),
 *      cùng hàm giải của job_result; không ai ⇒ 409 owner_agent_not_found. Trần job/thread như lịch tạo qua chat ⇒ 409 job_cap_reached.
 */

export type JobUpsertAck = {
  ok: true;
  kind: "job_upsert";
  status: "accepted" | "duplicate";
  job_id: string | null;
  next_run_at?: string | null;
  /** [2026-10-28 06:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B3 — lần chạy vừa khởi động (thông báo nhóm mode now / run_now) */
  run_ref?: string;
};

/** Từ chối có mã: route đổi thành lỗi bốn trường */
export class BizCitySiteJobRefusal extends Error {
  constructor(
    readonly status: 400 | 409,
    readonly code: string,
    message: string,
    readonly hint: string,
  ) {
    super(message);
    this.name = "BizCitySiteJobRefusal";
  }
}

export type SiteJobIntakeDeps = {
  now?: Date;
  home?: (keyId: number) => Promise<AccountConfig>;
  listAccountsOfTenant?: (tenantId: number) => Promise<AccountConfig[]>;
  isRunning?: (accountId: string) => boolean;
  checkCap?: (accountId: string, threadId: string) => Promise<ThreadJobCapResult>;
  minIntervalMinutes?: number;
  /** PHASE-0.95 S95-W2 seam: gắn dấu workflow cho job vừa ghi */
  setWorkflow?: (id: string, workflowId: number | null, publishScenario: string | null, onAnomaly?: OnAnomaly | null) => Promise<void>;
  /** PHASE-0.146 seam: chạy thông báo nhóm (mode now / run_now) - test không gửi thật */
  startBroadcast?: import("../broadcast/broadcast-schedule.js").BroadcastIntakeDeps["start"];
};

type Job = ChannelJobUpsertInbound["job"];

function bizcityDuplicateAck(jobId: string | null): JobUpsertAck {
  return { ok: true, kind: "job_upsert", status: "duplicate", job_id: jobId };
}

/** Lịch của thư ⇒ ParsedSchedule; cron qua cùng lưới chặn "quá dày" của lịch tạo qua chat, theo timezone của site */
export function bizcitySiteJobSchedule(schedule: NonNullable<Job["schedule"]>, minIntervalMinutes: number, now: Date): { ok: true; schedule: ParsedSchedule; timezone: string } | { ok: false; error: string } {
  if (schedule.kind === "once") return { ok: true, schedule: { kind: "once", runAtUtc: new Date(schedule.run_at_utc).toISOString() }, timezone: "" };
  const parsed = parseSchedule({ kind: "cron", expr: schedule.expr }, { timeZone: schedule.timezone, minIntervalMinutes, now });
  return parsed.ok ? { ok: true, schedule: parsed.schedule, timezone: schedule.timezone } : parsed;
}

/** Owner/staff mang hash này trên một số của tenant - số `number_ref` trước, rồi mọi số (cùng luật chọn của job_result) */
export function bizcityResolveSiteJobRecipient(userHash: string, accounts: readonly AccountConfig[], isRunning: (id: string) => boolean, numberRef?: string) {
  const preferred = numberRef ? accounts.filter((a) => a.id === numberRef) : [];
  return (preferred.length ? bizcityResolveJobResultRecipient(userHash, preferred, isRunning) : null) ?? bizcityResolveJobResultRecipient(userHash, accounts, isRunning);
}

async function bizcityApplySiteJob(letter: ChannelJobUpsertInbound, keyId: number, deps: SiteJobIntakeDeps): Promise<JobUpsertAck> {
  const job = letter.job;
  // [2026-10-28 06:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B3 — thông báo nhóm khoá theo (tenant, broadcast_ref), không theo site_event_id (doc 21 §2)
  if (job.kind === "broadcast") {
    const isRunningB = deps.isRunning ?? ((id: string) => Boolean(getRunningAccountApi(id)));
    const r = await bizcityApplyBroadcastJob(letter, keyId, {
      now: deps.now ?? new Date(),
      accounts: await (deps.listAccountsOfTenant ?? listAccountsOfTenant)(keyId),
      resolve: (hash, accounts, numberRef) => bizcityResolveSiteJobRecipient(hash, accounts, isRunningB, numberRef),
      minIntervalMinutes: deps.minIntervalMinutes,
      start: deps.startBroadcast,
    });
    if ("refused" in r) throw new BizCitySiteJobRefusal(r.status, r.code, r.message, r.hint);
    return r satisfies BroadcastIntakeAck;
  }
  const existing = await bizcityGetJobBySiteEvent(keyId, job.site_event_id);
  if (existing && (existing.siteRev ?? 0) > job.rev) {
    throw new BizCitySiteJobRefusal(409, "stale_rev", "Bản lịch này cũ hơn bản cell đang giữ", `Cell đang giữ rev ${existing.siteRev}; bỏ thư rev ${job.rev}, không thử lại.`);
  }
  if (existing && existing.siteRev === job.rev) return bizcityDuplicateAck(existing.id);

  if (job.op === "cancel") {
    if (!existing) return { ok: true, kind: "job_upsert", status: "accepted", job_id: null };
    await bizcityCancelSiteJob(existing.id, job.rev);
    return { ok: true, kind: "job_upsert", status: "accepted", job_id: existing.id };
  }

  const accounts = await (deps.listAccountsOfTenant ?? listAccountsOfTenant)(keyId);
  const isRunning = deps.isRunning ?? ((id: string) => Boolean(getRunningAccountApi(id)));
  const who = bizcityResolveSiteJobRecipient(letter.contact.platform_uid, accounts, isRunning, job.number_ref || undefined);
  if (!who) {
    throw new BizCitySiteJobRefusal(
      409,
      "owner_agent_not_found",
      "Người tạo lịch không còn là chủ/nhân sự của số Zalo nào",
      "Kết nối trợ lý (four-step) cho tài khoản này rồi site gửi lại; cell không nhắc cho ai khác.",
    );
  }
  const now = deps.now ?? new Date();
  const sch = bizcitySiteJobSchedule(job.schedule!, deps.minIntervalMinutes ?? getTuning("SCHEDULER_MIN_INTERVAL_MINUTES"), now);
  if (!sch.ok) throw new BizCitySiteJobRefusal(400, "invalid_param", "Lịch lặp của dòng Lịch không hợp lệ", sch.error);

  const accountId = who.account.id;
  const sameSlot = existing && existing.enabled && existing.accountId === accountId && existing.threadId === who.uid;
  if (!sameSlot) {
    const cap = await (deps.checkCap ?? checkThreadJobCap)(accountId, who.uid);
    if (!cap.ok) throw new BizCitySiteJobRefusal(409, "job_cap_reached", cap.reason, "Tắt/xoá bớt lịch nhắc đang bật của người này rồi lưu lại dòng Lịch.");
  }

  const fields = { accountId, threadId: who.uid, threadType: ThreadType.User, createdBy: who.uid, name: job.name!, kind: job.kind as JobKind, payload: job.text!, schedule: sch.schedule, timezone: sch.timezone, now };
  let saved: ScheduledJob | undefined;
  if (existing) {
    saved = await bizcityUpdateSiteJob(existing.id, { ...fields, siteRev: job.rev });
  } else {
    saved = await createJob({ ...fields, origin: "site", siteEventId: job.site_event_id, siteRev: job.rev });
  }
  if (!saved) throw new Error("job vừa ghi không đọc lại được");
  // [2026-10-09 09:04 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-W2 — channel-inbound@1.3.0: dòng neo workflow (D95-21). Luôn ghi (kể cả null):
  // một dòng Lịch thôi là workflow thì job cũng thôi chạy như job_due.
  if (job.workflow_id || saved.workflowId) {
    await (deps.setWorkflow ?? bizcitySetSiteJobWorkflow)(saved.id, job.workflow_id ?? null, job.publish_scenario ?? null, job.on_anomaly ?? null); // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B4
  }
  log.info({ keyId, siteEventId: job.site_event_id, rev: job.rev, jobId: saved.id, accountId, role: who.role, created: !existing, workflowId: job.workflow_id ?? null }, "Nhận lịch từ Lịch site");
  return { ok: true, kind: "job_upsert", status: "accepted", job_id: saved.id, next_run_at: saved.nextRunAt };
}

/** [2026-10-06 10:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-10 — nhận một thư job_upsert (xem chú thích trên). Ném `BizCitySiteJobRefusal` khi từ chối có mã. */
export async function bizcityIntakeSiteJob(letter: ChannelJobUpsertInbound, keyId: number, deps: SiteJobIntakeDeps = {}): Promise<JobUpsertAck> {
  const home = await (deps.home ?? ensureWebHomeAccount)(keyId);
  // thư trừ trường vận chuyển: gửi lại với trace_id mới vẫn là cùng thư
  const hash = createHash("sha256").update(JSON.stringify({ kind: letter.kind, contact: letter.contact, channel: letter.channel, job: letter.job })).digest("hex");
  const claim = await claimOutbound(keyId, home.id, `ju:${letter.idem}`, hash);
  if (claim.status === "replayed") return bizcityDuplicateAck(typeof claim.response?.job_id === "string" ? claim.response.job_id : null);
  if (claim.status === "in_progress") throw new BizCitySiteJobRefusal(409, "in_progress", "Bản lịch này đang được xử lý", "Thử lại sau.");
  const claimId = claim.status === "claimed" ? claim.id : null;
  try {
    const ack = await bizcityApplySiteJob(letter, keyId, deps);
    if (claimId !== null) await completeOutbound(claimId, ack);
    return ack;
  } catch (err) {
    if (claimId !== null) await failOutbound(claimId);
    throw err;
  }
}
