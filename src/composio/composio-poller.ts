// @axis twin-agent-axis@1 surface channel
import { bizcityAcceptFbMessage, type FbRunnerDeps } from "../channel-hook/channel-care-runner.js";
import { bizcityGetConnection, MESSENGER } from "../channel-hook/channel-store.js";
import type { FbCustomerMessage } from "../channel-hook/fb-webhook-parse.js";
import { env } from "../config/env.js";
import { createLogger } from "../shared/logger.js";
import { bizcityPollComments, bizcityResetCommentState } from "./composio-comments.js"; // [2026-10-15 06:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B16
import { READ_OPS } from "./composio-catalog.js";
import { bizcityComposioExecute, composioEnabled, type ComposioResult } from "./composio-client.js";
import { bizcityMeterComposio } from "./composio-service.js";
import {
  bizcityCountPollsSince,
  bizcityGetComposioConnection,
  bizcityIsOurMessage,
  bizcityListPollablePages,
  bizcityRecordPoll,
  type ComposioPage,
} from "./composio-store.js";

const log = createLogger("composio-poller");

/**
 * PHASE-0.114 S114-B7 (plan B) — the INPUT half of the polled Messenger path. Composio's Facebook toolkit has no trigger, so for a page the
 * cell cannot receive by Meta webhook it asks Composio, on an adaptive beat, which conversations changed, reads the new customer messages and
 * hands each to the SAME `bizcityAcceptFbMessage` the webhook uses (claim idem → batcher → one turn with the page's Guru → reply leg).
 *
 * Fences, in order, for every page and every beat:
 *   - the page has a connection row with delivery `composio` (a page that is webhook-fed is never polled — two answerers would double-reply);
 *   - the Composio connection is ACTIVE and belongs to the page's tenant;
 *   - the tenant's daily poll budget (COMPOSIO_POLL_DAILY_MAX) is not spent — every poll is a billed Composio call, metered into the token ledger;
 *   - only messages NEWER than the cursor (set to NOW when the mode is switched on: history is never answered);
 *   - never the Page's own messages (echo), never a customer message a person already answered (a later Page message exists),
 *     and when a PERSON (not this cell) replied in the Page inbox in the last COMPOSIO_HUMAN_YIELD_MIN minutes the conversation is left alone.
 */
// [2026-10-15 07:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B7

export type PollDeps = {
  now?: () => number;
  runner?: FbRunnerDeps;
  accept?: typeof bizcityAcceptFbMessage;
  exec?: typeof bizcityComposioExecute;
};

type PageState = { nextAt: number; activeUntil: number; errStreak: number };
const state = new Map<string, PageState>();
const budget = new Map<number, { at: number; used: number }>();
/** [2026-10-15 06:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B16: when the comments of a page may be looked at again (they are spaced wider than the messages) */
const nextCommentAt = new Map<string, number>();

const SKEW_MS = 2000; // the cursor trails a little: a message that landed at the edge is read twice, and the idem claim drops the repeat
const MAX_CONVS = 5;
const MSGS_PER_CONV = 8;
const BUDGET_CACHE_MS = 60_000;

/** tests only */
export function bizcityResetPollerState(): void {
  state.clear();
  budget.clear();
  nextCommentAt.clear();
  bizcityResetCommentState();
}

/** Graph times look like `2026-10-15T09:00:00+0000`; V8 is picky about the offset without a colon */
export function bizcityParseGraphTime(v: unknown): number {
  if (typeof v !== "string") return 0;
  const t = Date.parse(v.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  return Number.isFinite(t) ? t : 0;
}

/** next delay of one page: fast right after customer activity, slow when quiet, exponential back-off on errors (cap 15 min) */
export function bizcityPollDelayMs(nowMs: number, st: Pick<PageState, "activeUntil" | "errStreak">): number {
  const base = (nowMs < st.activeUntil ? env.COMPOSIO_POLL_FAST_S : env.COMPOSIO_POLL_SLOW_S) * 1000;
  if (st.errStreak <= 0) return base;
  return Math.min(15 * 60_000, base * 2 ** Math.min(st.errStreak, 6));
}

function rowsOf(data: unknown): Record<string, unknown>[] {
  const d = data as Record<string, unknown> | unknown[] | null;
  const list = Array.isArray(d) ? d : d && Array.isArray((d as Record<string, unknown>).data) ? ((d as Record<string, unknown>).data as unknown[]) : [];
  return list.filter((x): x is Record<string, unknown> => !!x && typeof x === "object");
}

const idOf = (v: unknown): string => (v && typeof v === "object" ? String((v as Record<string, unknown>).id ?? "") : "");

/** minutes the cell stays out of a conversation after a person replied: the page's own setting, else COMPOSIO_HUMAN_YIELD_MIN (15) */
export function bizcityYieldMinutes(page: Pick<ComposioPage, "yieldMin">): number {
  return page.yieldMin > 0 ? page.yieldMin : env.COMPOSIO_HUMAN_YIELD_MIN;
}

export type PageOutcome = { note: string; accepted: number; calls: number };

async function overBudget(tenantId: number, nowMs: number): Promise<boolean> {
  const c = budget.get(tenantId);
  if (c && nowMs - c.at < BUDGET_CACHE_MS) return c.used >= env.COMPOSIO_POLL_DAILY_MAX;
  const startOfDay = new Date(nowMs);
  startOfDay.setUTCHours(0, 0, 0, 0);
  const used = await bizcityCountPollsSince(tenantId, startOfDay.toISOString());
  budget.set(tenantId, { at: nowMs, used });
  return used >= env.COMPOSIO_POLL_DAILY_MAX;
}

/** One look at ONE page. Never throws; the note says why it was quiet. */
export async function bizcityPollPage(page: ComposioPage, deps: PollDeps = {}): Promise<PageOutcome> {
  const nowMs = (deps.now ?? Date.now)();
  const exec = deps.exec ?? bizcityComposioExecute;
  const accept = deps.accept ?? bizcityAcceptFbMessage;
  const out: PageOutcome = { note: "ok", accepted: 0, calls: 0 };
  const quiet = async (note: string, cursor?: string): Promise<PageOutcome> => {
    out.note = note;
    await bizcityRecordPoll(page.tenantId, page.pageId, { note, ...(cursor !== undefined ? { cursor } : {}) });
    return out;
  };

  const conn = await bizcityGetConnection(MESSENGER, page.pageId);
  if (!conn || conn.tenantId !== page.tenantId) return quiet("no_connection");
  if (conn.delivery !== "composio") return quiet("webhook_active");
  if (!conn.enabled) return quiet("off");
  const ca = await bizcityGetComposioConnection(page.tenantId, page.connectedAccountId);
  if (!ca || ca.status !== "ACTIVE") return quiet("connection_inactive");
  if (await overBudget(page.tenantId, nowMs)) return quiet("daily_cap");
  if (page.pollCursor === "") return quiet("started", new Date(nowMs).toISOString()); // a page switched on before the cursor existed: start from NOW

  const cursorMs = bizcityParseGraphTime(page.pollCursor);
  const call = async (op: "facebook.conversations" | "facebook.messages", input: Record<string, unknown>): Promise<ComposioResult<unknown>> => {
    const def = READ_OPS[op];
    const t0 = Date.now();
    const r = await exec(page.tenantId, page.connectedAccountId, def.slug, def.args({ page_id: page.pageId, ...input }), def.timeoutMs);
    out.calls++;
    const b = budget.get(page.tenantId);
    if (b) b.used++;
    await bizcityMeterComposio(page.tenantId, null, "connected_apps_poll", op, r.ok, Date.now() - t0, r.ok ? "" : r.error.kind);
    return r;
  };

  const lst = await call("facebook.conversations", { limit: 10 });
  if (!lst.ok) return quiet(`error:${lst.error.kind}`);
  const convs = rowsOf(lst.data)
    .map((c) => ({ id: String(c.id ?? ""), updatedMs: bizcityParseGraphTime(c.updated_time) }))
    .filter((c) => /^t_[0-9A-Za-z_-]{3,60}$/.test(c.id) && c.updatedMs > 0);
  const fresh = convs.filter((c) => c.updatedMs > cursorMs - SKEW_MS).sort((a, b) => a.updatedMs - b.updatedMs);
  const newestMs = Math.max(cursorMs, ...fresh.map((c) => c.updatedMs));
  const yieldMs = bizcityYieldMinutes(page) * 60_000; // [2026-10-15 07:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B19: the page owner's window, else the cell default
  let human = 0;

  for (const conv of fresh.slice(0, MAX_CONVS)) {
    const msgs = await call("facebook.messages", { conversation_id: conv.id, limit: MSGS_PER_CONV });
    if (!msgs.ok) return quiet(`error:${msgs.error.kind}`); // the cursor does NOT move: the next beat reads this conversation again (idem drops what was taken)
    const items = rowsOf(msgs.data)
      .map((m) => ({ id: String(m.id ?? ""), fromId: idOf(m.from), at: bizcityParseGraphTime(m.created_time), text: typeof m.message === "string" ? m.message : "" }))
      .filter((m) => m.id !== "" && m.at > 0)
      .sort((a, b) => a.at - b.at);
    const pageMsgs = items.filter((m) => m.fromId === page.pageId);
    const lastPage = pageMsgs[pageMsgs.length - 1];
    if (lastPage && nowMs - lastPage.at < yieldMs && !(await bizcityIsOurMessage(page.tenantId, lastPage.id))) {
      human++; // a person is in this thread: leave it alone for COMPOSIO_HUMAN_YIELD_MIN minutes
      continue;
    }
    const lastPageAt = lastPage?.at ?? 0;
    for (const m of items) {
      if (m.fromId === "" || m.fromId === page.pageId) continue; // the Page's own message (echo)
      if (m.at <= cursorMs - SKEW_MS) continue; // before the cursor: already read
      if (m.at < lastPageAt) continue; // someone already answered after it
      if (m.text.trim() === "") continue; // v1 reads text only
      const fm: FbCustomerMessage = { pageId: page.pageId, psid: m.fromId, mid: m.id, at: m.at, text: m.text.slice(0, 4000), imageUrls: [] };
      const r = await accept(conn, fm, deps.runner);
      if (r === "accepted") out.accepted++;
    }
  }
  out.note = human > 0 && out.accepted === 0 ? "human_active" : fresh.length > MAX_CONVS ? "backlog" : "ok";
  // [2026-10-15 06:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B16: the comments of the page, on their own (slower) beat, through the same metered / budgeted call
  if (env.COMPOSIO_COMMENTS !== "off" && (nextCommentAt.get(page.pageId) ?? 0) <= nowMs) {
    nextCommentAt.set(page.pageId, nowMs + env.COMPOSIO_COMMENTS_EVERY_S * 1000);
    const callAny = async (op: string, slug: string, args: Record<string, unknown>, timeoutMs: number): Promise<ComposioResult<unknown>> => {
      const t0 = Date.now();
      const r = await exec(page.tenantId, page.connectedAccountId, slug, args, timeoutMs);
      out.calls++;
      const b = budget.get(page.tenantId);
      if (b) b.used++;
      await bizcityMeterComposio(page.tenantId, null, "connected_apps_poll", op, r.ok, Date.now() - t0, r.ok ? "" : r.error.kind);
      return r;
    };
    const co = await bizcityPollComments(page, conn, { now: deps.now, turn: deps.runner?.turn }, callAny);
    out.accepted += co.accepted;
    if (co.note.startsWith("comments_error") && out.note === "ok") out.note = co.note.slice(0, 60);
  }
  await bizcityRecordPoll(page.tenantId, page.pageId, { cursor: new Date(newestMs).toISOString(), note: out.note, sawCustomer: out.accepted > 0 });
  return out;
}

export type TickResult = { polled: number; accepted: number; calls: number };
let ticking = false;

/** One pass over every page that is due. Exported so a test (or an operator console) can drive it without the timer. */
export async function bizcityPollTick(deps: PollDeps = {}): Promise<TickResult> {
  const res: TickResult = { polled: 0, accepted: 0, calls: 0 };
  if (ticking || !composioEnabled() || env.COMPOSIO_POLL === "off") return res;
  ticking = true;
  try {
    const nowMs = (deps.now ?? Date.now)();
    const pages = await bizcityListPollablePages();
    const due = pages.filter((p) => (state.get(p.pageId)?.nextAt ?? 0) <= nowMs);
    for (let i = 0; i < due.length; i += 3) {
      await Promise.all(
        due.slice(i, i + 3).map(async (p) => {
          const st = state.get(p.pageId) ?? { nextAt: 0, activeUntil: 0, errStreak: 0 };
          try {
            const o = await bizcityPollPage(p, deps);
            res.polled++;
            res.accepted += o.accepted;
            res.calls += o.calls;
            st.errStreak = o.note.startsWith("error:") ? st.errStreak + 1 : 0;
            if (o.accepted > 0) st.activeUntil = nowMs + env.COMPOSIO_POLL_ACTIVE_S * 1000;
          } catch (err) {
            st.errStreak++;
            log.error({ err, pageId: p.pageId.slice(-4) }, "Poller: lỗi ngoài dự kiến");
          }
          st.nextAt = nowMs + bizcityPollDelayMs(nowMs, st);
          state.set(p.pageId, st);
        }),
      );
    }
    // a page that left the list (mode manual / removed) must not keep a stale timer
    const live = new Set(pages.map((p) => p.pageId));
    for (const k of state.keys()) if (!live.has(k)) state.delete(k);
  } finally {
    ticking = false;
  }
  return res;
}

let timer: ReturnType<typeof setInterval> | undefined;

export function startComposioPoller(deps: PollDeps = {}): void {
  if (timer || !composioEnabled() || env.COMPOSIO_POLL === "off") return;
  timer = setInterval(() => void bizcityPollTick(deps).catch((err) => log.error({ err }, "Poller: một nhịp hỏng")), 5000);
  timer.unref?.();
  log.info({ fastS: env.COMPOSIO_POLL_FAST_S, slowS: env.COMPOSIO_POLL_SLOW_S, dailyMax: env.COMPOSIO_POLL_DAILY_MAX }, "Composio poller chạy (chỉ hỏi page đã bật chế độ tự soạn / tự gửi)");
}

export function stopComposioPoller(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}
