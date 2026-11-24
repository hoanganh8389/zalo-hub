// @mcp bizcity-mcp-standard@1 cell-client
import { ThreadType } from "zca-js";
import { appendMessage } from "../../conversation/history-store.js";
import { brainLogger } from "../../brain-core/log.js";
import { notePendingLateWrites } from "../../brain-core/mcp/mcp-health.js";
import { callSiteTool, WRITE_TIMEOUT_MS, type SiteToolScope } from "../../brain-core/mcp/site-tools.js";
import type { HubMcpResult } from "../../brain-core/mcp/hub-mcp-client.js";
import { deliverProactively } from "../../scheduler/proactive-send-queue.js";
import { dinhDangNeuBat } from "../../zalo/prepare-outgoing-text.js";
import { sendScheduledReplyInParts } from "../../zalo/send-reply-in-parts.js";
import type { ChannelPort } from "../channel-port.js";
import type { TurnAxis } from "../turn-axis.js";
import { interpretMcpResult, lateWriteText, WRITE_IN_PROGRESS_CODE, type McpOutcome } from "./mcp-result.js";

const log = brainLogger("mcp-late-write");

/**
 * PHASE-0.88 D-MCP-2 second half (fixture `mcp/write.idempotency.json` `cell_rules`) - late delivery of a timed-out write.
 *
 * A write site tool that times out (8 s) on a Zalo owner/staff 1-1 turn is NOT re-asked by the model; instead the cell
 * re-sends the SAME `tools/call` (same arguments incl. confirm_token, same `_meta.idempotency_key` = same turn id + tool +
 * seq) at +20 s and +60 s. The site replays the stored envelope (or answers MCP_WRITE_IN_PROGRESS while the first run is
 * still going), so a retry can never write twice. The first settled answer (success or tool error) goes proactively to
 * the same 1-1 thread (`deliverProactively`, like BC-10 deep-analysis results); if the last retry still did not settle,
 * one "chưa xác nhận được … kiểm tra lại" message is sent instead.
 *
 * In-memory timers on purpose (owner rule: no new table): a restart within the ~60 s window loses the late message -
 * the result is still readable later because the site keeps the envelope 900 s (replay when the user asks again).
 * Bounded by MAX_PENDING_LATE_WRITES; cleared on shutdown (`stopLateWrites`). Web turns (TwinChat, /gpt/), group and
 * customer turns, scheduled turns: never scheduled (the model gets the plain "kiểm tra lại sau" failure text).
 * Never logs the principal, the arguments, a token or the site body.
 */

/** Offsets from the timeout (ms), fixture `cell_rules.retry_after_ms` */
export const LATE_WRITE_RETRY_MS = [20_000, 60_000] as const;
/** Cap of writes waiting for a late answer on this cell (excess ⇒ not scheduled, plain failure text) */
export const MAX_PENDING_LATE_WRITES = 50;

export type LateWriteJob = {
  scope: SiteToolScope;
  /** canonical MCP name (dotted) */
  name: string;
  title: string;
  args: Record<string, unknown>;
  /** seq of the first call - keeps the idempotency key identical */
  seq: number;
  /** the 1-1 thread = the owner/staff UID */
  accountId: string;
  threadId: string;
};

export type LateWriteDeps = {
  call?: (scope: SiteToolScope, name: string, args: Record<string, unknown>, o: { readOnly: boolean; seq: number; timeoutMs: number }) => Promise<HubMcpResult>;
  /** sends `text` to the 1-1 thread; true when delivered */
  deliver?: (accountId: string, threadId: string, text: string) => Promise<boolean>;
};

type Pending = { job: LateWriteJob; timer: ReturnType<typeof setTimeout> | null; startedAt: number; attempt: number; deps: LateWriteDeps; stopped: boolean };

const pending = new Map<string, Pending>();
/** Test seam: the tool path passes no deps; tests swap the Zalo delivery here (deliverProactively stays untouched) */
let deliverOverride: LateWriteDeps["deliver"] | null = null;
export function setLateWriteDeliverForTest(f: LateWriteDeps["deliver"] | null): void {
  deliverOverride = f;
}
const idKey = (j: LateWriteJob) => `${j.scope.keyId}|${j.accountId}|${j.scope.turnId}:${j.name}:${j.seq}`;

function sync(): void {
  notePendingLateWrites(pending.size);
}

export function pendingLateWrites(): number {
  return pending.size;
}

/** Default delivery: same path as BC-10 deep-analysis results (global proactive queue → thread chain → Zalo → history) */
async function deliverToThread(accountId: string, threadId: string, text: string): Promise<boolean> {
  // dynamic: the tool graph must not pull the Zalo session manager (listener, login) at import time
  const { getRunningAccountApi } = await import("../../zalo/account-manager.js");
  const api = getRunningAccountApi(accountId);
  if (!api) {
    log.warn({ accountId }, "Số không còn phiên Zalo - bỏ tin báo kết quả ghi trễ");
    return false;
  }
  const threadKey = `${accountId}:${threadId}`;
  const r = await deliverProactively(threadKey, async () => {
    const { text: chuGui, styles } = dinhDangNeuBat(text);
    const sent = await sendScheduledReplyInParts({ api, threadKey, threadId, threadType: ThreadType.User }, chuGui, styles);
    if (sent.deliveredText) await appendMessage(accountId, threadId, { role: "assistant", content: sent.deliveredText }).catch(() => {});
    return sent;
  });
  return Boolean(r.deliveredText);
}

/** Facts deciding whether a timed-out write gets a late answer (pure) */
export function lateWriteEligible(o: { port: ChannelPort | undefined; axis: TurnAxis | undefined; isGroup: boolean; isolated?: boolean; simulate?: unknown }): boolean {
  const a = o.axis;
  return (
    o.port?.surface === "zalo_personal" &&
    !!o.port.zalo &&
    !o.isGroup &&
    !o.isolated &&
    !o.simulate &&
    !!a &&
    (a.role === "owner" || a.role === "staff") &&
    a.surface === "zalo_personal"
  );
}

/** true ⇒ scheduled (tell the model "đang xử lý … sẽ báo lại"); false ⇒ cap reached / duplicate / shut down */
export function scheduleLateWrite(job: LateWriteJob, deps: LateWriteDeps = {}, now = Date.now()): boolean {
  if (stoppedAll) return false;
  const k = idKey(job);
  if (pending.has(k)) return false;
  if (pending.size >= MAX_PENDING_LATE_WRITES) {
    log.warn({ pending: pending.size }, "Hàng chờ kết quả ghi trễ đã đầy - không hẹn hỏi lại");
    return false;
  }
  const p: Pending = { job, timer: null, startedAt: now, attempt: 0, deps, stopped: false };
  pending.set(k, p);
  sync();
  arm(k, p, LATE_WRITE_RETRY_MS[0]);
  return true;
}

function arm(k: string, p: Pending, delay: number): void {
  p.timer = setTimeout(() => {
    p.timer = null;
    void attempt(k, p);
  }, Math.max(0, delay));
  p.timer.unref?.();
}

function settled(o: McpOutcome): boolean {
  if (o.kind === "fail") return false;
  if (o.kind === "tool_error" && o.code === WRITE_IN_PROGRESS_CODE) return false;
  return true;
}

async function attempt(k: string, p: Pending): Promise<void> {
  if (p.stopped) return;
  const { job } = p;
  const call = p.deps.call ?? ((s, n, a, o) => callSiteTool(s, n, a, o));
  let outcome: McpOutcome;
  try {
    outcome = interpretMcpResult(await call(job.scope, job.name, job.args, { readOnly: false, seq: job.seq, timeoutMs: WRITE_TIMEOUT_MS }));
  } catch (err) {
    outcome = { kind: "fail", reason: "network", code: err instanceof Error ? err.name : "error", timeout: false };
  }
  if (p.stopped) return;
  p.attempt++;
  const last = p.attempt >= LATE_WRITE_RETRY_MS.length;
  if (!settled(outcome) && !last) {
    // keep waiting: next retry at its offset from the timeout (never earlier than now)
    arm(k, p, p.startedAt + LATE_WRITE_RETRY_MS[p.attempt]! - Date.now());
    return;
  }
  pending.delete(k);
  sync();
  const text = lateWriteText(job.name, job.title, settled(outcome) ? outcome : null);
  try {
    const ok = await (p.deps.deliver ?? deliverOverride ?? deliverToThread)(job.accountId, job.threadId, text);
    log.info({ tool: job.name, attempt: p.attempt, settled: settled(outcome), delivered: ok }, "Đã báo kết quả ghi trễ");
  } catch (err) {
    log.warn({ tool: job.name, err: err instanceof Error ? err.name : "error" }, "Gửi tin báo kết quả ghi trễ lỗi");
  }
}

let stoppedAll = false;

/** Shutdown: clear every timer, drop pending items (no late message after the process stops) */
export function stopLateWrites(): void {
  stoppedAll = true;
  for (const p of pending.values()) {
    p.stopped = true;
    if (p.timer) clearTimeout(p.timer);
  }
  pending.clear();
  sync();
}

export function resetLateWritesForTest(): void {
  stopLateWrites();
  stoppedAll = false;
}
