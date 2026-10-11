import { Hono, type Context } from "hono";
import { z } from "zod";
import { getRecentTurns, getRecentTurnsAllThreads, getTurnOwner, getTurnTrace } from "../../agent/agent-trace-store.js";
import { TOOL_DEFINITIONS } from "../../agent/tools/tool-catalog.js";
import { listAvailableTools } from "../../agent/tools/tool-registry.js";
import { MAX_NAME_CHARS, MAX_PAYLOAD_CHARS, scheduleInputSchema } from "../../agent/tools/schedule-task-tool-schema.js";
import { listAccountsOfTenant } from "../../config/account-store.js";
import { staffCounts } from "../../config/owner-agent-block.js";
import { getAgentForAccount } from "../../config/agent-store.js";
import { env } from "../../config/env.js";
import { botTimeZone, getTuning, getTuningForAccount } from "../../config/runtime-tuning-settings.js";
import { listAccountSettings } from "../../config/settings-cache.js";
import { TUNING_DEFS, TUNING_GROUPS, type TuningKey } from "../../config/tuning-definitions.js";
import { listContacts } from "../../conversation/contact-store.js";
import { listMessagesPaged } from "../../conversation/history-store.js";
import { deleteMemoryFact, listMemories } from "../../conversation/memory-store.js";
import {
  findThreadStatus,
  getThreadSummary,
  listThreads,
  setBotEnabled,
  setThreadPausedUntil,
  type ThreadRow,
} from "../../conversation/thread-store.js";
import { getDailyUsage, getThreadUsageTotals } from "../../conversation/usage-store.js";
import { xoaNguCanhThread } from "../../conversation/wipe-thread-context.js";
import { emitHubEvent } from "../../hub-sink/hub-sink.js";
import { huyBatchCuaThread } from "../../middleware/message-batcher.js";
import { hasRunningRun, listRuns } from "../../scheduler/job-run-log-store.js";
import { runScheduledJobTrial } from "../../scheduler/run-scheduled-job-trial.js";
import { parseSchedule, type ParsedSchedule } from "../../scheduler/schedule-parser.js";
import { listJobsForAccount } from "../../scheduler/scheduled-job-list-store.js";
import { createJob, deleteJob, getJob, setEnabled, updateJob } from "../../scheduler/scheduled-job-store.js";
import { checkThreadJobCap } from "../../scheduler/scheduled-job-thread-cap.js";
import { getAccountStats } from "../../server/overview-stats.js";
import { startOfDayUtc } from "../../shared/zone-time.js";
import { audit } from "../../tenant/audit-log.js";
import { toolDecisionForTenant } from "../../agent/tools/tenant-tool-policy.js";
import { fail } from "../errors.js";
import { accountOfTenant, notFoundAccount, type WpEnv } from "../middleware.js";
import { wpRuntime } from "../runtime.js";
import { getSnapshot } from "../../brain-core/entitlement/store.js";
import { platformConfigVersion } from "../../brain-core/platform/config-store.js";
import { axisOfMeta, getTurnMeta } from "../../brain-core/trace/turn-meta.js";
import { listPacks } from "../../brain-core/packs/store.js";
import { getTenant } from "../../tenant/tenant-store.js";

/**
 * `/wp/brain/*` (1c-6, 01 §3.4): Bot Studio đọc/ghi "não" của cell qua Hub.
 * Mọi route nhận `account_id` (query hoặc body) và kiểm `account ∈ tenant`;
 * route liệt kê không có `account_id` gộp mọi account của tenant.
 *
 * Trace ra ngoài KHÔNG có system prompt/persona (T-8, R-GURU-PRIVATE): store
 * vốn không lưu prompt; ở đây cắt thêm args/kết quả tool còn 500 ký tự.
 */

const TRACE_ARG_CHARS = 500;

function catChuoi(v: unknown, n = TRACE_ARG_CHARS): unknown {
  if (typeof v === "string") return v.length > n ? `${v.slice(0, n)}…(${v.length})` : v;
  if (Array.isArray(v)) return v.map((x) => catChuoi(x, n));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, catChuoi(x, n)]));
  return v;
}

function page(c: { req: { query: (k: string) => string | undefined } }): { page: number; pageSize: number } {
  const p = Math.max(0, Number(c.req.query("page") ?? 0) || 0);
  const ps = Math.min(100, Math.max(1, Number(c.req.query("pageSize") ?? 50) || 50));
  return { page: p, pageSize: ps };
}

async function accountsInScope(c: Parameters<typeof accountOfTenant>[0], accountId: string | undefined) {
  const t = c.get("tenant");
  if (accountId) {
    const a = await accountOfTenant(c, accountId);
    return a ? [a] : null;
  }
  return listAccountsOfTenant(t.keyId);
}

function xuatThread(t: ThreadRow) {
  return {
    account_id: t.accountId,
    conversation_id: t.threadId,
    thread_kind: t.threadType === 1 ? "group" : "user",
    display_name: t.displayName,
    bot_enabled: t.botEnabled,
    paused_until: t.pausedUntil && Date.parse(t.pausedUntil) > Date.now() ? t.pausedUntil : null,
    message_count: t.messageCount,
    last_message_at: t.lastMessageAt,
    last_sender_name: t.lastSenderName,
    agent_id: t.agentId,
  };
}

async function phatThreadState(accountId: string, threadId: string, reason: string): Promise<void> {
  const st = await findThreadStatus(accountId, threadId);
  await emitHubEvent(accountId, {
    event: "thread_state",
    account_id: accountId,
    bridge_instance_id: env.CELL_ID,
    conversation_id: threadId,
    bot_enabled: st?.botEnabled ?? true,
    paused_until: st?.pausedUntil && Date.parse(st.pausedUntil) > Date.now() ? st.pausedUntil : null,
    reason,
  });
}

const bodyAccount = z.object({ account_id: z.string().min(1) });

/**
 * [2026-09-27 Claude Opus 5.5] PHASE-0.80 doc 26 G-14 — relay `brain/*` của Hub gỡ `account_id` khỏi body và gắn
 * `?accountId=<bridge id>` lên URL (class-router-zalo-personal-bridge-rest.php handle_brain_relay), còn route ở đây
 * đọc `account_id`. Hai phía chỉ từng test riêng với mock ⇒ qua Hub thật GET bị hiểu là "mọi số của tenant",
 * POST bị 400. Nhận CẢ HAI tên (tên cũ trước) - không đổi hợp đồng của bên nào.
 */
function queryAccount(c: Context): string | undefined {
  return c.req.query("account_id") ?? c.req.query("accountId");
}

async function bodyWithAccount(c: Context): Promise<unknown> {
  const raw = await c.req.json().catch(() => null);
  const q = queryAccount(c);
  if (!q) return raw;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const o = raw as Record<string, unknown>;
    return o.account_id === undefined || o.account_id === null || o.account_id === "" ? { ...o, account_id: q } : o;
  }
  return raw === null ? { account_id: q } : raw;
}

export const brainRoutes = new Hono<WpEnv>()
  // ── đọc ──
  .get("/brain/threads", async (c) => {
    const accs = await accountsInScope(c, queryAccount(c));
    if (!accs) return notFoundAccount(c);
    const { page: p, pageSize } = page(c);
    const q = c.req.query("q") ?? "";
    const rows: ThreadRow[] = [];
    for (const a of accs) rows.push(...(await listThreads({ accountId: a.id, query: q, limit: (p + 1) * pageSize + 1, offset: 0 })));
    rows.sort((x, y) => (y.lastMessageAt ?? "").localeCompare(x.lastMessageAt ?? ""));
    const slice = rows.slice(p * pageSize, p * pageSize + pageSize + 1);
    const items = [];
    for (const t of slice.slice(0, pageSize)) {
      items.push({
        ...xuatThread(t),
        usage: await getThreadUsageTotals(t.accountId, t.threadId),
        summary: (await getThreadSummary(t.accountId, t.threadId)).summary,
      });
    }
    return c.json({ ok: true, items, has_more: slice.length > pageSize });
  })

  .get("/brain/threads/:t/messages", async (c) => {
    const acc = await accountOfTenant(c, queryAccount(c) ?? "");
    if (!acc) return notFoundAccount(c);
    const beforeRaw = c.req.query("before_id") ?? c.req.query("beforeId");
    const items = await listMessagesPaged(acc.id, c.req.param("t"), {
      limit: Math.min(200, Math.max(1, Number(c.req.query("limit") ?? 50) || 50)),
      beforeId: beforeRaw ? Number(beforeRaw) : undefined,
    });
    return c.json({ ok: true, items });
  })

  .get("/brain/threads/:t/traces", async (c) => {
    const acc = await accountOfTenant(c, queryAccount(c) ?? "");
    if (!acc) return notFoundAccount(c);
    const before = c.req.query("before") ? Number(c.req.query("before")) : undefined;
    const limit = Math.min(50, Number(c.req.query("limit")) || 50);
    const turns = await getRecentTurns(acc.id, c.req.param("t"), limit + 1, before);
    const has_more = turns.length > limit;
    return c.json({ ok: true, turns: turns.slice(0, limit), has_more, next_cursor: has_more ? (turns[limit - 1]?.id ?? null) : null });
  })

  .get("/brain/traces", async (c) => {
    const accs = await accountsInScope(c, queryAccount(c));
    if (!accs) return notFoundAccount(c);
    const before = c.req.query("before") ? Number(c.req.query("before")) : undefined;
    const limit = Math.min(50, Number(c.req.query("limit")) || 50);
    const turns = await getRecentTurnsAllThreads(limit + 1, before, accs.map((a) => a.id));
    const has_more = turns.length > limit;
    // PHASE-0.87 BC-12 (R-TAA-11): bằng chứng trục của từng lượt - role/modes/blocks/packs_read/captured, không có nội dung
    const items = [];
    for (const t of turns.slice(0, limit)) items.push({ ...t, ...axisOfMeta(await getTurnMeta(t.id)) });
    return c.json({ ok: true, turns: items, has_more, next_cursor: has_more ? (turns[limit - 1]?.id ?? null) : null });
  })

  .get("/brain/traces/:turn", async (c) => {
    const turnId = Number(c.req.param("turn"));
    if (!Number.isInteger(turnId) || turnId <= 0) return fail(c, 400, "invalid_param", "turn phải là số nguyên dương");
    const owner = await getTurnOwner(turnId);
    if (!owner) return fail(c, 404, "turn_not_found", "trace không tồn tại");
    const acc = await accountOfTenant(c, owner.accountId);
    if (!acc) return fail(c, 404, "turn_not_found", "trace không tồn tại");
    const steps = (await getTurnTrace(turnId)).map((s) => ({
      step_number: s.stepNumber,
      attempt: s.attempt,
      text: catChuoi(s.text, 2000),
      reasoning: catChuoi(s.reasoning, 1000),
      tool_calls: catChuoi(s.toolCalls),
      tool_results: catChuoi(s.toolResults),
      tool_errors: catChuoi(s.toolErrors),
      finish_reason: s.finishReason,
      warnings: s.warnings,
      input_tokens: s.inputTokens,
      output_tokens: s.outputTokens,
    }));
    // PHASE-0.81 A4.2 (C-7): nguồn Guru/context/knowledge/llm + mốc thời gian - không có văn bản prompt (R-BC-10)
    const meta = await getTurnMeta(turnId);
    return c.json({ ok: true, turn_id: turnId, account_id: owner.accountId, conversation_id: owner.threadId, ...(meta ?? {}), steps });
  })

  .get("/brain/memories", async (c) => {
    const accs = await accountsInScope(c, queryAccount(c));
    if (!accs) return notFoundAccount(c);
    const { page: p, pageSize } = page(c);
    const items = [];
    for (const a of accs) items.push(...(await listMemories({ accountId: a.id, query: c.req.query("q") ?? "", limit: pageSize + 1, offset: p * pageSize })));
    return c.json({ ok: true, items: items.slice(0, pageSize), has_more: items.length > pageSize });
  })

  .get("/brain/contacts", async (c) => {
    const accs = await accountsInScope(c, queryAccount(c));
    if (!accs) return notFoundAccount(c);
    const { page: p, pageSize } = page(c);
    const items = [];
    for (const a of accs) items.push(...(await listContacts({ accountId: a.id, query: c.req.query("q") ?? "", limit: pageSize + 1, offset: p * pageSize })));
    return c.json({ ok: true, items: items.slice(0, pageSize), has_more: items.length > pageSize });
  })

  .get("/brain/schedule", async (c) => {
    const accs = await accountsInScope(c, queryAccount(c));
    if (!accs) return notFoundAccount(c);
    const items = [];
    for (const a of accs) items.push(...(await listJobsForAccount(a.id)));
    return c.json({ ok: true, items, timezone: botTimeZone() });
  })

  .get("/brain/schedule/:id/runs", async (c) => {
    const acc = await accountOfTenant(c, queryAccount(c) ?? "");
    if (!acc) return notFoundAccount(c);
    const threadId = c.req.query("conversation_id") ?? "";
    if (!threadId || !(await getJob(acc.id, threadId, c.req.param("id")))) return fail(c, 404, "job_not_found", "Không tìm thấy lịch hẹn");
    return c.json({ ok: true, runs: await listRuns(c.req.param("id"), Math.min(200, Math.max(1, Number(c.req.query("limit")) || 50))) });
  })

  .get("/brain/overview", async (c) => {
    const accs = await accountsInScope(c, queryAccount(c));
    if (!accs) return notFoundAccount(c);
    const rt = wpRuntime();
    const tz = botTimeZone();
    const startOfToday = startOfDayUtc(tz);
    const since = startOfDayUtc(tz, new Date(Date.now() - 7 * 24 * 60 * 60 * 1000));
    // PHASE-0.81 A4.3 (C-7, S81-S8): trạng thái cấu hình mà cell đang giữ - Bot Studio T-5 coi config_version 0 là LỖI
    const keyId = c.get("tenant").keyId;
    const configVersion = (await getTenant(keyId))?.configVersion ?? 0;
    const snap = await getSnapshot(keyId);
    const accounts = [];
    for (const a of accs) {
      const ag = await getAgentForAccount(a.agentId);
      const personaChars = ag.persona.trim().length;
      accounts.push({
        agent_ref: ag.agentRef ?? "",
        agent_id: ag.id,
        persona_chars: personaChars,
        persona_source: configVersion > 0 && personaChars > 0 ? "bundle" : "cell_default",
        account_id: a.id,
        label: a.label,
        enabled: a.enabled,
        online: rt.isAccountRunning(a.id),
        status: a.status,
        ai_enabled: a.aiEnabled,
        mode: a.mode,
        // PHASE-0.87 BC-12 / SEAM-2: có khối Owner Agent + mode nào (không lộ UID/user_hash)
        owner_agent: {
          enabled: Boolean(a.ownerAgent?.enabled && a.ownerAgent.principal),
          modes: a.ownerAgent?.principal?.modes ?? [],
          uid_verified: Boolean(a.ownerAgent?.principal?.uidVerifiedAt),
          owner_uid_set: a.ownerUserId.trim() !== "",
          // W2-8: chỉ số đếm nhân sự (tổng / có ít nhất một mode) - không UID, không user_hash
          staff_total: staffCounts(a.ownerAgent).total,
          staff_with_modes: staffCounts(a.ownerAgent).withModes,
        },
        stats: await getAccountStats(a.id, startOfToday),
        usage_7d: await getDailyUsage(a.id, since, tz),
      });
    }
    const one = accounts.length === 1 ? accounts[0]! : null;
    return c.json({
      ok: true,
      accounts,
      timezone: tz,
      cell_id: env.CELL_ID,
      config_version: configVersion,
      ...(one ? { agent_ref: one.agent_ref, agent_id: one.agent_id, persona_chars: one.persona_chars, persona_source: one.persona_source } : {}),
      snapshot: snap ? { allowed: snap.allowed, updated_at: snap.updated_at, expires_at: snap.expires_at } : null,
      platform_config_version: platformConfigVersion(),
    });
  })

  // PHASE-0.87 BC-12: gói chiếu đang lưu tại cell theo số - chỉ metadata, không nội dung, không user_hash
  .get("/brain/packs", async (c) => {
    const accs = await accountsInScope(c, queryAccount(c));
    if (!accs) return notFoundAccount(c);
    const keyId = c.get("tenant").keyId;
    const items = [];
    for (const a of accs) {
      for (const p of await listPacks(keyId, a.id)) {
        // W2-9: whose copy (site / owner / staff) - the role, never the hash
        const principal = p.userHash === "" ? "site" : p.userHash === a.ownerAgent?.principal?.userHash ? "owner" : (a.ownerAgent?.staff ?? []).some((s) => s.userHash === p.userHash) ? "staff" : "unknown";
        items.push({ account_id: a.id, kind: p.kind, principal, version: p.version, as_of: p.asOf, bytes: p.bytes, items: p.itemCount, stale: p.stale, synced_at: p.syncedAt });
      }
    }
    return c.json({ ok: true, contract: "projection-pack@1.2.0", items });
  })

  .get("/brain/tools", async (c) => {
    const acc = await accountOfTenant(c, queryAccount(c) ?? "");
    if (!acc) return notFoundAccount(c);
    const agent = await getAgentForAccount(acc.agentId);
    const available = new Set(listAvailableTools({ agent, account: acc }).map((t) => t.key));
    const items = TOOL_DEFINITIONS.map((t) => {
      // PHASE-0.85 §Z2 (S85-A2): mã `unavailable_reason` giờ là `CapReason` của cổng capability
      // (snapshot_missing/snapshot_expired/plan_excludes_tool/provider_not_configured/budget_exhausted),
      // thay `hub_not_ready` cũ. Chủ cell (tenantId 0) luôn `ok` ở đây.
      const decision = toolDecisionForTenant(t.key, acc.tenantId, agent);
      return {
        key: t.key,
        label: t.label,
        description: t.description,
        group: t.group,
        enabled: available.has(t.key),
        disabled_by_agent: agent.disabledTools.includes(t.key),
        disabled_by_account: acc.disabledTools.includes(t.key),
        available: decision.ok && (t.available ? t.available({ agent, account: acc }) : true),
        unavailable_reason: decision.ok ? undefined : decision.reason,
      };
    });
    return c.json({ ok: true, items });
  })

  .get("/brain/tuning-registry", async (c) => {
    const acc = await accountOfTenant(c, queryAccount(c) ?? "");
    if (!acc) return notFoundAccount(c);
    const overrides = listAccountSettings(acc.id);
    return c.json({
      ok: true,
      groups: TUNING_GROUPS,
      defs: TUNING_DEFS,
      values: Object.keys(TUNING_DEFS).map((key) => ({
        key,
        value: getTuningForAccount(acc.id, key as TuningKey),
        cell_value: getTuning(key as TuningKey),
        overridden: `tuning_${key}` in overrides,
      })),
    });
  })

  // ── ghi ──
  .post("/brain/threads/:t/pause", async (c) => {
    const t = c.get("tenant");
    const body = bodyAccount.extend({ minutes: z.number().int().min(1).max(1440).optional() }).safeParse(await bodyWithAccount(c));
    if (!body.success) return fail(c, 400, "invalid_param", "cần account_id");
    const acc = await accountOfTenant(c, body.data.account_id);
    if (!acc) return notFoundAccount(c);
    const phut = body.data.minutes ?? getTuningForAccount(acc.id, "MANUAL_REPLY_PAUSE_MINUTES") ?? 30;
    const until = new Date(Date.now() + Math.max(1, phut) * 60_000).toISOString();
    const ok = await setThreadPausedUntil(acc.id, c.req.param("t"), until);
    if (!ok) return fail(c, 404, "thread_not_found", "Thread không tồn tại");
    await audit({ tenantId: t.keyId, accountId: acc.id, action: "thread.pause", detail: { thread: c.req.param("t"), until }, requestId: t.requestId });
    await phatThreadState(acc.id, c.req.param("t"), "hub_pause");
    return c.json({ ok: true, paused_until: until });
  })

  .post("/brain/threads/:t/resume", async (c) => {
    const t = c.get("tenant");
    const body = bodyAccount.safeParse(await bodyWithAccount(c));
    if (!body.success) return fail(c, 400, "invalid_param", "cần account_id");
    const acc = await accountOfTenant(c, body.data.account_id);
    if (!acc) return notFoundAccount(c);
    const ok = await setThreadPausedUntil(acc.id, c.req.param("t"), null);
    if (!ok) return fail(c, 404, "thread_not_found", "Thread không tồn tại");
    await audit({ tenantId: t.keyId, accountId: acc.id, action: "thread.resume", detail: { thread: c.req.param("t") }, requestId: t.requestId });
    await phatThreadState(acc.id, c.req.param("t"), "hub_resume");
    return c.json({ ok: true, paused_until: null });
  })

  .put("/brain/threads/:t/bot", async (c) => {
    const t = c.get("tenant");
    const body = bodyAccount.extend({ enabled: z.boolean() }).safeParse(await bodyWithAccount(c));
    if (!body.success) return fail(c, 400, "invalid_param", "cần account_id + enabled");
    const acc = await accountOfTenant(c, body.data.account_id);
    if (!acc) return notFoundAccount(c);
    const ok = await setBotEnabled(acc.id, c.req.param("t"), body.data.enabled);
    if (!ok) return fail(c, 404, "thread_not_found", "Thread không tồn tại");
    await audit({ tenantId: t.keyId, accountId: acc.id, action: "thread.bot", detail: { thread: c.req.param("t"), enabled: body.data.enabled }, requestId: t.requestId });
    await phatThreadState(acc.id, c.req.param("t"), body.data.enabled ? "hub_bot_on" : "hub_bot_off");
    return c.json({ ok: true, bot_enabled: body.data.enabled });
  })

  .post("/brain/threads/:t/wipe", async (c) => {
    const t = c.get("tenant");
    const body = bodyAccount.extend({ wipe_memory: z.boolean().optional() }).safeParse(await bodyWithAccount(c));
    if (!body.success) return fail(c, 400, "invalid_param", "cần account_id");
    const acc = await accountOfTenant(c, body.data.account_id);
    if (!acc) return notFoundAccount(c);
    const threadId = c.req.param("t");
    const tinDangCho = huyBatchCuaThread(`${acc.id}:${threadId}`);
    const ketQua = await xoaNguCanhThread(acc.id, threadId, { xoaTriNho: body.data.wipe_memory === true });
    await audit({ tenantId: t.keyId, accountId: acc.id, action: "thread.wipe", detail: { thread: threadId, ...ketQua }, requestId: t.requestId });
    return c.json({ ok: true, ...ketQua, pending_dropped: tinDangCho });
  })

  .delete("/brain/memories/:id", async (c) => {
    const t = c.get("tenant");
    const acc = await accountOfTenant(c, queryAccount(c) ?? "");
    if (!acc) return notFoundAccount(c);
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || id <= 0) return fail(c, 400, "invalid_param", "id không hợp lệ");
    const ok = await deleteMemoryFact(acc.id, id);
    if (!ok) return fail(c, 404, "memory_not_found", "Fact không tồn tại");
    await audit({ tenantId: t.keyId, accountId: acc.id, action: "memory.delete", detail: { id }, requestId: t.requestId });
    await emitHubEvent(acc.id, { event: "memory_upsert", account_id: acc.id, bridge_instance_id: env.CELL_ID, from_user_id: "", fact_id: id, text: "", op: "delete" });
    return c.json({ ok: true });
  })

  .post("/brain/schedule", async (c) => {
    const t = c.get("tenant");
    const schema = bodyAccount.extend({
      conversation_id: z.string().min(1),
      thread_kind: z.enum(["user", "group"]).default("user"),
      name: z.string().min(1).max(MAX_NAME_CHARS),
      kind: z.enum(["message", "agent"]),
      payload: z.string().min(1).max(MAX_PAYLOAD_CHARS),
      schedule: scheduleInputSchema,
    });
    const parsed = schema.safeParse(await bodyWithAccount(c));
    if (!parsed.success) return fail(c, 400, "invalid_param", "Dữ liệu không hợp lệ", parsed.error.issues.map((i) => i.path.join(".")).join(", "));
    const acc = await accountOfTenant(c, parsed.data.account_id);
    if (!acc) return notFoundAccount(c);
    if (!(await findThreadStatus(acc.id, parsed.data.conversation_id))) return fail(c, 400, "thread_not_found", "Cuộc trò chuyện chưa từng ghi nhận - không tạo lịch được.");
    const cap = await checkThreadJobCap(acc.id, parsed.data.conversation_id);
    if (!cap.ok) return fail(c, 400, "job_cap", cap.reason);
    const r = parseSchedule(parsed.data.schedule, { timeZone: botTimeZone(), minIntervalMinutes: getTuning("SCHEDULER_MIN_INTERVAL_MINUTES") });
    if (!r.ok) return fail(c, 400, "invalid_schedule", r.error);
    const job = await createJob({
      accountId: acc.id,
      threadId: parsed.data.conversation_id,
      threadType: parsed.data.thread_kind === "group" ? 1 : 0,
      name: parsed.data.name,
      kind: parsed.data.kind,
      payload: parsed.data.payload,
      schedule: r.schedule,
      createdBy: "hub",
    });
    await audit({ tenantId: t.keyId, accountId: acc.id, action: "schedule.create", detail: { job: job.id }, requestId: t.requestId });
    return c.json({ ok: true, job, timezone: botTimeZone() }, 201);
  })

  .patch("/brain/schedule/:id", async (c) => {
    const t = c.get("tenant");
    const schema = bodyAccount.extend({
      conversation_id: z.string().min(1),
      name: z.string().min(1).max(MAX_NAME_CHARS).optional(),
      payload: z.string().min(1).max(MAX_PAYLOAD_CHARS).optional(),
      schedule: scheduleInputSchema.optional(),
      enabled: z.boolean().optional(),
    });
    const parsed = schema.safeParse(await bodyWithAccount(c));
    if (!parsed.success) return fail(c, 400, "invalid_param", "Dữ liệu không hợp lệ");
    const acc = await accountOfTenant(c, parsed.data.account_id);
    if (!acc) return notFoundAccount(c);
    const id = c.req.param("id");
    const job = await getJob(acc.id, parsed.data.conversation_id, id);
    if (!job) return fail(c, 404, "job_not_found", "Không tìm thấy lịch hẹn");
    if (parsed.data.enabled === true && !job.enabled) {
      const cap = await checkThreadJobCap(acc.id, parsed.data.conversation_id);
      if (!cap.ok) return fail(c, 400, "job_cap", cap.reason);
    }
    let schedule: ParsedSchedule | undefined;
    if (parsed.data.schedule) {
      const r = parseSchedule(parsed.data.schedule, { timeZone: botTimeZone(), minIntervalMinutes: getTuning("SCHEDULER_MIN_INTERVAL_MINUTES") });
      if (!r.ok) return fail(c, 400, "invalid_schedule", r.error);
      schedule = r.schedule;
    }
    if (parsed.data.name !== undefined || parsed.data.payload !== undefined || schedule !== undefined) {
      await updateJob(acc.id, parsed.data.conversation_id, id, { name: parsed.data.name, payload: parsed.data.payload, schedule });
    }
    if (parsed.data.enabled !== undefined) await setEnabled(acc.id, parsed.data.conversation_id, id, parsed.data.enabled);
    await audit({ tenantId: t.keyId, accountId: acc.id, action: "schedule.update", detail: { job: id }, requestId: t.requestId });
    return c.json({ ok: true, job: await getJob(acc.id, parsed.data.conversation_id, id), timezone: botTimeZone() });
  })

  .delete("/brain/schedule/:id", async (c) => {
    const t = c.get("tenant");
    const acc = await accountOfTenant(c, queryAccount(c) ?? "");
    if (!acc) return notFoundAccount(c);
    const threadId = c.req.query("conversation_id") ?? "";
    if (!threadId) return fail(c, 400, "invalid_param", "cần conversation_id");
    if (!(await deleteJob(acc.id, threadId, c.req.param("id")))) return fail(c, 404, "job_not_found", "Không tìm thấy lịch hẹn");
    await audit({ tenantId: t.keyId, accountId: acc.id, action: "schedule.delete", detail: { job: c.req.param("id") }, requestId: t.requestId });
    return c.json({ ok: true });
  })

  .post("/brain/schedule/:id/run", async (c) => {
    const t = c.get("tenant");
    const parsed = bodyAccount.extend({ conversation_id: z.string().min(1) }).safeParse(await bodyWithAccount(c));
    if (!parsed.success) return fail(c, 400, "invalid_param", "cần account_id + conversation_id");
    const acc = await accountOfTenant(c, parsed.data.account_id);
    if (!acc) return notFoundAccount(c);
    const job = await getJob(acc.id, parsed.data.conversation_id, c.req.param("id"));
    if (!job) return fail(c, 404, "job_not_found", "Không tìm thấy lịch hẹn");
    if (await hasRunningRun(job.id)) return fail(c, 409, "job_running", "Lịch hẹn đang chạy, thử lại sau ít phút.");
    const run = await runScheduledJobTrial(job);
    await audit({ tenantId: t.keyId, accountId: acc.id, action: "schedule.run", detail: { job: job.id, status: run?.status }, requestId: t.requestId });
    return c.json({ ok: true, run: run ?? null });
  });
