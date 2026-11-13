// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-28 06:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B8 — site đọc / điều khiển lịch + lần chạy thông báo nhóm qua relay brain/* của Hub (doc 21 §5):
//   site `zalo-personal-bridge/brain/broadcast/<path>` ⇒ Hub (BRAIN_ROOTS + broadcast) ⇒ cell `/wp/brain/broadcast/<path>?accountId=<bridge id>`.
// Máy-với-máy, nhưng KHÔNG trả `thread_id` (uid thật) - site/UI dùng `conv_ref` (id hội thoại CRM) để mở hội thoại (R-CID-11).
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { AccountConfig } from "../../config/account-store.js";
import { listBroadcastSchedules } from "../../broadcast/broadcast-schedule.js";
import { broadcastEtaSeconds, controlBroadcastRun, stepIdOf } from "../../broadcast/broadcast-runner.js";
import { getRunScoped, listRuns, type BroadcastRun } from "../../broadcast/broadcast-run-store.js";
import { getDb } from "../../db/index.js";
import { getSteps } from "../../jobs/job-store.js";
import { audit } from "../../tenant/audit-log.js";
import { accountOfTenant, notFoundAccount, type WpEnv } from "../middleware.js";

type C = Context<WpEnv>;
type Handler = (c: C, acc: AccountConfig) => Promise<Response>;

const RUN_REF = /^BR-[0-9a-f]{6,16}$/;
const BC_REF = /^BC-[0-9a-f]{6,32}$/;
const PAGE = 100;

const controlSchema = z.object({ op: z.enum(["pause", "resume", "cancel", "retry_failed"]) });

/** Số theo `accountId` (Hub) hoặc `account_id` (gọi thẳng) trên query */
const byQuery = (h: Handler) => async (c: C) => {
  const acc = await accountOfTenant(c, (c.req.query("accountId") ?? c.req.query("account_id") ?? "").trim());
  return acc ? h(c, acc) : notFoundAccount(c);
};

const notFoundRun = (c: C) => c.json({ ok: false, success: false, code: "broadcast_run_not_found", error: "broadcast_run_not_found", message: "Không có lần chạy này trên số đã chọn.", hint: "Tải lại danh sách lần chạy.", help_code: "zalo_hub_broadcast_run_not_found" }, 404);

/** Một lần chạy ra ngoài: đếm + mốc, không nội dung, không uid */
function xuatRun(r: BroadcastRun) {
  return {
    run_ref: r.runRef,
    broadcast_ref: r.broadcastRef,
    rev: r.rev,
    origin: r.origin,
    state: r.state,
    stop_code: r.stopCode,
    counts: r.counts,
    scheduled_for: r.scheduledFor,
    started_at: r.startedAt,
    ended_at: r.endedAt,
    eta_s: broadcastEtaSeconds(r),
  };
}

const STEP_STATUS: Record<string, "ok" | "failed" | "skipped" | "pending" | "sending"> = {
  completed_verified: "ok",
  failed: "failed",
  skipped: "skipped",
  running: "sending",
  unknown: "sending",
};

const getSchedules: Handler = async (c, acc) => {
  const ref = (c.req.query("broadcast_ref") ?? "").trim();
  if (ref && !BC_REF.test(ref)) return c.json({ ok: true, items: [] });
  return c.json({ ok: true, items: await listBroadcastSchedules(c.get("tenant").keyId, acc.id, ref) });
};

const getRuns: Handler = async (c, acc) => {
  const ref = (c.req.query("broadcast_ref") ?? "").trim();
  if (ref && !BC_REF.test(ref)) return c.json({ ok: true, items: [] });
  const limit = Number(c.req.query("limit") ?? 10);
  const runs = await listRuns(c.get("tenant").keyId, acc.id, ref, Number.isFinite(limit) ? limit : 10);
  return c.json({ ok: true, items: runs.map(xuatRun) });
};

const getRunDetail: Handler = async (c, acc) => {
  const runRef = c.req.param("runRef") ?? "";
  const run = RUN_REF.test(runRef) ? await getRunScoped(c.get("tenant").keyId, acc.id, runRef) : null;
  if (!run) return notFoundRun(c);
  const cursor = Math.max(0, Number(c.req.query("cursor") ?? 0) || 0);
  const recipients = run.pack?.recipients ?? [];
  const steps = run.jobId ? new Map((await getSteps(run.jobId)).map((s) => [s.step_id, s] as const)) : new Map();
  const sentAt = new Map<string, string>();
  if (run.jobId) {
    for (const a of await getDb().all<{ step_id: string; finished_at: string | null }>("SELECT step_id, finished_at FROM assistant_job_attempts WHERE job_id = ? AND status = 'ok'", [run.jobId])) {
      if (a.finished_at) sentAt.set(a.step_id, a.finished_at);
    }
  }
  const items = recipients.slice(cursor, cursor + PAGE).map((r, k) => {
    const i = cursor + k;
    const s = steps.get(stepIdOf(i));
    return {
      index: i,
      display: r.display,
      kind: r.kind,
      conv_ref: r.convRef,
      status: s ? (STEP_STATUS[s.status] ?? "pending") : "pending",
      error_code: s?.error_code ?? "",
      sent_at: s?.status === "completed_verified" ? (sentAt.get(stepIdOf(i)) ?? null) : null,
    };
  });
  return c.json({ ok: true, run: xuatRun(run), items, next_cursor: cursor + PAGE < recipients.length ? cursor + PAGE : null });
};

const postControl: Handler = async (c, acc) => {
  const t = c.get("tenant");
  const runRef = c.req.param("runRef") ?? "";
  const run = RUN_REF.test(runRef) ? await getRunScoped(t.keyId, acc.id, runRef) : null;
  if (!run) return notFoundRun(c);
  const parsed = controlSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ ok: false, success: false, code: "invalid_param", error: "invalid_param", message: "op phải là pause | resume | cancel | retry_failed.", hint: "Gửi {op}.", help_code: "invalid_param_generic" }, 400);
  const r = await controlBroadcastRun(runRef, parsed.data.op);
  await audit({ tenantId: t.keyId, accountId: acc.id, action: "broadcast.control", detail: { run_ref: runRef, op: parsed.data.op, ok: r.ok }, requestId: t.requestId });
  if (!r.ok) {
    return c.json({ ok: false, success: false, code: `broadcast_${r.code}`, error: `broadcast_${r.code}`, message: r.message, hint: r.code === "invalid_state" ? "Tải lại tiến độ lần chạy rồi chọn thao tác hợp lệ." : "Tải lại danh sách lần chạy.", help_code: "zalo_hub_broadcast_control" }, r.code === "not_found" ? 404 : 409);
  }
  return c.json({ ok: true, run: xuatRun(r.run), ...(r.newRunRef ? { run_ref: r.newRunRef } : {}) });
};

export const broadcastRoutes = new Hono<WpEnv>()
  .get("/brain/broadcast/schedules", byQuery(getSchedules))
  .get("/brain/broadcast/runs", byQuery(getRuns))
  .get("/brain/broadcast/runs/:runRef", byQuery(getRunDetail))
  .post("/brain/broadcast/runs/:runRef/control", byQuery(postControl));
