// @contract channel-inbound@1.0.0
import { createHash } from "node:crypto";
import { Hono, type Context } from "hono";
import { CHANNEL_NOT_DECLARED, isDeclared } from "../../brain-core/channels/declarations.js";
import {
  CHANNEL_CARE_PLATFORMS,
  SCHEDULER_PLATFORM,
  bizcityChannelInboundKindOf,
  channelInboundSchema,
  bizcityChannelJobIdemOf,
  channelJobInboundSchema,
  channelJobDueInboundSchema,
  channelJobUpsertInboundSchema,
  channelJobGetInboundSchema,
  channelTextOf,
  findForbiddenKey,
  runChannelTurn,
  type ChannelTurnDeps,
} from "../../agent/channel-turn.js";
import { ensureWebHomeAccount, ensureWebHomeGuru } from "../../conversation/web-home-store.js";
import { getAccount } from "../../config/account-store.js";
import { bizcityDeliverJobResult, JOB_RESULT_DELIVERY_PENDING, BizCityJobResultRefusal } from "../../scheduler/job-result-delivery.js";
// [2026-10-06 10:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-9 — job_upsert ⇒ site-job-intake (một ack)
import { bizcityIntakeSiteJob, BizCitySiteJobRefusal } from "../../scheduler/site-job-intake.js";
import { bizcityGetJobBySiteEvent } from "../../scheduler/scheduled-job-store.js";
import { scheduleLabel } from "../../scheduler/scheduled-job-mirror.js";
// [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — job_due ⇒ một lượt chủ nội bộ, kết quả vào chat 1-1 (ack, không phải channel-outbound)
import { bizcityReceiveJobDue as bizcityRunJobDue } from "../../scheduler/job-due-turn.js";
import { claimOutbound, completeOutbound, failOutbound } from "../outbound-idempotency-store.js";
import { fail } from "../errors.js";
import { logWp, type WpEnv } from "../middleware.js";
import { BIZCITY_CLIENT_WIDE, bizcityNoteClientSync } from "../../brain-core/packs/client-sync-log.js"; // [2026-10-08 02:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-11

/**
 * PHASE-0.90 S90-F3 - `POST /wp/channel/inbound` (Hub → cell only: `/wp/*` is loopback + Bearer cell secret +
 * X-BizCity-Key-Id). Body = `channel-inbound@1.0.0` built by the site adapter (Messenger / Facebook comment / …); answer =
 * ONE JSON `channel-outbound@1.0.0` (`reply` with `parts[]`, or `skip` with a reason - never a 5xx for a model failure).
 *
 * Order of refusals: forbidden key (400) → shape (400) → tenant (403) → platform declared (403 channel_not_declared) →
 * platform is a care channel handled here (400). The role is never read from the body: an external channel is `customer`.
 *
 * [2026-10-05 04:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-BC-W3.1 — channel-inbound@1.1 `kind` is read right after the forbidden-key check: `job_result` ⇒
 * `bizcityReceiveJobResult` (an ack, not a turn); `job_due` ⇒ 400 kind_not_supported (not open yet); missing / `message` ⇒ the turn
 * below, unchanged.
 * [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — `job_due` is open: `bizcityReceiveJobDue` (one internal owner turn, an ack).
 */
// [2026-10-05 05:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-2.4 — `bizcityDeliverJobResult` tiêm được (test); mặc định là giao thật
// [2026-10-05 05:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-NAMING — hàm/class mới của phase dùng prefix BizCity (hàm bizcityXxx, class BizCityXxx) theo rule đặt tên của BizCity
// [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — + bizcityRunJobDue tiêm được (test)
export type ChannelInboundDeps = ChannelTurnDeps & { bizcityDeliverJobResult?: typeof bizcityDeliverJobResult; bizcityIntakeSiteJob?: typeof bizcityIntakeSiteJob; bizcityRunJobDue?: typeof bizcityRunJobDue };

export function makeChannelInboundRoutes(deps: ChannelInboundDeps = {}) {
  return new Hono<WpEnv>().post("/channel/inbound", async (c) => {
    const raw = await c.req.json().catch(() => null);
    const bad = findForbiddenKey(raw);
    if (bad) {
      return fail(c, 400, "invalid_param", `Trường "${bad}" không được gửi trong channel-inbound@1`, `Bỏ "${bad}" khỏi body: tenant lấy từ khoá gọi, vai trò do cell quyết (khách của kênh ngoài luôn là customer).`);
    }
    // [2026-10-05 04:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-BC-W3.1 — branch on `kind` BEFORE the care-platform gate and the "must have text/image" check
    const kind = bizcityChannelInboundKindOf(raw);
    if (kind === "job_result") return bizcityReceiveJobResult(c, raw, deps.bizcityDeliverJobResult ?? bizcityDeliverJobResult);
    // [2026-10-06 10:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-9 — cell là đồng hồ duy nhất của dòng Lịch site (D92-11)
    if (kind === "job_upsert") return bizcityReceiveJobUpsert(c, raw, deps.bizcityIntakeSiteJob ?? bizcityIntakeSiteJob);
    // [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — job_due mở: một lượt chủ nội bộ (doc 70 §7 bước 4), không còn 400 kind_not_supported
    if (kind === "job_due") return bizcityReceiveJobDue(c, raw, deps.bizcityRunJobDue ?? bizcityRunJobDue, deps);
    // [2026-10-09 11:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-W7 — "Làm mới": site đọc sự thật của cell cho một dòng Lịch đã giao
    if (kind === "job_get") return bizcityReceiveJobGet(c, raw);
    if (kind !== "message") {
      return fail(c, 400, "invalid_param", `kind "${kind.slice(0, 24)}" không hợp lệ`, 'kind là "message", "job_result", "job_upsert", "job_due" hoặc "job_get" (bỏ trống = "message").');
    }
    const parsed = channelInboundSchema.safeParse(raw);
    if (!parsed.success) {
      return fail(c, 400, "invalid_param", "Body channel-inbound@1 không hợp lệ", parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    }
    const body = parsed.data;
    if (!channelTextOf(body) && !(body.message.parts ?? []).some((p) => p.type === "image")) {
      return fail(c, 400, "invalid_param", "Tin không có nội dung", "message.text hoặc message.parts phải có chữ hoặc ảnh.");
    }
    const keyId = c.get("tenant").keyId;
    if (body.tenant.key_id !== keyId) return fail(c, 403, "tenant_mismatch", "key_id của body khác khoá đang gọi", "Site chỉ được gửi tin của chính key mình.");
    const platform = body.channel.platform;
    // S90-G1: the cell refuses a turn whose platform is not declared (same four fields as the fixture's `refusal`)
    for (const p of [platform, body.contact.platform]) {
      if (!isDeclared(p)) return bizcityNotDeclared(c);
    }
    if (body.contact.platform !== platform || body.contact.channel_ref !== body.channel.channel_ref) {
      return fail(c, 400, "invalid_param", "contact và channel không cùng một kênh", "contact.platform / channel_ref phải bằng channel.platform / channel_ref.");
    }
    if (!CHANNEL_CARE_PLATFORMS.includes(platform)) {
      return fail(c, 400, "invalid_param", `Kênh "${platform}" không đi qua /channel/inbound`, "Zalo đi qua listener của số; wp / web_guest đi qua /wp/twin-agent/turn.");
    }

    const home = await ensureWebHomeAccount(keyId);
    // the site's default Guru answers (profile/context pulled through the Hub), same as the web home of PUT /wp/web-home
    await ensureWebHomeGuru(keyId, home).catch(() => undefined);
    const acc = (await getAccount(home.id)) ?? home;
    const { out, axis } = await runChannelTurn(body, acc, { ...deps, abortSignal: c.req.raw.signal });
    logWp(c, "channel.inbound", { platform, role: axis?.role ?? "customer", status: out.status, ...(out.skip_reason ? { skip: out.skip_reason } : {}) });
    return c.json(out, 200);
  });
}

export const channelInboundRoutes = makeChannelInboundRoutes();

const bizcityNotDeclared = (c: Context<WpEnv>) =>
  c.json(
    { ok: false, success: false, code: CHANNEL_NOT_DECLARED.code, error: CHANNEL_NOT_DECLARED.code, message: CHANNEL_NOT_DECLARED.message, hint: CHANNEL_NOT_DECLARED.hint, help_code: CHANNEL_NOT_DECLARED.help_code },
    CHANNEL_NOT_DECLARED.status,
  );

/** [2026-10-05 04:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-BC-W3.1 — the ack of a `job_result` - NOT a turn (no channel-outbound, no model call) */
export type JobResultAck = {
  ok: true;
  kind: "job_result";
  status: "accepted" | "duplicate";
  delivered: boolean;
  skip_reason?: string;
};

/**
 * [2026-10-05 04:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-BC-W3.1 — `kind: job_result` (contract automation-scenario@1 §5, doc 30 §3): a letter of the site
 * Scheduler on the internal `scheduler` channel. Refusals: shape (400) → tenant (403) → declared (403) → platform is `scheduler`
 * and contact = channel (400). Idempotent by `idem` (else `job.run_id`) in `outbound_idempotency` under the tenant's web home:
 * a replay returns the stored ack with `status: duplicate`; same key + different letter ⇒ 409 idempotency_conflict.
 * Delivery into the assigner's 1-1 chat: `bizcityDeliverJobResult` (AX-2.4, scheduler/job-result-delivery.ts) - a refusal (assigner no
 * longer owner/staff) ⇒ 409 `principal_unknown` and the idem claim is released.
 */
async function bizcityReceiveJobResult(c: Context<WpEnv>, raw: unknown, deliver: typeof bizcityDeliverJobResult) {
  const parsed = channelJobInboundSchema.safeParse(raw);
  if (!parsed.success) {
    return fail(c, 400, "invalid_param", "Body job_result (channel-inbound@1.1) không hợp lệ", parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  }
  const body = parsed.data;
  const keyId = c.get("tenant").keyId;
  if (body.tenant.key_id !== keyId) return fail(c, 403, "tenant_mismatch", "key_id của body khác khoá đang gọi", "Site chỉ được gửi tin của chính key mình.");
  for (const p of [body.channel.platform, body.contact.platform]) if (!isDeclared(p)) return bizcityNotDeclared(c);
  if (body.channel.platform !== SCHEDULER_PLATFORM || body.contact.platform !== SCHEDULER_PLATFORM) {
    return fail(c, 400, "invalid_param", "job_result chỉ đi trên kênh nội bộ scheduler", 'channel.platform và contact.platform phải là "scheduler" (kết quả việc của Lịch site).');
  }
  if (body.contact.channel_ref !== body.channel.channel_ref) {
    return fail(c, 400, "invalid_param", "contact và channel không cùng một kênh", "contact.channel_ref phải bằng channel.channel_ref (client_instance_id của site).");
  }
  // [2026-10-05 05:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-B-4.1 — Hub (112 H-6) gắn `x-bizcity-client-instance` = site của khoá gọi:
  // có header mà khác channel_ref ⇒ 403 (một site không gửi kết quả nhân danh site khác cùng key). Chưa có header ⇒ nhận như cũ.
  const clientInstance = (c.req.header("x-bizcity-client-instance") ?? "").trim();
  if (clientInstance && clientInstance !== body.channel.channel_ref) {
    return fail(c, 403, "client_instance_mismatch", "channel_ref khác site của khoá đang gọi", "job_result chỉ được mang client_instance_id của chính site gửi (Hub gắn x-bizcity-client-instance).");
  }

  const home = await ensureWebHomeAccount(keyId);
  const idem = bizcityChannelJobIdemOf(body);
  // the letter minus its transport fields: a resend with a new trace_id is still the same letter
  const hash = createHash("sha256").update(JSON.stringify({ kind: body.kind, contact: body.contact, channel: body.channel, job: body.job })).digest("hex");
  const claim = await claimOutbound(keyId, home.id, `jr:${idem}`, hash);
  if (claim.status === "replayed") {
    logWp(c, "channel.inbound.job_result", { event_type: body.job.event_type, job_status: body.job.status, status: "duplicate" });
    bizcityNoteClientSync(keyId, BIZCITY_CLIENT_WIDE, { kind: "job_result", ok: true, detail: { event_type: body.job.event_type, job_status: body.job.status, status: "duplicate" } });
    return c.json({ ...(claim.response as JobResultAck), status: "duplicate" } satisfies JobResultAck, 200);
  }
  if (claim.status === "in_progress") return fail(c, 409, "in_progress", "Kết quả này đang được xử lý", "Thử lại sau.");
  if (claim.status === "conflict") return fail(c, 409, "idempotency_conflict", "idem đã gửi với nội dung khác", "Một lần chạy chỉ có một kết quả (đổi idem nếu là lần chạy khác).");

  try {
    const delivery = await deliver(body, home);
    const ack: JobResultAck = { ok: true, kind: "job_result", status: "accepted", delivered: delivery.delivered, ...(delivery.delivered ? {} : { skip_reason: delivery.skip_reason ?? JOB_RESULT_DELIVERY_PENDING }) };
    await completeOutbound(claim.id, ack);
    logWp(c, "channel.inbound.job_result", { event_type: body.job.event_type, job_status: body.job.status, status: "accepted", delivered: ack.delivered, ...(ack.skip_reason ? { skip: ack.skip_reason } : {}) });
    bizcityNoteClientSync(keyId, BIZCITY_CLIENT_WIDE, { kind: "job_result", ok: true, detail: { event_type: body.job.event_type, job_status: body.job.status, status: "accepted", delivered: ack.delivered, ...(ack.skip_reason ? { skip: ack.skip_reason } : {}) } });
    return c.json(ack, 200);
  } catch (err) {
    await failOutbound(claim.id);
    // [2026-10-05 05:24 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-2.4 — từ chối có mã (người giao không còn là chủ/nhân sự) ⇒ 409 bốn trường; khoá idem đã nhả để site gửi lại sau khi bundle đồng bộ
    if (err instanceof BizCityJobResultRefusal) {
      logWp(c, "channel.inbound.job_result", { event_type: body.job.event_type, job_status: body.job.status, status: "refused", code: err.code });
      bizcityNoteClientSync(keyId, BIZCITY_CLIENT_WIDE, { kind: "job_result", ok: false, detail: { event_type: body.job.event_type, status: "refused", code: err.code } });
      return fail(c, err.status, err.code, err.message, err.hint);
    }
    return fail(c, 502, "job_result_failed", "Cell chưa nhận được kết quả việc", err instanceof Error ? err.message.slice(0, 200) : "lỗi không rõ");
  }
}

/**
 * [2026-10-06 10:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-9 — `kind: job_upsert` (channel-inbound@1.2, doc 71 §3): dòng Lịch site giao cho cell.
 * Cùng hàng rào với job_result: shape (400) → tenant (403) → declared (403) → kênh `scheduler` + contact = channel (400) →
 * x-bizcity-client-instance khớp channel_ref (403). Phần còn lại (idem, rev, người nhận, trần) ở `bizcityIntakeSiteJob`.
 */
async function bizcityReceiveJobUpsert(c: Context<WpEnv>, raw: unknown, intake: typeof bizcityIntakeSiteJob) {
  const parsed = channelJobUpsertInboundSchema.safeParse(raw);
  if (!parsed.success) {
    return fail(c, 400, "invalid_param", "Body job_upsert (channel-inbound@1.2) không hợp lệ", parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  }
  const body = parsed.data;
  const keyId = c.get("tenant").keyId;
  if (body.tenant.key_id !== keyId) return fail(c, 403, "tenant_mismatch", "key_id của body khác khoá đang gọi", "Site chỉ được gửi lịch của chính key mình.");
  for (const p of [body.channel.platform, body.contact.platform]) if (!isDeclared(p)) return bizcityNotDeclared(c);
  if (body.channel.platform !== SCHEDULER_PLATFORM || body.contact.platform !== SCHEDULER_PLATFORM) {
    return fail(c, 400, "invalid_param", "job_upsert chỉ đi trên kênh nội bộ scheduler", 'channel.platform và contact.platform phải là "scheduler" (dòng Lịch của site).');
  }
  if (body.contact.channel_ref !== body.channel.channel_ref) {
    return fail(c, 400, "invalid_param", "contact và channel không cùng một kênh", "contact.channel_ref phải bằng channel.channel_ref (client_instance_id của site).");
  }
  const clientInstance = (c.req.header("x-bizcity-client-instance") ?? "").trim();
  if (clientInstance && clientInstance !== body.channel.channel_ref) {
    return fail(c, 403, "client_instance_mismatch", "channel_ref khác site của khoá đang gọi", "job_upsert chỉ được mang client_instance_id của chính site gửi (Hub gắn x-bizcity-client-instance).");
  }
  const trace = { op: body.job.op, site_event_id: body.job.site_event_id, rev: body.job.rev };
  try {
    const ack = await intake(body, keyId);
    logWp(c, "channel.inbound.job_upsert", { ...trace, status: ack.status, job_id: ack.job_id });
    return c.json(ack, 200);
  } catch (err) {
    if (err instanceof BizCitySiteJobRefusal) {
      logWp(c, "channel.inbound.job_upsert", { ...trace, status: "refused", code: err.code });
      return fail(c, err.status, err.code, err.message, err.hint);
    }
    return fail(c, 502, "job_upsert_failed", "Cell chưa nhận được lịch", err instanceof Error ? err.message.slice(0, 200) : "lỗi không rõ");
  }
}

/**
 * [2026-10-09 11:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-W7 — `kind: job_get` (fixture cid/channel-inbound.job-get.json): same fences as job_upsert
 * (shape 400 → tenant 403 → declared 403 → `scheduler` + contact = channel 400 → x-bizcity-client-instance 403), read only. The job is looked
 * up by (tenant of the calling key, site_event_id): a site can only ever read the rows it handed over itself.
 */
async function bizcityReceiveJobGet(c: Context<WpEnv>, raw: unknown) {
  const parsed = channelJobGetInboundSchema.safeParse(raw);
  if (!parsed.success) {
    return fail(c, 400, "invalid_param", "Body job_get (channel-inbound@1.3) không hợp lệ", parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  }
  const body = parsed.data;
  const keyId = c.get("tenant").keyId;
  if (body.tenant.key_id !== keyId) return fail(c, 403, "tenant_mismatch", "key_id của body khác khoá đang gọi", "Site chỉ được đọc lịch của chính key mình.");
  for (const p of [body.channel.platform, body.contact.platform]) if (!isDeclared(p)) return bizcityNotDeclared(c);
  if (body.channel.platform !== SCHEDULER_PLATFORM || body.contact.platform !== SCHEDULER_PLATFORM || body.contact.channel_ref !== body.channel.channel_ref) {
    return fail(c, 400, "invalid_param", "job_get chỉ đi trên kênh nội bộ scheduler", 'channel.platform = contact.platform = "scheduler", cùng channel_ref (client_instance_id của site).');
  }
  const clientInstance = (c.req.header("x-bizcity-client-instance") ?? "").trim();
  if (clientInstance && clientInstance !== body.channel.channel_ref) {
    return fail(c, 403, "client_instance_mismatch", "channel_ref khác site của khoá đang gọi", "job_get chỉ được mang client_instance_id của chính site gửi.");
  }
  const job = await bizcityGetJobBySiteEvent(keyId, body.job.site_event_id);
  logWp(c, "channel.inbound.job_get", { site_event_id: body.job.site_event_id, found: !!job });
  if (!job) return c.json({ ok: true, kind: "job_get", found: false }, 200);
  return c.json(
    {
      ok: true,
      kind: "job_get",
      found: true,
      job: {
        job_id: job.id,
        enabled: job.enabled,
        schedule: scheduleLabel(job),
        next_run_at: job.nextRunAt ?? "",
        last_run_at: job.lastRunAt ?? "",
        last_status: job.lastStatus ?? "",
        run_count: job.runCount,
        rev: job.siteRev ?? 0,
        ...(job.workflowId ? { workflow_id: job.workflowId } : {}),
        ...(job.publishScenario ? { publish_scenario: job.publishScenario } : {}),
      },
    },
    200,
  );
}

/** [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — the ack of a `job_due` (fixture cid/channel-inbound.job-due.json `expect`) */
export type JobDueAck = { ok: true; kind: "job_due"; status: "accepted" | "duplicate"; delivered: boolean; skip_reason?: string };

/**
 * [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — `kind: job_due`: same fences as job_result (shape 400 → tenant 403 → declared 403 → `scheduler` + contact = channel
 * 400 → x-bizcity-client-instance 403), idempotent by `idem` (else `run:<run_id>`) under key `jd:` - a replay answers the stored ack
 * with `status: duplicate` and never runs a second turn. The turn + delivery live in scheduler/job-due-turn.ts.
 */
async function bizcityReceiveJobDue(c: Context<WpEnv>, raw: unknown, runJobDue: typeof bizcityRunJobDue, deps: ChannelInboundDeps) {
  const parsed = channelJobDueInboundSchema.safeParse(raw);
  if (!parsed.success) {
    return fail(c, 400, "invalid_param", "Body job_due (channel-inbound@1.1) không hợp lệ", parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  }
  const body = parsed.data;
  const keyId = c.get("tenant").keyId;
  if (body.tenant.key_id !== keyId) return fail(c, 403, "tenant_mismatch", "key_id của body khác khoá đang gọi", "Site chỉ được gửi việc của chính key mình.");
  for (const p of [body.channel.platform, body.contact.platform]) if (!isDeclared(p)) return bizcityNotDeclared(c);
  if (body.channel.platform !== SCHEDULER_PLATFORM || body.contact.platform !== SCHEDULER_PLATFORM) {
    return fail(c, 400, "invalid_param", "job_due chỉ đi trên kênh nội bộ scheduler", 'channel.platform và contact.platform phải là "scheduler" (việc của Lịch site).');
  }
  if (body.contact.channel_ref !== body.channel.channel_ref) {
    return fail(c, 400, "invalid_param", "contact và channel không cùng một kênh", "contact.channel_ref phải bằng channel.channel_ref (client_instance_id của site).");
  }
  const clientInstance = (c.req.header("x-bizcity-client-instance") ?? "").trim();
  if (clientInstance && clientInstance !== body.channel.channel_ref) {
    return fail(c, 403, "client_instance_mismatch", "channel_ref khác site của khoá đang gọi", "job_due chỉ được mang client_instance_id của chính site gửi (Hub gắn x-bizcity-client-instance).");
  }

  const home = await ensureWebHomeAccount(keyId);
  const idem = bizcityChannelJobIdemOf(body);
  const hash = createHash("sha256").update(JSON.stringify({ kind: body.kind, contact: body.contact, channel: body.channel, job: body.job })).digest("hex");
  const claim = await claimOutbound(keyId, home.id, `jd:${idem}`, hash);
  const trace = { run_id: body.job.run_id, event_id: body.job.event_id, event_type: body.job.event_type };
  if (claim.status === "replayed") {
    logWp(c, "channel.inbound.job_due", { ...trace, status: "duplicate" });
    bizcityNoteClientSync(keyId, BIZCITY_CLIENT_WIDE, { kind: "job_due", ok: true, detail: { event_type: trace.event_type, status: "duplicate" } });
    return c.json({ ...(claim.response as JobDueAck), status: "duplicate" } satisfies JobDueAck, 200);
  }
  if (claim.status === "in_progress") return fail(c, 409, "in_progress", "Việc theo lịch này đang chạy", "Thử lại sau.");
  if (claim.status === "conflict") return fail(c, 409, "idempotency_conflict", "idem đã gửi với nội dung khác", "Một lần tới hạn chỉ có một thư (đổi idem nếu là lần chạy khác).");

  try {
    const r = await runJobDue(body, home, { ...(deps.resolveModel ? { resolveModel: deps.resolveModel } : {}), ...(deps.run ? { run: deps.run } : {}) });
    const ack: JobDueAck = { ok: true, kind: "job_due", status: "accepted", delivered: r.delivered, ...(r.delivered ? {} : { skip_reason: r.skip_reason ?? "not_ready" }) };
    await completeOutbound(claim.id, ack);
    logWp(c, "channel.inbound.job_due", { ...trace, status: "accepted", delivered: ack.delivered, ...(ack.skip_reason ? { skip: ack.skip_reason } : {}), ...(r.turn_ok === undefined ? {} : { turn_ok: r.turn_ok }) });
    bizcityNoteClientSync(keyId, BIZCITY_CLIENT_WIDE, { kind: "job_due", ok: r.turn_ok !== false, detail: { event_type: trace.event_type, status: "accepted", delivered: ack.delivered, ...(ack.skip_reason ? { skip: ack.skip_reason } : {}) } });
    return c.json(ack, 200);
  } catch (err) {
    await failOutbound(claim.id);
    if (err instanceof BizCityJobResultRefusal) {
      logWp(c, "channel.inbound.job_due", { ...trace, status: "refused", code: err.code });
      bizcityNoteClientSync(keyId, BIZCITY_CLIENT_WIDE, { kind: "job_due", ok: false, detail: { event_type: trace.event_type, status: "refused", code: err.code } });
      return fail(c, err.status, err.code, err.message, err.hint);
    }
    return fail(c, 502, "job_due_failed", "Cell chưa nhận được việc theo lịch", err instanceof Error ? err.message.slice(0, 200) : "lỗi không rõ");
  }
}
