// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-28 06:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B3/B4 — lịch của chiến dịch thông báo nhóm (doc 21 §2, doc 20 §3):
//   · nhận thư `job_upsert` kind broadcast (khoá theo (tenant, broadcast_ref), KHÔNG theo site_event_id) ⇒ N dòng `scheduled_jobs` có broadcast_ref
//   · tới giờ: kéo `broadcast.pack@rev` từ site (8 s), hỏng ⇒ ảnh chụp trong payload; rev lệch ⇒ dừng; trễ > 2 h ⇒ bỏ lần đó, báo chủ (Q146-1)
// Dòng lịch dùng thread giả `*broadcast` (không phải thread 1-1 của chủ): công cụ lịch trong chat của chủ không thấy / sửa nhầm dòng này.
import type { API } from "zca-js";
import type { ChannelJobUpsertInbound } from "../agent/channel-turn.js";
import { interpretMcpResult } from "../agent/tools/mcp-result.js";
import type { AccountConfig } from "../config/account-store.js";
import { botTimeZone, getTuning } from "../config/runtime-tuning-settings.js";
import { getDb, nowIso } from "../db/index.js";
import { callSiteTool } from "../brain-core/mcp/site-tools.js";
import { createLogger } from "../shared/logger.js";
import { todayKey, zonedWallClockToUtc } from "../shared/zone-time.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";
import { getRunningAccountApi } from "../zalo/account-manager.js";
import { bizcitySetJobBroadcastRef } from "../scheduler/job-publish-scenario.js";
import { computeNextRun } from "../scheduler/next-run.js";
import { ACCOUNT_NOT_RUNNING_REASON } from "../scheduler/proactive-send-guard.js";
import { parseSchedule, type ParsedSchedule } from "../scheduler/schedule-parser.js";
import { mapRow, type ScheduledJobRow } from "../scheduler/scheduled-job-record.js";
import { createJob, deleteJob, markJobBlocked, markRun, scheduleOf, setNextRun, type ScheduledJob } from "../scheduler/scheduled-job-store.js";
import {
  adHocRunRef,
  broadcastPackFromWire,
  broadcastPackSchema,
  broadcastScheduleSchema,
  scheduledRunRef,
  type BroadcastPack,
  type BroadcastSchedule,
} from "./broadcast-pack.js";
import { notifyBroadcastOwner } from "./broadcast-notify.js";
import { controlBroadcastRun, startBroadcastInBackground, type RunBroadcastOutcome } from "./broadcast-runner.js";
import { ensureRun, getRun, listOpenRunsOf } from "./broadcast-run-store.js";

const log = createLogger("broadcast");

/** thread giả của dòng lịch thông báo (như hàng bộ đếm `*broadcast`) - không trùng UID Zalo nào */
export const BROADCAST_JOB_THREAD = "*broadcast";
/** quá mốc này so với giờ hẹn ⇒ bỏ lần đó (Q146-1) */
export const BROADCAST_LATE_MS = 2 * 3600_000;
/** "từng ngày" tối đa (D146-09) */
export const BROADCAST_MAX_DATES = 31;

/** payload JSON của dòng lịch: gói đã duyệt (ảnh chụp lúc bật), lịch gốc, ai nhận tin báo */
export type BroadcastJobPayload = { v: 1; owner_hash: string; report_thread_id: string; title: string; schedule: BroadcastSchedule; pack: BroadcastPack };

export function parseBroadcastPayload(raw: string): BroadcastJobPayload | null {
  try {
    const o = JSON.parse(raw) as Partial<BroadcastJobPayload>;
    const pack = broadcastPackSchema.safeParse(o.pack);
    const sch = broadcastScheduleSchema.safeParse(o.schedule);
    if (o.v !== 1 || !pack.success || !sch.success || typeof o.owner_hash !== "string") return null;
    return { v: 1, owner_hash: o.owner_hash, report_thread_id: String(o.report_thread_id ?? ""), title: String(o.title ?? ""), schedule: sch.data, pack: pack.data };
  } catch {
    return null;
  }
}

export type BroadcastRowPlan = { schedule: ParsedSchedule; timezone: string; maxRuns: number | null; from: Date };

/** 0..7 (ISO 1=T2 … 7=CN, 0 cũng là CN) ⇒ trường thứ của cron; đủ 7 ngày / rỗng ⇒ "*" */
function cronDow(weekdays: readonly number[] | undefined): string {
  const set = [...new Set((weekdays ?? []).map((d) => (d === 7 ? 0 : d)))].sort((a, b) => a - b);
  return set.length === 0 || set.length === 7 ? "*" : set.join(",");
}

function hm(time: string): { h: number; m: number } {
  const [h, m] = time.split(":").map(Number);
  return { h: h!, m: m! };
}

/** Lịch site (5 chế độ) ⇒ các dòng cần tạo. THUẦN. `now` + `tz` tường minh (bài học lệch 7 giờ ở schedule-parser). */
export function bizcityBroadcastRowsOf(sch: BroadcastSchedule, opts: { now: Date; timeZone: string; minIntervalMinutes: number }): { ok: true; rows: BroadcastRowPlan[] } | { ok: false; error: string } {
  const tz = ("tz" in sch && sch.tz) || opts.timeZone;
  const { now } = opts;
  if (sch.mode === "now") return { ok: true, rows: [] };
  if (sch.mode === "once") {
    const at = sch.at ? (Number.isNaN(Date.parse(sch.at)) ? null : new Date(sch.at).toISOString()) : sch.date && sch.time ? zonedWallClockToUtc(sch.date, sch.time, tz) : null;
    if (!at) return { ok: false, error: "Lịch một lần cần `at` (ISO có múi giờ) hoặc `date` + `time`." };
    if (Date.parse(at) <= now.getTime()) return { ok: false, error: "Thời điểm gửi đã qua - chọn một mốc trong tương lai." };
    return { ok: true, rows: [{ schedule: { kind: "once", runAtUtc: at }, timezone: tz, maxRuns: 1, from: now }] };
  }
  if (sch.mode === "dates") {
    const uniq = [...new Set(sch.dates)].sort();
    if (uniq.length > BROADCAST_MAX_DATES) return { ok: false, error: `Tối đa ${BROADCAST_MAX_DATES} ngày cho một chiến dịch.` };
    const rows: BroadcastRowPlan[] = [];
    for (const d of uniq) {
      const at = zonedWallClockToUtc(d, sch.time, tz);
      if (!at) return { ok: false, error: `Ngày không hợp lệ: ${d}.` };
      if (Date.parse(at) > now.getTime()) rows.push({ schedule: { kind: "once", runAtUtc: at }, timezone: tz, maxRuns: 1, from: now });
    }
    if (rows.length === 0) return { ok: false, error: "Mọi ngày đã chọn đều đã qua." };
    return { ok: true, rows };
  }
  const { h, m } = hm(sch.time);
  const expr = sch.mode === "daily" ? `${m} ${h} * * ${cronDow(sch.weekdays)}` : `${m} ${h} ${sch.day === "last" ? "28-31" : sch.day} * *`;
  const parsed = parseSchedule({ kind: "cron", expr }, { timeZone: tz, minIntervalMinutes: opts.minIntervalMinutes, now });
  if (!parsed.ok) return parsed;
  // bắt đầu từ ngày `start` (00:00 giờ địa phương) nếu còn ở tương lai
  const startUtc = sch.start ? zonedWallClockToUtc(sch.start, "00:00", tz) : null;
  const from = startUtc && Date.parse(startUtc) > now.getTime() ? new Date(startUtc) : now;
  return { ok: true, rows: [{ schedule: parsed.schedule, timezone: tz, maxRuns: sch.max_runs ?? null, from }] };
}

/** ngày (địa phương) của mốc này có phải ngày cuối tháng không - cho `monthly day:"last"` (cron 28-31 + kiểm ở đây) */
export function bizcityIsLastDayOfMonth(iso: string, timeZone: string): boolean {
  const d = new Date(iso);
  return todayKey(timeZone, d).slice(0, 7) !== todayKey(timeZone, new Date(d.getTime() + 86_400_000)).slice(0, 7);
}

async function rowsOfRef(tenantId: number, ref: string): Promise<ScheduledJob[]> {
  return (await getDb().all<ScheduledJobRow>("SELECT * FROM scheduled_jobs WHERE tenant_id = ? AND broadcast_ref = ? ORDER BY created_at ASC", [tenantId, ref])).map(mapRow);
}

/** Lịch của một số (route `GET broadcast/schedules`): gộp theo broadcast_ref */
export async function listBroadcastSchedules(tenantId: number, accountId: string, ref: string): Promise<{ broadcast_ref: string; rev: number; enabled: boolean; paused: boolean; next_run_at: string | null; run_count: number; last_run_ref: string | null }[]> {
  const rows = (
    ref
      ? await getDb().all<ScheduledJobRow>("SELECT * FROM scheduled_jobs WHERE tenant_id = ? AND account_id = ? AND broadcast_ref = ?", [tenantId, accountId, ref])
      : await getDb().all<ScheduledJobRow>("SELECT * FROM scheduled_jobs WHERE tenant_id = ? AND account_id = ? AND broadcast_ref IS NOT NULL", [tenantId, accountId])
  ).map(mapRow);
  const by = new Map<string, ScheduledJob[]>();
  for (const r of rows) if (r.broadcastRef) by.set(r.broadcastRef, [...(by.get(r.broadcastRef) ?? []), r]);
  const out = [];
  for (const [bref, list] of by) {
    const enabled = list.some((r) => r.enabled);
    const nexts = list.filter((r) => r.enabled && r.nextRunAt).map((r) => r.nextRunAt!).sort();
    // "paused" = còn lần chạy chưa tới nhưng đã tắt (khác "ended" = hết lượt)
    const paused = !enabled && list.some((r) => r.scheduleKind !== "once" ? (r.maxRuns === null || r.runCount < r.maxRuns) : r.runCount === 0);
    const last = await getDb().get<{ run_ref: string }>("SELECT run_ref FROM broadcast_runs WHERE tenant_id = ? AND broadcast_ref = ? ORDER BY created_at DESC LIMIT 1", [tenantId, bref]);
    out.push({ broadcast_ref: bref, rev: Math.max(...list.map((r) => r.siteRev ?? 0)), enabled, paused, next_run_at: nexts[0] ?? null, run_count: list.reduce((s, r) => s + r.runCount, 0), last_run_ref: last?.run_ref ?? null });
  }
  return out;
}

// ─── nhận thư ───

export type BroadcastIntakeAck = { ok: true; kind: "job_upsert"; status: "accepted" | "duplicate"; job_id: string | null; next_run_at?: string | null; run_ref?: string };
export type BroadcastIntakeRefusal = { refused: true; status: 400 | 409; code: string; message: string; hint: string };

export type BroadcastIntakeDeps = {
  now: Date;
  accounts: readonly AccountConfig[];
  /** owner/staff mang hash trên số `numberRef` (cùng luật Lịch site) - truyền từ site-job-intake (tránh vòng import) */
  resolve: (userHash: string, accounts: readonly AccountConfig[], numberRef: string) => { account: AccountConfig; uid: string } | null;
  minIntervalMinutes?: number;
  start?: typeof startBroadcastInBackground;
};

const refuse = (status: 400 | 409, code: string, message: string, hint: string): BroadcastIntakeRefusal => ({ refused: true, status, code, message, hint });

/** Một thư `job_upsert` kind broadcast (doc 21 §2). Trả ack hoặc lời từ chối có mã (site-job-intake đổi thành BizCitySiteJobRefusal). */
export async function bizcityApplyBroadcastJob(letter: ChannelJobUpsertInbound, keyId: number, deps: BroadcastIntakeDeps): Promise<BroadcastIntakeAck | BroadcastIntakeRefusal> {
  const job = letter.job;
  const b = job.broadcast;
  if (!b) return refuse(400, "invalid_param", "Thư thông báo nhóm thiếu khối broadcast", "Gửi job.broadcast {broadcast_ref, schedule, pack}.");
  const ref = b.broadcast_ref;
  const rows = await rowsOfRef(keyId, ref);
  const curRev = rows.reduce((mx, r) => Math.max(mx, r.siteRev ?? 0), 0);
  if (curRev > job.rev) return refuse(409, "stale_rev", "Bản chiến dịch này cũ hơn bản cell đang giữ", `Cell đang giữ rev ${curRev}; bỏ thư rev ${job.rev}, không thử lại.`);
  const accepted = (jobId: string | null, extra: Partial<BroadcastIntakeAck> = {}): BroadcastIntakeAck => ({ ok: true, kind: "job_upsert", status: "accepted", job_id: jobId, ...extra });
  const t = nowIso();

  if (job.op === "cancel" || job.op === "pause") {
    await getDb().run(`UPDATE scheduled_jobs SET enabled = 0${job.op === "cancel" ? ", next_run_at = NULL" : ""}, site_rev = ?, updated_at = ? WHERE tenant_id = ? AND broadcast_ref = ?`, [Math.max(curRev, job.rev), t, keyId, ref]);
    for (const r of await listOpenRunsOf(keyId, ref)) await controlBroadcastRun(r.runRef, job.op);
    log.info({ event: job.op === "cancel" ? "stop" : "pause", keyId, broadcastRef: ref, rows: rows.length }, "Thông báo nhóm");
    return accepted(rows[0]?.id ?? null);
  }
  if (job.op === "resume") {
    for (const r of rows) {
      const left = r.scheduleKind === "once" ? r.runCount === 0 : r.maxRuns === null || r.runCount < r.maxRuns;
      if (!left) continue;
      const next = r.scheduleKind === "once" ? r.runAt : computeNextRun(scheduleOf(r, botTimeZone()), deps.now);
      await getDb().run("UPDATE scheduled_jobs SET enabled = 1, next_run_at = ?, updated_at = ? WHERE id = ?", [next, t, r.id]);
    }
    for (const r of await listOpenRunsOf(keyId, ref)) if (r.state === "paused") await controlBroadcastRun(r.runRef, "resume");
    log.info({ event: "resume", keyId, broadcastRef: ref, rows: rows.length }, "Thông báo nhóm");
    return accepted(rows[0]?.id ?? null);
  }

  // upsert | run_now: cần gói + người nhận tin báo
  const parsedPack = broadcastPackFromWire(b.pack);
  if (!parsedPack.ok) return refuse(400, "invalid_param", "Gói thông báo không hợp lệ", parsedPack.error);
  const pack = parsedPack.pack;
  if (pack.broadcastRef !== ref) return refuse(400, "invalid_param", "Gói thuộc chiến dịch khác", "pack.broadcast_ref phải trùng job.broadcast.broadcast_ref.");
  if (pack.rev !== job.rev) return refuse(400, "broadcast_rev_mismatch", "Gói không khớp rev của thư", `pack.rev ${pack.rev} ≠ job.rev ${job.rev}.`);
  if (!deps.accounts.some((a) => a.id === pack.accountId)) return refuse(409, "broadcast_account_not_found", "Số Zalo gửi không thuộc tenant này", "Chọn hội thoại của một số đang kết nối với website.");
  const who = deps.resolve(letter.contact.platform_uid, deps.accounts, pack.accountId);
  if (!who || who.account.id !== pack.accountId) {
    return refuse(409, "owner_agent_not_found", "Người bật lịch không phải chủ/nhân sự của số gửi", "Kết nối trợ lý (four-step) cho số này rồi bật lại; cell không gửi tin báo cho ai khác.");
  }
  const start = deps.start ?? startBroadcastInBackground;
  const runInput = { tenantId: keyId, ownerUserRef: letter.contact.platform_uid, pack, reportThreadId: who.uid };

  if (job.op === "run_now") {
    const runRef = adHocRunRef(ref, letter.idem);
    if (!(await getRun(runRef))) void start({ ...runInput, runRef, origin: "now" });
    return accepted(rows[0]?.id ?? null, { run_ref: runRef });
  }

  if (rows.length > 0 && curRev === job.rev) return { ok: true, kind: "job_upsert", status: "duplicate", job_id: rows[0]!.id };
  const sch = broadcastScheduleSchema.safeParse(b.schedule);
  if (!sch.success) return refuse(400, "invalid_param", "Lịch thông báo không hợp lệ", sch.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ").slice(0, 300));
  const plan = bizcityBroadcastRowsOf(sch.data, { now: deps.now, timeZone: botTimeZone(), minIntervalMinutes: deps.minIntervalMinutes ?? getTuning("SCHEDULER_MIN_INTERVAL_MINUTES") });
  if (!plan.ok) return refuse(400, "invalid_param", "Lịch thông báo không hợp lệ", plan.error);

  // bản mới thay HẲN bản cũ (rev mới): bỏ các dòng cũ của chiến dịch (lần chạy đang dở KHÔNG bị đụng - Q146-4 áp từ lần sau)
  for (const r of rows) await deleteJob(r.accountId, r.threadId, r.id, "user");

  if (sch.data.mode === "now") {
    const runRef = adHocRunRef(ref, letter.idem);
    void start({ ...runInput, runRef, origin: "now" });
    log.info({ event: "start", keyId, broadcastRef: ref, rev: job.rev, mode: "now", runRef }, "Thông báo nhóm");
    return accepted(null, { run_ref: runRef });
  }

  const payload: BroadcastJobPayload = { v: 1, owner_hash: letter.contact.platform_uid, report_thread_id: who.uid, title: pack.title, schedule: sch.data, pack };
  const ids: string[] = [];
  const nexts: string[] = [];
  for (const p of plan.rows) {
    const saved = await createJob({
      accountId: pack.accountId,
      threadId: BROADCAST_JOB_THREAD,
      threadType: 0,
      name: (job.name || pack.title || ref).slice(0, 180),
      kind: "agent",
      payload: JSON.stringify(payload),
      schedule: p.schedule,
      timezone: p.timezone,
      maxRuns: p.maxRuns,
      createdBy: `broadcast:${ref}`,
      now: p.from,
      origin: "site",
      siteRev: job.rev,
    });
    await bizcitySetJobBroadcastRef(saved.id, ref);
    ids.push(saved.id);
    if (saved.nextRunAt) nexts.push(saved.nextRunAt);
  }
  nexts.sort();
  log.info({ event: "start", keyId, broadcastRef: ref, rev: job.rev, mode: sch.data.mode, rows: ids.length }, "Thông báo nhóm");
  return accepted(ids[0] ?? null, { next_run_at: nexts[0] ?? null });
}

// ─── tới giờ ───

export type DueBroadcastDeps = {
  getApi: (accountId: string) => API | undefined;
  fetchPack: (job: ScheduledJob, payload: BroadcastJobPayload, runRef: string) => Promise<{ ok: true; pack: BroadcastPack } | { ok: false; code: string }>;
  start: typeof startBroadcastInBackground;
  notify: typeof notifyBroadcastOwner;
};

/** MCP site `broadcast.pack` (doc 21 §3), 8 s; mọi lỗi ⇒ {ok:false} để dùng ảnh chụp - trừ `broadcast_rev_mismatch` (dừng) */
async function fetchPackFromSite(job: ScheduledJob, payload: BroadcastJobPayload, runRef: string): Promise<{ ok: true; pack: BroadcastPack } | { ok: false; code: string }> {
  const r = await callSiteTool(
    { keyId: tenantIdOf(job.accountId), accountId: job.accountId, principalHash: payload.owner_hash, turnId: `bc-${runRef}` },
    "broadcast.pack",
    { broadcast_ref: job.broadcastRef, rev: job.siteRev ?? payload.pack.rev },
    { timeoutMs: 8_000, readOnly: true },
  );
  const o = interpretMcpResult(r);
  if (o.kind !== "ok") return { ok: false, code: o.code };
  const body = (o.data.pack && typeof o.data.pack === "object" ? o.data.pack : o.data) as unknown;
  const p = broadcastPackFromWire(body);
  return p.ok ? { ok: true, pack: p.pack } : { ok: false, code: "invalid_pack" };
}

function defaultDueDeps(): DueBroadcastDeps {
  return { getApi: getRunningAccountApi, fetchPack: fetchPackFromSite, start: startBroadcastInBackground, notify: notifyBroadcastOwner };
}

export type DueBroadcastResult = "started" | "skipped_late" | "not_last_day" | "ended" | "blocked" | "bad_payload" | "rev_mismatch";

/**
 * Một dòng lịch thông báo tới hạn (scheduler-loop gọi TRƯỚC preflight/trần của lời nhắc - đường này không đụng thread 1-1, không tính trần
 * tin chủ động). Ghi next_run trước khi chạy (clear-before-dispatch); lần chạy đi vào hàng của số, KHÔNG chờ (luật tick).
 */
export async function bizcityProcessDueBroadcastJob(job: ScheduledJob, now: Date, overrides: Partial<DueBroadcastDeps> = {}): Promise<DueBroadcastResult> {
  const deps = { ...defaultDueDeps(), ...overrides };
  const payload = parseBroadcastPayload(job.payload);
  if (!payload || !job.broadcastRef) {
    await getDb().run("UPDATE scheduled_jobs SET enabled = 0, next_run_at = NULL, last_status = 'error', last_error = ?, updated_at = ? WHERE id = ?", ["payload thông báo hỏng", nowIso(), job.id]);
    log.error({ event: "stop", why: "bad_payload", jobId: job.id }, "Thông báo nhóm");
    return "bad_payload";
  }
  const sch = payload.schedule;
  const tz = ("tz" in sch && sch.tz) || job.timezone || botTimeZone();
  const schedule = scheduleOf(job, botTimeZone());
  const scheduledFor = schedule.kind === "once" ? job.runAt! : job.nextRunAt!;
  if ("end" in sch && sch.end && todayKey(tz, new Date(scheduledFor)) > sch.end) {
    await getDb().run("UPDATE scheduled_jobs SET enabled = 0, next_run_at = NULL, updated_at = ? WHERE id = ?", [nowIso(), job.id]);
    return "ended";
  }
  const api = deps.getApi(job.accountId);
  const late = now.getTime() - Date.parse(scheduledFor) > BROADCAST_LATE_MS;
  if (!api && !late) {
    // số chưa chạy: GIỮ nguyên next_run, tick sau thử lại (tới khi quá 2 h thì bỏ lần đó)
    if (job.lastStatus !== "blocked") await markJobBlocked(job.id, ACCOUNT_NOT_RUNNING_REASON);
    return "blocked";
  }
  await setNextRun(job.id, schedule.kind === "once" ? null : computeNextRun(schedule, new Date(scheduledFor), now));
  if (sch.mode === "monthly" && sch.day === "last" && !bizcityIsLastDayOfMonth(scheduledFor, tz)) return "not_last_day";

  const runRef = scheduledRunRef(job.broadcastRef, scheduledFor);
  const base = { runRef, tenantId: tenantIdOf(job.accountId), ownerUserRef: payload.owner_hash, origin: "schedule" as const, scheduledFor, reportThreadId: payload.report_thread_id, title: job.name };
  if (late) {
    const { run, created } = await ensureRun({ ...base, pack: payload.pack, state: "skipped_late", stopCode: "" });
    if (created) await deps.notify(api, run, "skipped_late", run.counts);
    await markRun(job.id, "skipped", "lỡ giờ quá 2 giờ");
    log.warn({ event: "stop", why: "skipped_late", runRef, broadcastRef: job.broadcastRef }, "Thông báo nhóm");
    return "skipped_late";
  }

  const fetched = await deps.fetchPack(job, payload, runRef).catch(() => ({ ok: false as const, code: "fetch_failed" }));
  let pack = payload.pack;
  if (fetched.ok) pack = fetched.pack;
  const revWant = job.siteRev ?? payload.pack.rev;
  if ((!fetched.ok && fetched.code === "broadcast_rev_mismatch") || pack.rev !== revWant) {
    const { run, created } = await ensureRun({ ...base, pack: payload.pack, state: "failed", stopCode: "broadcast_rev_mismatch" });
    if (created) await deps.notify(api, run, "stopped", run.counts);
    await markRun(job.id, "error", "broadcast_rev_mismatch");
    return "rev_mismatch";
  }
  if (!fetched.ok) log.warn({ runRef, code: fetched.code }, "Không kéo được gói thông báo từ site - dùng ảnh chụp lúc bật lịch");
  void deps.start({ ...base, pack }).then((o: RunBroadcastOutcome | null) => markRun(job.id, o && o.counts.ok > 0 ? "ok" : "error", o && o.counts.ok > 0 ? null : (o?.stoppedEarly || "error")).catch(() => undefined));
  return "started";
}
