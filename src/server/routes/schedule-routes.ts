import { Hono } from "hono";
import { z } from "zod";
import { MAX_NAME_CHARS, MAX_PAYLOAD_CHARS, scheduleInputSchema } from "../../agent/tools/schedule-task-tool-schema.js";
import { getAccount } from "../../config/account-store.js";
import { botTimeZone, getTuning } from "../../config/runtime-tuning-settings.js";
import { findThreadStatus } from "../../conversation/thread-store.js";
import { hasRunningRun, listRuns } from "../../scheduler/job-run-log-store.js";
import { runScheduledJobTrial } from "../../scheduler/run-scheduled-job-trial.js";
import { parseSchedule, type ParsedSchedule } from "../../scheduler/schedule-parser.js";
import { listJobsForAccount } from "../../scheduler/scheduled-job-list-store.js";
import { createJob, deleteJob, getJob, setEnabled, updateJob } from "../../scheduler/scheduled-job-store.js";
import { checkThreadJobCap } from "../../scheduler/scheduled-job-thread-cap.js";
import { createLogger } from "../../shared/logger.js";
import { redactJob } from "../tenant-redact.js";
import { getDb, nowIso } from "../../db/index.js";
import { clearTreeCache, treeCached } from "../tree-cache.js";
import { clientRefs, PLATFORM_GROUP_LABEL, type PlatformGroup } from "../client-ref.js";
import {
  scheduleChannels,
  scheduleJobsOfChannel,
  scheduleSummary,
  scheduleTenants,
  type JobFilter,
  type JobStatusFilter,
} from "../../scheduler/schedule-tree-store.js";
import { withSearch } from "../../conversation/session-list-store.js";

const log = createLogger("schedule-routes");

/**
 * /api/schedule - trang Lịch hẹn (dashboard): xem/tạo/sửa/xóa/chạy thử job
 * lịch hẹn mà không cần qua chat. Route ghi đi qua ĐÚNG store
 * `scheduled-job-store.ts` mà tool `schedule_task` dùng nên dính CÙNG ràng
 * buộc (trần job/thread, ngưỡng lịch dày) - không có luật riêng cho "job tạo
 * từ web".
 *
 * accountId/threadId của job ĐÃ TỒN TẠI luôn lấy từ CHÍNH request (query cho
 * đọc, body cho ghi) rồi đưa thẳng vào hàm CÓ PHẠM VI của store - KHÔNG BAO
 * GIỜ tra ngược từ id qua `getJobUnscoped` (đường nội bộ dành riêng cho vòng
 * tick). Dùng nó với id đến từ HTTP là mở lại đúng lỗ IDOR đã vá ở tầng store
 * (phase 02): mọi hàm get/update/delete/setEnabled ở đó đều bắt buộc khớp CẢ
 * (accountId, threadId) mới thấy job, sai một trong hai coi như không tồn tại
 * - đúng nếp `PATCH /api/threads/:threadId` đã làm (accountId trong body,
 * threadId trong URL). Vì patch/update không hề nhận field accountId/threadId
 * để GHI, job không thể bị đổi đích gửi qua route này dù client gửi gì.
 */

const createSchema = z.object({
  accountId: z.string().min(1),
  threadId: z.string().min(1),
  threadType: z.number().int(),
  name: z.string().min(1).max(MAX_NAME_CHARS),
  kind: z.enum(["message", "agent"]),
  payload: z.string().min(1).max(MAX_PAYLOAD_CHARS),
  schedule: scheduleInputSchema,
});

const patchSchema = z.object({
  accountId: z.string().min(1),
  threadId: z.string().min(1),
  name: z.string().min(1).max(MAX_NAME_CHARS).optional(),
  payload: z.string().min(1).max(MAX_PAYLOAD_CHARS).optional(),
  schedule: scheduleInputSchema.optional(),
  enabled: z.boolean().optional(),
});

/** Tham số parseSchedule dùng chung cho create/update - đúng cấu hình tool đang dùng */
function scheduleParseParams() {
  return { timeZone: botTimeZone(), minIntervalMinutes: getTuning("SCHEDULER_MIN_INTERVAL_MINUTES") };
}

// ── PHASE-0.91 doc 61 SP-B: cây client › nền tảng › kênh › lịch (R-CLIENT-TREE) ──

const STATUSES = ["attention", "soon", "active", "off", "done"] as const;

/** Bar `hour` (0-23, bot time zone) of the 24h chart ⇒ the next window of that hour within 24 hours */
export function hourWindow(hour: number, nowMs: number, timeZone: string): { from: string; to: string } | null {
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return null;
  const fmt = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hour12: false });
  const base = Math.floor(nowMs / 3600_000) * 3600_000;
  for (let k = 0; k <= 24; k++) {
    const start = base + k * 3600_000;
    if (Number(fmt.format(new Date(start))) % 24 === hour) {
      return { from: new Date(Math.max(start, nowMs)).toISOString(), to: new Date(start + 3600_000).toISOString() };
    }
  }
  return null;
}

function jobFilterOf(q: (k: string) => string | undefined, nowMs = Date.now()): JobFilter {
  const status = q("status") ?? "";
  const kind = q("kind") ?? "";
  const tenant = q("tenant");
  const hour = q("hour");
  return {
    now: new Date(nowMs).toISOString(),
    status: ((STATUSES as readonly string[]).includes(status) ? status : "") as JobStatusFilter,
    tenantId: tenant !== undefined && /^\d{1,18}$/.test(tenant) ? Number(tenant) : null,
    channelRef: q("channel") || undefined,
    group: q("group") || undefined,
    kind: kind === "message" || kind === "agent" ? kind : "",
    window: hour !== undefined && hour !== "" ? hourWindow(Number(hour), nowMs, botTimeZone()) : null,
    q: (q("q") ?? "").slice(0, 100),
  };
}

const pageOf = (v: string | undefined) => Math.max(0, Math.min(10_000, Number(v ?? 0) || 0));

/** Cross-client totals are cached 15 s (tree-cache.ts); any dashboard write below clears them */
const TREE_TTL_MS = 15_000;
const queryKey = (url: string) => url.split("?")[1] ?? "";

export const scheduleRoutes = new Hono()

  // the person who just toggled / ran / deleted / created a job sees it on the next load
  .use("*", async (c, next) => {
    await next();
    if (c.req.method !== "GET") clearTreeCache("schedule");
  })

  .get("/summary", async (c) =>
    c.json(await treeCached("schedule", "summary", TREE_TTL_MS, async () => ({ ...(await scheduleSummary(nowIso(), botTimeZone())), timezone: botTimeZone() }))),
  )

  .get("/tenants", async (c) =>
    c.json(
      await treeCached("schedule", `tenants?${queryKey(c.req.url)}`, TREE_TTL_MS, async () => {
        const f = await withSearch(jobFilterOf((k) => c.req.query(k)));
        const r = await scheduleTenants(f, pageOf(c.req.query("page")));
        const refs = await clientRefs(r.items.map((i) => i.tenantId));
        return { items: r.items.map((i) => ({ ...i, client: refs.get(i.tenantId) })), hasMore: r.hasMore, timezone: botTimeZone() };
      }),
    ),
  )

  .get("/channels", async (c) => {
    const f = await withSearch(jobFilterOf((k) => c.req.query(k)));
    if (f.tenantId === null || f.tenantId === undefined) return c.json({ error: "Thiếu tenant" }, 400);
    const rows = await scheduleChannels({ ...f, tenantId: f.tenantId });
    const ids = [...new Set(rows.flatMap((r) => r.accountIds))];
    const labels = new Map<string, string>();
    if (ids.length) {
      for (const a of await getDb().all<{ id: string; label: string }>(`SELECT id, label FROM accounts WHERE id IN (${ids.map(() => "?").join(",")})`, ids)) labels.set(a.id, a.label);
    }
    const client = (await clientRefs([f.tenantId])).get(f.tenantId);
    const groups = new Map<PlatformGroup, { group: PlatformGroup; label: string; channels: unknown[] }>();
    for (const r of rows) {
      const own = r.accountIds.length === 1 && r.channelRef === r.accountIds[0];
      const label = r.group === "zalo" && own ? labels.get(r.accountIds[0]!) || r.channelRef : r.group === "web" ? client?.domain || r.channelRef : r.channelRef;
      const g = groups.get(r.group) ?? { group: r.group, label: PLATFORM_GROUP_LABEL[r.group], channels: [] };
      g.channels.push({ ...r, label });
      groups.set(r.group, g);
    }
    return c.json({ client, groups: [...groups.values()], timezone: botTimeZone() });
  })

  // "Tắt lịch của kênh": từng job qua setEnabled (cùng đường route PATCH) để bản soi lịch site cập nhật (SW-0)
  .post("/channels/:accountId/disable", async (c) => {
    const accountId = c.req.param("accountId");
    if (!(await getAccount(accountId))) return c.json({ error: "Account không tồn tại" }, 404);
    const jobs = await getDb().all<{ id: string; thread_id: string }>("SELECT id, thread_id FROM scheduled_jobs WHERE account_id = ? AND enabled = 1", [accountId]);
    let n = 0;
    for (const j of jobs) if (await setEnabled(accountId, j.thread_id, j.id, false)) n++;
    log.info({ accountId, n }, "Tắt mọi lịch của kênh từ dashboard");
    return c.json({ ok: true, disabled: n });
  })

  .get("/", async (c) => {
    // SP-B3: lịch của MỘT kênh theo cây (tenant + channel), có phân trang
    if (c.req.query("channel")) {
      const f = await withSearch(jobFilterOf((k) => c.req.query(k)));
      if (f.tenantId === null || f.tenantId === undefined) return c.json({ error: "Thiếu tenant" }, 400);
      const r = await scheduleJobsOfChannel({ ...f, tenantId: f.tenantId, channelRef: f.channelRef! }, pageOf(c.req.query("page")));
      return c.json({ items: r.items.map(redactJob), hasMore: r.hasMore, timezone: botTimeZone() });
    }
    const accountId = c.req.query("accountId") ?? "";
    // PHASE-0.81 S81-X1a: tên/nội dung lịch hẹn của số tenant bị ẩn
    return c.json({ items: (await listJobsForAccount(accountId)).map(redactJob), timezone: botTimeZone() });
  })

  .post("/", async (c) => {
    const parsed = createSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Dữ liệu không hợp lệ", issues: parsed.error.issues }, 400);
    const input = parsed.data;

    if (!(await getAccount(input.accountId))) return c.json({ error: "Account không tồn tại" }, 400);
    if (!(await findThreadStatus(input.accountId, input.threadId))) {
      return c.json({ error: "Cuộc trò chuyện chưa từng ghi nhận trong hệ thống - không tạo lịch được." }, 400);
    }

    const cap = await checkThreadJobCap(input.accountId, input.threadId);
    if (!cap.ok) return c.json({ error: cap.reason }, 400);

    const result = parseSchedule(input.schedule, scheduleParseParams());
    if (!result.ok) return c.json({ error: result.error }, 400);

    const job = await createJob({
      accountId: input.accountId,
      threadId: input.threadId,
      threadType: input.threadType,
      name: input.name,
      kind: input.kind,
      payload: input.payload,
      schedule: result.schedule,
      createdBy: "dashboard",
    });
    log.info({ jobId: job.id, accountId: job.accountId }, "Tạo lịch hẹn từ dashboard");
    return c.json({ job, timezone: botTimeZone() }, 201);
  })

  .patch("/:id", async (c) => {
    const id = c.req.param("id");
    const parsed = patchSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Dữ liệu không hợp lệ", issues: parsed.error.issues }, 400);
    const { accountId, threadId, enabled, schedule: scheduleInput, name, payload } = parsed.data;

    const job = await getJob(accountId, threadId, id);
    if (!job) return c.json({ error: "Không tìm thấy lịch hẹn" }, 404);

    // Bật LẠI job đang tắt phải qua đúng trần như lúc tạo mới - thiếu bước này:
    // tạo đủ 20 job, tắt 10, tạo thêm 10, bật lại hết = 30 job đang bật, vượt
    // trần (route tạo job có kiểm, route bật/tắt trước đây thì không).
    if (enabled === true && !job.enabled) {
      const cap = await checkThreadJobCap(accountId, threadId);
      if (!cap.ok) return c.json({ error: cap.reason }, 400);
    }

    let schedule: ParsedSchedule | undefined;
    if (scheduleInput) {
      const result = parseSchedule(scheduleInput, scheduleParseParams());
      if (!result.ok) return c.json({ error: result.error }, 400);
      schedule = result.schedule;
    }

    if (name !== undefined || payload !== undefined || schedule !== undefined) {
      await updateJob(accountId, threadId, id, { name, payload, schedule });
    }
    if (enabled !== undefined) await setEnabled(accountId, threadId, id, enabled);

    return c.json({ job: (await getJob(accountId, threadId, id))!, timezone: botTimeZone() });
  })

  .delete("/:id", async (c) => {
    const id = c.req.param("id");
    const accountId = c.req.query("accountId") ?? "";
    const threadId = c.req.query("threadId") ?? "";
    if (!accountId || !threadId) return c.json({ error: "Thiếu accountId/threadId" }, 400);

    if (!(await deleteJob(accountId, threadId, id))) return c.json({ error: "Không tìm thấy lịch hẹn" }, 404);
    return c.json({ ok: true });
  })

  // "Chạy thử ngay" - gửi THẬT, qua ĐÚNG guard/trần ngày, nhưng không đổi
  // lịch thật (next_run_at, run_count, enabled...) - xem run-scheduled-job-trial.ts
  .post("/:id/run", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => null)) as { accountId?: string; threadId?: string } | null;
    const accountId = body?.accountId ?? "";
    const threadId = body?.threadId ?? "";
    if (!accountId || !threadId) return c.json({ error: "Thiếu accountId/threadId" }, 400);

    const job = await getJob(accountId, threadId, id);
    if (!job) return c.json({ error: "Không tìm thấy lịch hẹn" }, 404);

    // Chặn TỪ TRƯỚC khi trial kịp snapshot/giành job: nếu job này còn 1 lượt
    // 'running' (tick THẬT đang dispatch dở, hoặc 1 lần "Chạy thử" khác đang
    // chạy), claim của trial không đóng được cửa sổ với lượt ĐÃ bắt đầu trước
    // đó - xem doc đầu file run-scheduled-job-trial.ts.
    if (await hasRunningRun(id)) {
      return c.json({ error: "Lịch hẹn đang chạy, thử lại sau ít phút." }, 409);
    }

    const run = await runScheduledJobTrial(job);
    log.info({ jobId: id, status: run?.status }, "Chạy thử lịch hẹn từ dashboard");
    return c.json({ run: run ?? null });
  })

  .get("/:id/runs", async (c) => {
    const id = c.req.param("id");
    const accountId = c.req.query("accountId") ?? "";
    const threadId = c.req.query("threadId") ?? "";
    if (!accountId || !threadId) return c.json({ error: "Thiếu accountId/threadId" }, 400);
    if (!(await getJob(accountId, threadId, id))) return c.json({ error: "Không tìm thấy lịch hẹn" }, 404);

    // `Number("abc")` ra NaN, `Math.min/max` với NaN vẫn ra NaN rồi bind param
    // SQLite ném lỗi - dùng `|| MAC_DINH` (đúng pattern trace-routes.ts) để
    // giá trị hỏng/rỗng rơi thẳng về mặc định thay vì trôi xuống NaN.
    const limit = Math.min(200, Math.max(1, Number(c.req.query("limit")) || 50));
    return c.json({ runs: await listRuns(id, limit) });
  });
