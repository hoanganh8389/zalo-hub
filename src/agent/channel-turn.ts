// @axis twin-agent-axis@1 surface channel
import { createHash } from "node:crypto";
import { createLogger } from "../shared/logger.js";
import { ThreadType } from "zca-js";
import { z } from "zod";
import { channelRoleOf, type ChannelRole } from "../brain-core/channels/declarations.js";
import { evaluate } from "../brain-core/entitlement/store.js";
import { recordLlmUsage } from "../brain-core/usage/record.js";
import { partialUsageOfSteps } from "../brain-core/usage/read-usage.js"; // [2026-10-13 06:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B30 (G1)
import { recordChannelReplyActivity } from "../brain-core/activity/record-activity.js"; // [2026-10-15 07:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B2
import { identityOfTurn, setUsageIdentity, withUsageScope } from "../brain-core/ledger/usage-identity.js"; // [2026-10-13 01:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B11
import type { AccountConfig } from "../config/account-store.js";
import { getAgent } from "../config/agent-store.js";
import { bizcityAfterTurn, bizcityHistoryWindow } from "../conversation/after-turn.js";
import { bizcityPersonKeyOf } from "../conversation/memory-ladder-store.js";
import { recordContactActivity, type ContactKey, type ContactPlatform } from "../conversation/contact-store.js";
import { appendMessage, getRecentMessages, type StoredMessage } from "../conversation/history-store.js";
import { isBotEnabled, isThreadPaused, markThreadTurn, recordThreadActivity } from "../conversation/thread-store.js";
import { acquireTurnSlot, assertCircuitClosed } from "../tenant/tenant-quota.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";
import { runAgentTurn, type AgentTurnParams } from "./agent-loop.js";
import type { StepTrace } from "./agent-step-trace.js";
import { webChannelPort } from "./channel-port.js";
import { contactOut } from "./contact-ref.js";
import { LoiCauHinhLlm } from "./llm-config-error.js";
import type { TurnAxis } from "./turn-axis.js";

/**
 * PHASE-0.90 S90-F3 (doc 50 §2-§3) - the cell half of "Facebook via Channel Gateway": ONE customer-care turn on an
 * EXTERNAL channel (Messenger, Facebook comment, Zalo OA, …), `channel-inbound@1.0.0` in, `channel-outbound@1.0.0` out.
 *
 *   A1 intake   the site adapter's body through the Hub (`POST /wp/channel/inbound`)
 *   A2 principal ALWAYS `customer` (R-CID-8, D90-4) - decided here from the channel declaration, never read from the body
 *   A3 delivery JSON `parts[]` (the site sends them in the platform's shape, 24 h window respected by the site)
 *   A4 record   contact row, thread + messages under the tenant's web home, one `chat_web` usage line
 *
 * Same `runAgentTurn` as every surface: axis blocks ["base"], no modes, no owner tool, no MCP (`mcpEligible` refuses a
 * customer), no Zalo tool (web-style port with `zalo: null`). The turn never throws and never turns a model failure into
 * a 5xx: a `skip` tells the site to fall back to its old bot (or a human).
 */

export const CHANNEL_INBOUND_CONTRACT_RE = /^channel-inbound@1\.\d+\.\d+$/;
export const CHANNEL_OUTBOUND_CONTRACT = "channel-outbound@1.0.0";

/** Keys the cell never accepts from an adapter (fixture `forbidden_in_request`, R-CID-3 / R-BRAIN-CH-3) */
export const CHANNEL_FORBIDDEN_KEYS: readonly string[] = ["role", "tenant_id", "person_id", "user_hash", "wp_user_id", "principal"];

/** External care platforms this route answers (the others have their own routes: zalo = Zalo adapter, wp/web_guest = twin-agent turn) */
export const CHANNEL_CARE_PLATFORMS: readonly string[] = ["messenger", "fb", "fb_group", "ig", "tiktok_shop", "shopee", "zalo_oa"];

const PLATFORM_LABEL: Record<string, string> = { messenger: "Messenger", fb: "Facebook", fb_group: "Facebook Group", ig: "Instagram", tiktok_shop: "TikTok Shop", shopee: "Shopee", zalo_oa: "Zalo OA" };

const partSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string().max(8000) }),
  z.object({ type: z.literal("image"), url: z.string().url().max(2000) }),
]);

// [2026-10-05 04:29 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-B1-1 — channel-inbound@1.1 `kind` (doc 30 §3/§6). `message` = a customer on an external channel (the
// turn below); `job_result` / `job_due` = internal letters of the site Scheduler (platform `scheduler`, B1-2) that never run a care
// turn. Missing `kind` ⇒ `message`, so every 1.0 adapter keeps working unchanged.
// [2026-10-06 10:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-9 — channel-inbound@1.2 `job_upsert`: dòng Lịch site giao cho cell (cell là đồng hồ duy nhất, D92-11)
export const CHANNEL_INBOUND_KINDS = ["message", "job_result", "job_due", "job_upsert"] as const;
export type ChannelInboundKind = (typeof CHANNEL_INBOUND_KINDS)[number];
/** The site Scheduler's internal channel (channel-declaration@1, B1-2) - the only platform a `job_*` letter may come from */
export const SCHEDULER_PLATFORM = "scheduler";

/** `kind` of a raw body before any shape check (the route branches on it first); absent ⇒ "message", anything else is returned as-is */
// [2026-10-05 05:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-NAMING — hàm/class mới của phase dùng prefix BizCity (hàm bizcityXxx, class BizCityXxx) theo rule đặt tên của BizCity
export function bizcityChannelInboundKindOf(raw: unknown): string {
  const k = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>).kind : undefined;
  return k === undefined || k === null ? "message" : String(k);
}

const contactSchema = z.object({
  platform: z.string().min(1).max(24),
  // contacts.channel_ref is VARCHAR(64) on MySQL
  channel_ref: z.string().min(1).max(64),
  platform_uid: z.string().min(1).max(190),
  display_name: z.string().max(120).optional(),
});
const channelRefSchema = z.object({ platform: z.string().min(1).max(24), channel_ref: z.string().min(1).max(64) });
const traceIdSchema = z.string().min(8).max(80).regex(/^[A-Za-z0-9._:-]+$/);
/** idempotency key of a letter (`sch_<blog>_<run_id>` for a job_result) */
const idemSchema = z.string().min(4).max(190).regex(/^[A-Za-z0-9._:#-]+$/);

/**
 * [2026-10-05 04:29 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-B1-1 — `job{}` of a `job_result` (contract automation-scenario@1 §5, doc 30 §6). Unknown keys are dropped
 * (a minor bump may add fields to `job.data`). An Automation run (`event_type: automation_run`) must name its run, scenario and
 * workflow and carry `progress` (D91-36) so the cell can say "xong k/n bước" / "dừng ở bước k/n".
 */
export const channelJobSchema = z
  .object({
    event_type: z.string().min(1).max(40).regex(/^[a-z0-9_.-]+$/),
    event_id: z.number().int().min(1),
    status: z.enum(["done", "failed"]),
    run_id: z.string().min(1).max(80).optional(),
    scenario: z.string().min(1).max(80).optional(),
    workflow_id: z.number().int().min(1).optional(),
    compose: z.boolean().default(false),
    origin_surface: z.enum(["zalo_1_1", "wp"]).optional(),
    data: z
      .object({
        text: z.string().max(8000).default(""),
        artifacts: z.array(z.object({ kind: z.string().min(1).max(40), title: z.string().max(300).default(""), url: z.string().url().max(2000) })).max(20).default([]),
      })
      .default({ text: "", artifacts: [] }),
    progress: z
      .object({
        ok: z.number().int().min(0),
        total: z.number().int().min(0),
        failed_step: z.number().int().min(1).nullable().default(null),
        failed_block: z.string().max(80).nullable().default(null),
        // [2026-10-09 05:40 PM Johnny Chu - Chu Hoàng Anh] R-AF-13 T5 — log từng bước của kịch bản (cộng thêm; site cũ không gửi)
        steps: z
          .array(
            z.object({
              step: z.number().int().min(1),
              label: z.string().max(80).default(""),
              block: z.string().max(64).default(""),
              // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.97 S97-L13 — "denied" accepted for forward compat; today the site sends failed + code
              status: z.enum(["done", "failed", "skipped", "denied"]),
              ms: z.number().int().min(0).optional(),
              note: z.string().max(160).optional(),
              code: z.string().max(40).regex(/^[a-z0-9_]+$/).optional(),
            }),
          )
          .max(20)
          .optional(),
      })
      .optional(),
    /** job_due only (doc 30 §6): the instruction saved on the calendar row */
    instruction: z.string().max(4000).optional(),
    // [2026-10-06 10:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-7 — EV-3: job_result may name a CRM contact to receive `data.text`
    // verbatim (raw Zalo uid of the contact, optional number). Delivered only into an EXISTING 1-1 thread (never cold outreach).
    deliver_to: z
      .object({
        platform: z.literal("zalo"),
        platform_uid: z.string().trim().min(1).max(190),
        channel_ref: z.string().trim().min(1).max(64).optional(),
      })
      .optional(),
    // [2026-10-18 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A2-3 (I-5) — second-brain receipt: `doc-register@1` rows of the documents just kept (the Sheet mirror's input; cleaned again in sheets/docs-mirror.ts)
    register_rows: z.array(z.record(z.string(), z.unknown())).max(20).optional(),
    // [2026-10-28 01:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 — every kept file AND photo {doc_code, file_name, kind_label}: read right after the receipt, never mirrored into a book
    read_refs: z.array(z.record(z.string(), z.unknown())).max(20).optional(),
    // [2026-10-22 01:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.129 W2 (brain-map@1 receipt_link) — the one-time "Bản đồ não" link of a second-brain receipt.
    // The cell sends it as its OWN fixed sentence after the receipt and never keeps it (history gets a note without the URL, R-PL-8).
    // A malformed link is DROPPED (`.catch`), never a reason to refuse the letter: the receipt itself must still reach the owner.
    panel_link: z
      .object({
        panel: z.string().regex(/^[a-z][a-z_]*(\.[a-z][a-z0-9_]*)?$/),
        label: z.string().max(80).default(""),
        url: z.string().url().max(2000).startsWith("https://"),
        expires_at: z.string().max(40).default(""),
      })
      .optional()
      .catch(undefined),
    // [2026-10-23 10:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — chủ 22:3x: "khi gửi yêu cầu lưu file vào nhóm, thay vì trả lời luôn trong nhóm, trợ lý lại nhắn tin riêng" ⇒ a
    // second-brain receipt of a group file someone ASKED to save goes INTO that group (text only; the one-time map link still goes to the owner's 1-1, never the group).
    // Only a group this number follows; malformed ⇒ dropped (the receipt then goes to the 1-1 as before).
    // [2026-10-24 09:56 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — 1-1 receipt: the newly kept text documents the cell summarises on its own (scheduler/auto-summary.ts); older sites omit it
    summarize: z
      // `summary` (≤ 1500): a DUPLICATE the cell already summarised once — resent as is, no model call (chủ 10:07: TL-7252 sent again)
      .array(z.object({ doc_code: z.string().regex(/^TL-[0-9]{1,12}$/), title: z.string().max(160), summary: z.string().max(1500).optional().catch(undefined) }))
      .max(3)
      .optional()
      .catch(undefined),
    // [2026-10-27 09:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B7 — a second-brain receipt of ONE capture batch (S145-B6 batch_ref): the receipt does not use the daily proactive cap and the
    // cell drains that batch's reads faster. Malformed ⇒ dropped (the receipt is still delivered as before); older sites omit it.
    batch_ref: z.string().regex(/^CB-[0-9a-f]{6}$/).optional().catch(undefined),
    batch_total: z.number().int().min(0).max(1000).optional().catch(undefined),
    deliver_group: z
      // [2026-10-24 01:57 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — + `name` (the group's title, shown in the owner's private notice); optional, older sites omit it
      .object({ gid: z.string().regex(/^[0-9]{3,30}$/), name: z.string().max(120).optional().catch(undefined) })
      .optional()
      .catch(undefined),
  })
  .superRefine((j, ctx) => {
    if (j.event_type !== "automation_run") return;
    for (const k of ["run_id", "scenario", "workflow_id", "progress"] as const) {
      if (j[k] === undefined) ctx.addIssue({ code: "custom", path: [k], message: `bắt buộc khi event_type = automation_run` });
    }
  });

export type ChannelJob = z.infer<typeof channelJobSchema>;

/** [2026-10-05 04:29 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-B1-1 — a `job_result` / `job_due` letter - no message, no thread_key, no platform_meta (it is not a care turn) */
export const channelJobInboundSchema = z
  .object({
    contract: z.string().regex(CHANNEL_INBOUND_CONTRACT_RE),
    kind: z.enum(["job_result", "job_due"]),
    trace_id: traceIdSchema.optional(),
    idem: idemSchema.optional(),
    // [2026-10-05 05:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-B1-1 — doc 30 §3 envelope carries thread_key for every kind; for a job letter it is
    // "sch:<event_id>" (informational - delivery resolves the assigner's 1-1 chat from contact.platform_uid)
    thread_key: z.string().min(1).max(200).optional(),
    tenant: z.object({ key_id: z.number().int().min(1) }),
    contact: contactSchema,
    channel: channelRefSchema,
    job: channelJobSchema,
  })
  .superRefine((b, ctx) => {
    if (!b.idem && !b.job.run_id) ctx.addIssue({ code: "custom", path: ["idem"], message: "cần idem (hoặc job.run_id) để chống gửi trùng" });
  });

export type ChannelJobInbound = z.infer<typeof channelJobInboundSchema>;

/** Idempotency key of a job letter: `idem`, else the run id (contract §5 "Idempotent") */
export function bizcityChannelJobIdemOf(b: Pick<ChannelJobInbound, "idem"> & { job: { run_id?: string } }): string {
  return b.idem ?? `run:${b.job.run_id}`;
}

/**
 * [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — `job{}` của thư `job_due` (fixture cid/channel-inbound.job-due.json, doc 70 §7):
 * site KHÔNG gọi model, nó đánh thức cell với `instruction`. Bắt buộc = `required_in_job_when_due`; tuỳ chọn = `publish_scenario`
 * (slug kịch bản chỉ đăng, K4b) + `workflow_id`. Khoá lạ bị bỏ (minor bump được thêm trường).
 */
export const channelJobDueSchema = z.object({
  event_type: z.string().min(1).max(40).regex(/^[a-z0-9_.-]+$/),
  status: z.literal("due"),
  run_id: z.string().min(1).max(80),
  event_id: z.number().int().min(1),
  instruction: z.string().trim().min(1).max(4000),
  origin_surface: z.string().min(1).max(40).regex(/^[a-z0-9_.-]+$/),
  publish_scenario: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/).optional(),
  workflow_id: z.number().int().min(1).optional(),
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B7 — lịch chạy skill (D102-5): lượt chủ ghim ĐÚNG skill này theo tên
  skill: z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/).optional(),
});

/** [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — thư `job_due`: cùng phong bì với job_result (idem, else `run:<run_id>`) */
export const channelJobDueInboundSchema = z.object({
  contract: z.string().regex(CHANNEL_INBOUND_CONTRACT_RE),
  kind: z.literal("job_due"),
  trace_id: traceIdSchema.optional(),
  idem: idemSchema.optional(),
  thread_key: z.string().min(1).max(200).optional(),
  tenant: z.object({ key_id: z.number().int().min(1) }),
  contact: contactSchema,
  channel: channelRefSchema,
  job: channelJobDueSchema,
});

export type ChannelJobDueInbound = z.infer<typeof channelJobDueInboundSchema>;

const isoUtcSchema = z.string().min(10).max(40).refine((v) => !Number.isNaN(Date.parse(v)), "không phải thời điểm ISO");

/**
 * [2026-10-06 10:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-9 — `job{}` của `job_upsert` (fixture channel-inbound.job-upsert*.json, doc 71 §3).
 * `cancel` chỉ cần op/site_event_id/rev; `upsert` bắt buộc name/kind/text/schedule.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B4 — điều kiện bất thường sống ở module lá scheduler/on-anomaly.ts (record dùng được, không vòng import)
import { onAnomalySchema } from "../scheduler/on-anomaly.js";
export { onAnomalySchema, type OnAnomaly } from "../scheduler/on-anomaly.js";

export const channelJobUpsertSchema = z
  .object({
    // [2026-10-28 06:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B3 (doc 21 §2) — + pause|resume|run_now, CHỈ đi với kind broadcast
    op: z.enum(["upsert", "cancel", "pause", "resume", "run_now"]),
    site_event_id: z.number().int().min(1),
    rev: z.number().int().min(1),
    number_ref: z.string().trim().max(64).optional(),
    name: z.string().trim().min(1).max(180).optional(),
    kind: z.enum(["message", "agent", "broadcast"]).optional(),
    text: z.string().trim().min(1).max(2000).optional(),
    schedule: z
      .discriminatedUnion("kind", [
        z.object({ kind: z.literal("once"), run_at_utc: isoUtcSchema }),
        z.object({ kind: z.literal("cron"), expr: z.string().trim().min(1).max(120), timezone: z.string().trim().min(1).max(64) }),
      ])
      .optional(),
    event_start_utc: isoUtcSchema.optional(),
    // [2026-10-09 08:59 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-W1 — channel-inbound@1.3.0: dòng neo của workflow (D95-21, doc 80 §4).
    // Có workflow_id ⇒ tới giờ cell chạy lượt chủ như job_due (tool đọc + đúng một lần publish_scenario), không chạy lượt cô lập.
    workflow_id: z.number().int().min(1).optional(),
    publish_scenario: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/).optional(),
    // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B4 — automation-scenario 1.7.0 `on_anomaly` của kịch bản (site đã làm sạch): cell kiểm sau lượt chủ, mở tối đa max_per_day việc harness
    on_anomaly: onAnomalySchema.optional(),
    // [2026-10-28 06:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B3 — chiến dịch thông báo nhóm: lịch (schedule_json site) + gói (snapshot) kiểm ở broadcast-schedule.ts
    broadcast: z
      .object({
        broadcast_ref: z.string().regex(/^BC-[0-9a-f]{6,32}$/),
        schedule: z.unknown().optional(),
        pack: z.unknown().optional(),
      })
      .optional(),
    // [2026-10-12 10:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 D100-25 owner-only — `job.target` (guest, channel-inbound@1.4.0) KHÔNG còn đọc: zod bỏ khoá lạ, thư cũ vẫn nhận, lịch luôn gửi cho chủ.
  })
  .superRefine((j, ctx) => {
    if (j.on_anomaly && !j.workflow_id) ctx.addIssue({ code: "custom", path: ["on_anomaly"], message: "chỉ đi kèm workflow_id" });
    if (j.publish_scenario && !j.workflow_id) ctx.addIssue({ code: "custom", path: ["publish_scenario"], message: "chỉ đi kèm workflow_id" });
    if (j.workflow_id && j.kind && j.kind !== "agent") ctx.addIssue({ code: "custom", path: ["kind"], message: "dòng neo workflow luôn là kind agent" });
    // [2026-10-28 06:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B3 — thư thông báo nhóm: không name/text/schedule kiểu Lịch, bắt buộc khối broadcast
    if (j.kind === "broadcast") {
      if (!j.broadcast) ctx.addIssue({ code: "custom", path: ["broadcast"], message: "bắt buộc khi kind = broadcast" });
      else if ((j.op === "upsert" || j.op === "run_now") && j.broadcast.pack === undefined) ctx.addIssue({ code: "custom", path: ["broadcast", "pack"], message: "bắt buộc khi op = upsert | run_now" });
      if (j.op === "upsert" && j.broadcast?.schedule === undefined) ctx.addIssue({ code: "custom", path: ["broadcast", "schedule"], message: "bắt buộc khi op = upsert" });
      return;
    }
    if (j.op === "pause" || j.op === "resume" || j.op === "run_now") ctx.addIssue({ code: "custom", path: ["op"], message: "chỉ dùng với kind = broadcast" });
    if (j.op !== "upsert") return;
    for (const k of ["name", "kind", "text", "schedule"] as const) {
      if (j[k] === undefined) ctx.addIssue({ code: "custom", path: [k], message: "bắt buộc khi op = upsert" });
    }
  });

/** [2026-10-06 10:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-9 — thư `job_upsert`: idem + thread_key bắt buộc (mỗi lần sửa = rev mới = idem mới) */
export const channelJobUpsertInboundSchema = z.object({
  contract: z.string().regex(CHANNEL_INBOUND_CONTRACT_RE),
  kind: z.literal("job_upsert"),
  trace_id: traceIdSchema.optional(),
  idem: idemSchema,
  thread_key: z.string().min(1).max(200),
  tenant: z.object({ key_id: z.number().int().min(1) }),
  contact: contactSchema,
  channel: channelRefSchema,
  job: channelJobUpsertSchema,
});

export type ChannelJobUpsertInbound = z.infer<typeof channelJobUpsertInboundSchema>;

/**
 * [2026-10-09 11:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-W7 — `job_get` (channel-inbound@1.3.0, fixture cid/channel-inbound.job-get.json):
 * site đọc thẳng sự thật của cell cho MỘT dòng Lịch đã giao (nút "Làm mới"). Chỉ đọc, không idem, không đổi gì.
 */
export const channelJobGetInboundSchema = z.object({
  contract: z.string().regex(CHANNEL_INBOUND_CONTRACT_RE),
  kind: z.literal("job_get"),
  trace_id: traceIdSchema.optional(),
  tenant: z.object({ key_id: z.number().int().min(1) }),
  contact: contactSchema,
  channel: channelRefSchema,
  job: z.object({ site_event_id: z.number().int().min(1) }),
});

export type ChannelJobGetInbound = z.infer<typeof channelJobGetInboundSchema>;

export const channelInboundSchema = z.object({
  contract: z.string().regex(CHANNEL_INBOUND_CONTRACT_RE),
  // [2026-10-05 04:29 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-B1-1 — this schema is the `message` kind only - the route sends `job_*` to channelJobInboundSchema first
  kind: z.literal("message").default("message"),
  idem: idemSchema.optional(),
  trace_id: traceIdSchema,
  tenant: z.object({ key_id: z.number().int().min(1) }),
  contact: contactSchema,
  channel: channelRefSchema,
  thread_key: z.string().min(1).max(200),
  message: z.object({
    id: z.string().max(190).optional(),
    text: z.string().max(8000).default(""),
    parts: z.array(partSchema).max(20).optional(),
    sent_at: z.string().max(40).optional(),
  }),
  platform_meta: z.object({
    kind: z.string().max(24).optional(),
    window_24h_until: z.string().max(40).nullable().optional(),
    comment_parent: z.string().max(200).nullable().optional(),
  }),
  /** additive: recent turns the site holds (<= 20, oldest first); the cell keeps its own conversation */
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(8000) })).max(20).default([]),
});

export type ChannelInbound = z.infer<typeof channelInboundSchema>;

/** First forbidden key found at ANY level of the body (the site's own `history[]` turns legitimately carry `role` and are skipped) */
export function findForbiddenKey(body: unknown, depth = 0): string | null {
  if (depth > 6 || !body || typeof body !== "object") return null;
  if (Array.isArray(body)) {
    for (const v of body) {
      const k = findForbiddenKey(v, depth + 1);
      if (k) return k;
    }
    return null;
  }
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
    if (depth === 0 && k === "history") continue;
    if (CHANNEL_FORBIDDEN_KEYS.includes(k)) return k;
    const inner = findForbiddenKey(v, depth + 1);
    if (inner) return inner;
  }
  return null;
}

const h24 = (s: string): string => createHash("sha256").update(s).digest("hex").slice(0, 24);

/** threads.thread_id / messages.thread_id are VARCHAR(64) on MySQL: the readable id when it fits, else a stable hash of (channel, thread) */
export function channelThreadId(platform: string, channelRef: string, threadKey: string): string {
  const plain = `ch:${platform}:${channelRef}:${threadKey}`;
  return plain.length <= 64 ? plain : `ch:${platform}:${h24(`${channelRef}|${threadKey}`)}`;
}

/** Person id the cell stores the contact under (`contacts.user_id`, VARCHAR(64)): stable per (platform, channel, uid), never the raw uid */
export function channelSenderId(platform: string, channelRef: string, platformUid: string): string {
  return `ch:${h24(`${platform}|${channelRef}|${platformUid}`)}`;
}

/** Sessions list name: "Messenger · Nguyễn A" - never a raw id */
export function channelThreadLabel(platform: string, displayName: string | undefined): string {
  return `${PLATFORM_LABEL[platform] ?? platform} · ${displayName?.trim() || "khách"}`;
}

export type ChannelSkipReason = "bot_off" | "no_agent" | "llm_not_configured" | "turn_failed";

export type ChannelOutbound = {
  contract: typeof CHANNEL_OUTBOUND_CONTRACT;
  trace_id: string;
  status: "reply" | "skip";
  skip_reason?: ChannelSkipReason;
  to_contact: { platform: string; channel_ref: string; platform_uid: string };
  thread_key: string;
  parts: { type: "text"; text: string }[];
  constraints: { window_24h_until: string | null; needs_human: boolean };
  contact_out?: { platform: string; channel_ref: string; platform_ref: string; role: ChannelRole };
  usage?: { model: string; tokens: { prompt: number; completion: number } };
};

export type ChannelTurnDeps = {
  /**
   * [2026-10-14 07:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B2/B11/B15 — kênh Meta gọi thẳng cell:
   *   earlier      tin cùng cụm đã gom (cũ → mới); `body` là tin CUỐI cụm và quyết định to_contact / cửa sổ 24 h / trace
   *   toolsOff     tool KHÔNG vào lượt này (cấu hình theo page; chỉ tắt thêm, không bật lại cái Guru/gói đã tắt)
   *   deferAnswer  không ghi câu trả lời vào lịch sử: người gọi tự ghi sau khi Graph gửi THÀNH CÔNG (C7) bằng bizcityPersistChannelAnswer
   */
  earlier?: ChannelInbound[];
  toolsOff?: readonly string[];
  deferAnswer?: boolean;
  run?: typeof runAgentTurn;
  resolveModel?: AgentTurnParams["resolveModel"];
  abortSignal?: AbortSignal;
  now?: () => number;
};

const SKIP_NEEDS_HUMAN: Record<ChannelSkipReason, boolean> = { bot_off: true, no_agent: false, llm_not_configured: false, turn_failed: false };

function base(body: ChannelInbound) {
  return {
    contract: CHANNEL_OUTBOUND_CONTRACT,
    trace_id: body.trace_id,
    to_contact: { platform: body.contact.platform, channel_ref: body.contact.channel_ref, platform_uid: body.contact.platform_uid },
    thread_key: body.thread_key,
  } as const;
}

export function skipOutbound(body: ChannelInbound, reason: ChannelSkipReason): ChannelOutbound {
  return {
    ...base(body),
    status: "skip",
    skip_reason: reason,
    parts: [],
    constraints: { window_24h_until: body.platform_meta.window_24h_until ?? null, needs_human: SKIP_NEEDS_HUMAN[reason] },
  };
}

/** The text of the message: `message.text`, else the text parts joined */
export function channelTextOf(body: ChannelInbound): string {
  const t = body.message.text.trim();
  if (t) return t;
  return (body.message.parts ?? []).flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n").trim();
}

/** A1: the body as the loop's input (synthetic message on the contact's thread) */
export function channelMessageOf(body: ChannelInbound, accountId: string, threadId: string, senderId: string): ParsedMessage {
  return {
    accountId,
    threadId,
    threadType: ThreadType.User,
    isGroup: false,
    senderId,
    senderName: body.contact.display_name?.trim() || "Khách",
    text: channelTextOf(body),
    images: (body.message.parts ?? []).flatMap((p) => (p.type === "image" ? [{ url: p.url }] : [])),
    msgId: body.message.id || body.trace_id,
    cliMsgId: "",
    isSelf: false,
    mentionsMe: false,
    rawData: {},
  };
}

/** A2: facts of the turn - customer on the base block, no modes, no capture, no person (R-CID-6: a link needs a proof) */
export function channelAxisOf(body: ChannelInbound, account: AccountConfig, role: ChannelRole, toolsOff?: readonly string[]): TurnAxis {
  const tenantId = account.tenantId ?? 0;
  return {
    surface: "channel",
    // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-1: the page the customer wrote to (from the Hub-signed connection, never from the customer)
    channelRef: `${body.contact.platform}:${body.channel.channel_ref}`,
    channelCustomerUid: body.contact.platform_uid, // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-3b
    role,
    modes: [],
    blocks: ["base"],
    userHash: "",
    traceId: body.trace_id,
    tenantId,
    accountId: account.id,
    capture: { files: false, remember: false },
    ...(toolsOff && toolsOff.length ? { toolsOff } : {}),
    anchorMsgId: body.message.id || body.trace_id,
    packsRead: [],
    captured: 0,
    rememberCalls: 0,
    contact: contactOut(tenantId, body.contact.platform, body.contact.channel_ref, body.contact.platform_uid),
  };
}

/** The longer of the cell's stored window and the site's copy (same rule as `webHistoryFor`), oldest first. [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-LC1: the window is the tenant's HISTORY_CONTEXT_LIMIT (20) like a Zalo thread — it was a fixed 40 */
export async function channelHistoryFor(accountId: string, threadId: string, body: ChannelInbound): Promise<StoredMessage[]> {
  const fromSite: StoredMessage[] = body.history.filter((h) => h.text.trim()).map((h) => ({ role: h.role, content: h.text }));
  const stored = await getRecentMessages(accountId, threadId, bizcityHistoryWindow(accountId)).catch(() => [] as StoredMessage[]);
  return stored.length >= fromSite.length ? stored : fromSite;
}

async function recordUsage(account: AccountConfig, traceId: string, i: { model: string; usage: Parameters<typeof recordLlmUsage>[0]["usage"]; latencyMs: number; isError?: boolean; errorCode?: string }): Promise<void> {
  // Same purpose / channel as a web turn (`chat_web`): the Hub ingest contract has no other value, the thread tells the platform apart
  await recordLlmUsage({
    tenantId: account.tenantId ?? 0,
    accountId: account.id,
    turnId: `ch.${traceId}`,
    purpose: "chat_web",
    channel: "web",
    provider: "openrouter",
    model: i.model,
    usage: i.usage,
    latencyMs: i.latencyMs,
    isError: i.isError,
    errorCode: i.errorCode,
    finishReason: i.isError ? "error" : "stop",
  });
}

/**
 * Runs one channel turn end to end for the tenant's web home `account`. Never throws. The caller has already checked the
 * body (forbidden keys, tenant, declared + care platform).
 */
export function runChannelTurn(body: ChannelInbound, account: AccountConfig, deps: ChannelTurnDeps = {}): Promise<{ out: ChannelOutbound; axis: TurnAxis | null }> {
  // [2026-10-13 01:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B11 — phạm vi usage của lượt kênh ngoài (luôn là khách)
  return withUsageScope(() => runChannelTurnScoped(body, account, deps));
}

async function runChannelTurnScoped(body: ChannelInbound, account: AccountConfig, deps: ChannelTurnDeps): Promise<{ out: ChannelOutbound; axis: TurnAxis | null }> {
  const now = deps.now ?? Date.now;
  const t0 = now();
  // [2026-10-13 06:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B30 (G1) — bước đã tính tiền của lượt, kể cả khi lượt hỏng (nhánh lỗi ghi token/tiền đã đốt)
  const stepSink: NonNullable<AgentTurnParams["stepSink"]> = [];
  const platform = body.contact.platform;
  const role = channelRoleOf(platform);
  // belt and braces: the route refuses undeclared platforms; a ceiling above customer on a care platform would be a declaration bug
  if (role !== "customer") return { out: skipOutbound(body, "turn_failed"), axis: null };

  const threadId = channelThreadId(platform, body.channel.channel_ref, body.thread_key);
  const senderId = channelSenderId(platform, body.contact.channel_ref, body.contact.platform_uid);
  const key: ContactKey = { platform: platform as ContactPlatform, channelRef: body.contact.channel_ref, platformUid: body.contact.platform_uid };
  const msg = channelMessageOf(body, account.id, threadId, senderId);
  // PHASE-0.109 S109-B2: a gathered cluster - the earlier messages (oldest first) then the last one; one turn answers them all
  const cluster: { body: ChannelInbound; msg: ReturnType<typeof channelMessageOf> }[] = [...(deps.earlier ?? []), body].map((b) => ({ body: b, msg: b === body ? msg : channelMessageOf(b, account.id, threadId, senderId) }));
  const label = channelThreadLabel(platform, body.contact.display_name);

  // The contact row is the person on this channel (one per key); the conversation is (contact, thread). No person link here.
  const keep = async (answer: string): Promise<void> => {
    try {
      for (const c of cluster) {
        const said = c.msg.text || (c.msg.images.length ? "[Khách gửi ảnh]" : "");
        if (said) await appendMessage(account.id, threadId, { role: "user", content: said, senderId, senderName: c.msg.senderName, ...(c.body.message.id ? { externalId: c.body.message.id } : {}) });
      }
      if (answer.trim() && !deps.deferAnswer) await appendMessage(account.id, threadId, { role: "assistant", content: answer });
      await recordThreadActivity({ accountId: account.id, threadId, threadType: ThreadType.User, displayName: label, lastSenderName: msg.senderName, platform, channelRef: body.channel.channel_ref });
    } catch {
      /* best effort: a storage failure must not turn a good answer into an error */
    }
  };
  await recordContactActivity(account.id, senderId, body.contact.display_name?.trim() ?? "", key).catch(() => undefined);

  // "Human took over" mechanism of Zalo threads (bot_enabled / paused_until): the bot stays silent, the message is still kept
  if (!(await isBotEnabled(account.id, threadId).catch(() => true)) || (await isThreadPaused(account.id, threadId).catch(() => false))) {
    await keep("");
    return { out: skipOutbound(body, "bot_off"), axis: null };
  }

  if (!(await getAgent(account.agentId).catch(() => null))) {
    await keep("");
    return { out: skipOutbound(body, "no_agent"), axis: null };
  }

  const axis = channelAxisOf(body, account, role, deps.toolsOff);
  // [2026-10-13 01:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B11 — hàng sổ của lượt kênh ngoài: platform + channel_ref của kênh, khách = platform_ref
  setUsageIdentity(identityOfTurn({ platform, channelRef: body.channel.channel_ref, threadId, role: axis.role, userHash: "", contactPlatformRef: axis.contact?.platform_ref, surface: "channel" }));
  const tenantId = account.tenantId ?? 0;
  const turnLog = createLogger("channel-turn"); // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 R-CCC-3
  const trace: StepTrace[] = [];
  let release: (() => void) | undefined;
  try {
    release = await acquireTurnSlot(tenantId);
    assertCircuitClosed(tenantId);
    if (tenantId > 0) {
      const quyen = await evaluate(tenantId);
      if (!quyen.ok) {
        turnLog.warn({ tenantId, reason: (quyen as { reason?: string }).reason ?? "not_ok" }, "Messenger: tenant không đủ quyền chạy lượt (entitlement) - không trả lời");
        release?.();
        return { out: skipOutbound(body, "turn_failed"), axis };
      }
    }
  } catch {
    release?.();
    return { out: skipOutbound(body, "turn_failed"), axis };
  }

  try {
    const history = await channelHistoryFor(account.id, threadId, body);
    const result = await (deps.run ?? runAgentTurn)({
      port: webChannelPort("channel"),
      account,
      batch: cluster.map((c) => c.msg),
      history,
      trace,
      abortSignal: deps.abortSignal,
      ...(deps.resolveModel ? { resolveModel: deps.resolveModel } : {}),
      purpose: "chat",
      axis,
      stepSink,
    });
    const answer = result.text.trim();
    if (!answer) throw new Error("empty_answer");
    const tokens = { prompt: result.usage.inputTokens, completion: result.usage.outputTokens };
    const model = result.usage.model ?? "";
    await recordUsage(account, body.trace_id, {
      model,
      usage: {
        cost_usd: result.usage.costUsd ?? null,
        prompt_tokens: result.usage.inputTokens,
        completion_tokens: result.usage.outputTokens,
        cached_tokens: result.usage.cachedTokens ?? 0,
        reasoning_tokens: result.usage.reasoningTokens ?? 0,
      },
      latencyMs: now() - t0,
    });
    await keep(answer);
    if (!deps.deferAnswer) {
      await markThreadTurn(account.id, threadId, { status: "ok", role: "customer" });
      // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-LC1: same after-turn hooks as every channel (the deferred path runs them once Meta accepted the answer, in bizcityPersistChannelAnswer)
      bizcityAfterTurn({ accountId: account.id, threadId, platform, role: "customer", personKey: bizcityPersonKeyOf({ platform, platformUid: senderId }), personName: msg.senderName });
    }
    const c = axis.contact!;
    return {
      axis,
      out: {
        ...base(body),
        status: "reply",
        parts: [{ type: "text", text: answer }],
        constraints: { window_24h_until: body.platform_meta.window_24h_until ?? null, needs_human: false },
        contact_out: { platform: c.platform, channel_ref: body.contact.channel_ref, platform_ref: c.platform_ref, role: "customer" },
        usage: { model, tokens },
      },
    };
  } catch (err) {
    await keep("");
    turnLog.warn({ tenantId, err: err instanceof Error ? `${err.name}: ${err.message}`.slice(0, 200) : String(err).slice(0, 200) }, "Messenger: lượt lỗi - không trả lời");
    if (err instanceof LoiCauHinhLlm) return { out: skipOutbound(body, "llm_not_configured"), axis };
    await recordUsage(account, body.trace_id, { model: "", usage: partialUsageOfSteps(stepSink), latencyMs: now() - t0, isError: true, errorCode: "turn_failed" });
    await markThreadTurn(account.id, threadId, { status: "error", role: "customer" });
    return { out: skipOutbound(body, "turn_failed"), axis };
  } finally {
    release?.();
  }
}

/**
 * [2026-10-14 07:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B11 (C7) — the answer enters the history the model reads ONLY after Meta accepted it.
 * Called by the Messenger runner after Graph says "sent"; a failed send calls bizcityMarkChannelAnswerUnsent instead, so the next turn never
 * leans on a sentence the customer did not receive.
 */
export async function bizcityPersistChannelAnswer(account: AccountConfig, body: ChannelInbound, answer: string): Promise<void> {
  const threadId = channelThreadId(body.contact.platform, body.channel.channel_ref, body.thread_key);
  try {
    if (answer.trim()) await appendMessage(account.id, threadId, { role: "assistant", content: answer });
    await markThreadTurn(account.id, threadId, { status: "ok", role: "customer" });
    // [2026-10-15 07:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B2 — the channel ACCEPTED the answer ⇒ one `reply_delivered` row in the ledger (R-ACTIVITY-3); never throws
    await recordChannelReplyActivity({
      tenantId: account.tenantId ?? 0,
      accountId: account.id,
      platform: body.contact.platform,
      channelRef: body.channel.channel_ref,
      threadId,
      contactChannelRef: body.contact.channel_ref,
      contactUid: body.contact.platform_uid,
      turnId: body.trace_id,
      code: "reply_delivered",
    });
    // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-LC1: AFTER runs only once the provider accepted the answer (doc 30 I1)
    const platform = body.contact.platform;
    bizcityAfterTurn({ accountId: account.id, threadId, platform, role: "customer", personKey: bizcityPersonKeyOf({ platform, platformUid: channelSenderId(platform, body.contact.channel_ref, body.contact.platform_uid) }), personName: body.contact.display_name?.trim() || undefined });
  } catch {
    /* best effort, like keep() */
  }
}

export async function bizcityMarkChannelAnswerUnsent(account: AccountConfig, body: ChannelInbound): Promise<void> {
  const threadId = channelThreadId(body.contact.platform, body.channel.channel_ref, body.thread_key);
  await markThreadTurn(account.id, threadId, { status: "error", role: "customer" }).catch(() => undefined);
}
