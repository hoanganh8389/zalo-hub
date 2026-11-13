// @axis twin-agent-axis@1 surface twinchat
// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
import { randomUUID } from "node:crypto";
import { ThreadType } from "zca-js";
import { evaluate } from "../../brain-core/entitlement/store.js";
import { recordLlmUsage } from "../../brain-core/usage/record.js";
import { partialUsageOfSteps } from "../../brain-core/usage/read-usage.js"; // [2026-10-13 06:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B30 (G1)
import { identityOfTurn, setUsageIdentity, withUsageScope } from "../../brain-core/ledger/usage-identity.js"; // [2026-10-13 01:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B11
import type { TurnMeta } from "../../brain-core/trace/turn-meta.js";
import type { AccountConfig } from "../../config/account-store.js";
import { appendMessage } from "../../conversation/history-store.js";
import { getThreadSummary, getThreadType, markThreadTurn, recordThreadActivity } from "../../conversation/thread-store.js";
import { isWebHomeAccountId } from "../../conversation/web-home-store.js";
import { acquireTurnSlot, assertCircuitClosed } from "../../tenant/tenant-quota.js";
import { lamSachTheoCauHinh } from "../../zalo/prepare-outgoing-text.js";
import type { ParsedMessage } from "../../zalo/zalo-message-parser.js";
import { runAgentTurn, type AgentTurnParams } from "../agent-loop.js";
import type { StepTrace } from "../agent-step-trace.js";
import { zaloChannelPort } from "../channel-port.js";
import { contactOut, personIdOfRole } from "../contact-ref.js";
import { LoiCauHinhLlm } from "../llm-config-error.js";
import { emitTurnComplete, toolsOfTrace } from "../turn-complete.js";
import type { TurnAxis } from "../turn-axis.js";
import { createKeepalive, createWebTokenStream, runWebTurn, WEB_KEEPALIVE_MS, type WebFrame, type WebTurnDeps, type WebTurnEnvelope, type WebTurnOutcome } from "../web-turn.js";
import { makeCellChatApi } from "./cell-chat-api.js";
import { fileMarker, saveCellChatMedia } from "./cell-chat-media-store.js"; // [2026-10-13 01:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 v2 S105-M1
import { resolveMirror, type MirrorResolved } from "./cell-chat-role.js";
import { maybeSweepIdleSessions } from "./session-sweep.js"; // PHASE-0.106 S106-B3
import { toCellOutput, type CellOutput } from "./cell-output.js"; // [2026-10-13 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.106 S106-B4
import { CELL_CHAT_TOOLS_OFF } from "./tool-class.js";

/**
 * [2026-10-12 10:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B1…B7 (cell-chat@1) — the Cell Chat adapter of the ONE agent
 * (R-TAA-1): a turn typed in TwinChat runs as the owner's (or staff member's) Zalo 1-1 turn on a chosen number.
 *
 *   A1 intake   envelope `twin-agent-turn@1.5` with `mirror:"zalo_owner"`; the role comes from the bundle (cell-chat-role.ts), not the site
 *   A2 principal the number's owner UID (or a linked staff UID) as `senderId`, so ownerGate, memory and history are the Zalo ones
 *   A3 delivery  the SAME typed frames as a web turn + `media` (a fake zca handle turns attachments into frames, cell-chat-api.ts)
 *   A4 record    history rows (`origin:"cell_chat"`) on the shared thread + `twin-agent-turn-complete@1` with `via:"cell_chat"` + usage with
 *                the number's own purpose/quota (`bot_zalo`) and the label `surface:"cell_chat"` - one event stream with Zalo
 * and in between the SAME `runAgentTurn` with the Zalo persona (`surface:"zalo_personal"` ⇒ Zalo format, owner overlay, Zalo tools),
 * minus the tools that only make sense inside Zalo (`CELL_CHAT_TOOLS_OFF`).
 */

/** Cell Chat turns of one thread run one at a time (the Zalo batcher cannot be joined from here: a Zalo turn on the same thread may still overlap) */
const threadChains = new Map<string, Promise<unknown>>();
export async function withThreadLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = threadChains.get(key) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  threadChains.set(key, next);
  try {
    return await next;
  } finally {
    if (threadChains.get(key) === next) threadChains.delete(key);
  }
}

export type CellChatDeps = WebTurnDeps & {
  /** tests: wait for the summary step before the turn ends */
  awaitSummary?: boolean;
  /** tests: replace the mirror resolution */
  resolve?: typeof resolveMirror;
};

/** The axis of a mirrored turn: what `message-turn-processor.ts` builds for the owner's 1-1 turn, plus the Cell Chat marks (pure) */
export function mirrorAxisOf(env: WebTurnEnvelope, account: AccountConfig, r: Extract<MirrorResolved, { ok: true }>): TurnAxis {
  const tenantId = account.tenantId ?? 0;
  const role = r.role;
  const personId = personIdOfRole(account.ownerAgent, role.role, role.userHash);
  const isAgent = role.role === "owner" || role.role === "staff";
  return {
    surface: "zalo_personal",
    via: "cell_chat",
    toolsOff: CELL_CHAT_TOOLS_OFF,
    // [2026-10-13 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.106 S106-B6 — the quick-create button (soft hint; persona-prompt names it only when the turn has the tool)
    ...(env.mirror_opts?.prefer_tool ? { cellChat: { preferTool: env.mirror_opts.prefer_tool, ...(env.mirror_opts.prefer_label ? { preferLabel: env.mirror_opts.prefer_label } : {}) } } : {}),
    role: role.role,
    modes: [...role.modes],
    blocks: [...role.blocks],
    userHash: role.userHash,
    ...(role.caps ? { caps: [...role.caps] } : {}),
    traceId: env.trace_id,
    tenantId,
    accountId: account.id,
    capture: { files: isAgent && role.capture.files, remember: isAgent && role.capture.remember },
    anchorMsgId: env.trace_id,
    packsRead: [],
    captured: 0,
    rememberCalls: 0,
    contact: contactOut(tenantId, "zalo", account.id, r.senderId, personId),
    ...(personId ? { personId } : {}),
  };
}

/** The envelope as the loop's input: a 1-1 message FROM the owner's Zalo UID on the owner's thread (pure) */
export function mirrorMessageOf(env: WebTurnEnvelope, account: AccountConfig, r: Extract<MirrorResolved, { ok: true }>): ParsedMessage {
  return {
    accountId: account.id,
    threadId: r.threadId,
    threadType: ThreadType.User,
    isGroup: false,
    senderId: r.senderId,
    senderName: r.role.role === "owner" ? "Chủ số" : "Nhân sự",
    text: env.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n").trim(),
    images: env.parts.flatMap((p) => (p.type === "image" ? [{ url: p.url }] : [])),
    msgId: env.trace_id,
    cliMsgId: "",
    isSelf: false,
    mentionsMe: false,
    rawData: {},
  };
}

/** What the shared thread keeps of a Cell Chat turn: the person's message, what the tools sent (as the bot's), the answer (pure shape) */
export function exchangeRows(msg: ParsedMessage, toolNotes: readonly string[], answer: string, files: readonly { mediaId: string; name: string; mime: string; bytes: number }[] = []): { role: "user" | "assistant"; content: string; senderId?: string; senderName?: string }[] {
  const rows: { role: "user" | "assistant"; content: string; senderId?: string; senderName?: string }[] = [];
  if (msg.text.trim()) rows.push({ role: "user", content: msg.text, senderId: msg.senderId, senderName: msg.senderName });
  // [2026-10-13 02:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B3: the thread's memory window (HISTORY_CONTEXT_LIMIT = 20) and its summary trigger
  // (SUMMARY_TRIGGER_MESSAGES = 30) count ROWS, not turns. What the tools sent (notes) and the file markers (cell-chat@1 §7: Cell Chat's history turns them back
  // into file cards) therefore share ONE row, so a turn costs 2 rows (3 with tool output), never 4-5 - a file turn must not push real conversation out of the window.
  const sent = [...toolNotes.filter((n) => n.trim()), ...files.map((f) => fileMarker(f))];
  if (sent.length) rows.push({ role: "assistant", content: sent.join("\n") });
  if (answer.trim()) rows.push({ role: "assistant", content: answer });
  return rows;
}

async function recordCellChatExchange(accountId: string, threadId: string, rows: ReturnType<typeof exchangeRows>): Promise<void> {
  try {
    for (const r of rows) await appendMessage(accountId, threadId, { ...r, origin: "cell_chat" });
  } catch {
    /* best effort: a storage failure must not turn a good answer into an error */
  }
}

/** Runs one Cell Chat turn end to end. Never throws: every failure becomes an `error` frame followed by `end`. */
export function runCellChatTurn(env: WebTurnEnvelope, account: AccountConfig, emit: (f: WebFrame) => void, deps: CellChatDeps = {}): Promise<WebTurnOutcome> {
  // [2026-10-13 01:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B11 — phạm vi usage của lượt Cell Chat (danh tính đặt khi đã có axis)
  return withUsageScope(() => runCellChatTurnScoped(env, account, emit, deps));
}

async function runCellChatTurnScoped(env: WebTurnEnvelope, account: AccountConfig, emit: (f: WebFrame) => void, deps: CellChatDeps): Promise<WebTurnOutcome> {
  const now = deps.now ?? Date.now;
  const t0 = now();
  // [2026-10-13 06:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B30 (G1) — bước đã tính tiền của lượt, kể cả khi lượt hỏng (nhánh lỗi ghi token/tiền đã đốt)
  const stepSink: NonNullable<AgentTurnParams["stepSink"]> = [];
  const tenantId = account.tenantId ?? 0;
  const webHome = isWebHomeAccountId(account.id);
  // a site with no Zalo number: Cell Chat runs as a plain web turn on its web home (no Zalo-only tools; the trace says so)
  if (webHome && !env.account_id) return runWebTurn(env, account, emit, deps);

  const emptyAxis = { surface: "zalo_personal", role: "customer", modes: [], blocks: ["base"], userHash: "", traceId: env.trace_id, tenantId, accountId: account.id, capture: { files: false, remember: false }, anchorMsgId: env.trace_id, packsRead: [], captured: 0, rememberCalls: 0 } as TurnAxis;
  const fail = (code: string, message: string, hint: string, retryable: boolean, axis: TurnAxis = emptyAxis): WebTurnOutcome => {
    emit({ type: "error", trace_id: env.trace_id, code, message, hint, help_code: `S105-CELLCHAT-${code.toUpperCase()}`, retryable });
    emit({ type: "end" });
    return { ok: false, answer: "", axis };
  };
  if (webHome) return fail("mirror_unsupported", "Số này là kênh web của site, chưa có số Zalo thật.", "Thêm số Zalo (bước ③) hoặc dùng Cell Chat không chọn số.", false);

  // [2026-10-13 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.106 S106-B2 — the TwinChat session picks the thread: main session ⇒ the main thread, any other ⇒ a thread of its own
  const sessionId = env.session.session_id;
  const resolved = (deps.resolve ?? resolveMirror)(account, env.principal.user_hash ?? "", sessionId);
  if (!resolved.ok) return fail(resolved.code, resolved.message, resolved.hint, false);

  return withThreadLock(`${account.id}:${resolved.threadId}`, async () => {
    const axis = mirrorAxisOf(env, account, resolved);
    // [2026-10-13 01:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B11 — gương lượt Zalo 1-1 của số: cùng platform / kênh, surface tách `cell_chat`
    setUsageIdentity(identityOfTurn({ platform: "zalo_personal", channelRef: `zp:${account.id}`, threadId: resolved.threadId, role: axis.role, userHash: axis.userHash, contactPlatformRef: axis.contact?.platform_ref, surface: "cell_chat" }));
    // a session thread of its own: the main conversation's summary rides as read-only background (≤ 600 chars), so a new session is clean but not amnesiac
    if (resolved.thread === "cellchat_session") {
      const base = (await getThreadSummary(account.id, resolved.mainThreadId).catch(() => ({ summary: "" }))).summary.trim();
      if (base) axis.cellChat = { ...(axis.cellChat ?? {}), baseSummary: base.length > 600 ? `${base.slice(0, 599)}…` : base };
    }
    const msg = mirrorMessageOf(env, account, resolved);
    const simulate = env.mirror_opts?.simulate_actions === true;
    const spans: Record<string, number> = { t_recv: 0 };
    const trace: StepTrace[] = [];
    const toolNotes: string[] = [];
    const meta = {} as TurnMeta;

    let release: (() => void) | undefined;
    try {
      release = await acquireTurnSlot(tenantId);
      assertCircuitClosed(tenantId);
      if (tenantId > 0) {
        const quyen = await evaluate(tenantId);
        if (!quyen.ok) return fail("entitlement_denied", "Gói dịch vụ hiện không cho phép trả lời.", String(quyen.reason), false, axis);
      }
    } catch (err) {
      release?.();
      return fail("busy", "Hệ thống đang bận, thử lại sau ít giây.", err instanceof Error ? err.message : String(err), true, axis);
    }

    const keepalive = createKeepalive(env.trace_id, (f) => emit(f), deps.keepaliveMs ?? WEB_KEEPALIVE_MS, now);
    const send = (f: WebFrame) => {
      keepalive.touch();
      emit(f);
    };
    const stream = createWebTokenStream(env.trace_id, (f) => {
      if (f.type === "final_token" && spans.t_first_token === undefined) spans.t_first_token = now() - t0;
      send(f);
    });
    let evSeq = 0;
    const twin = (event: string, data: Record<string, unknown>) =>
      send({
        type: "twin_event",
        trace_id: env.trace_id,
        seq: evSeq++,
        event,
        event_type: event,
        at_ms: now() - t0,
        data,
        event_uuid: randomUUID(),
        event_source: "cell",
        created_epoch_ms: Date.now(),
        payload: { stage: event, ...(typeof data.ms === "number" ? { duration_ms: data.ms } : {}), ...data },
      });
    let mediaSeq = 0;
    const madeFiles: { mediaId: string; name: string; mime: string; bytes: number }[] = [];
    const outputs: CellOutput[] = [];
    const api = makeCellChatApi({
      // [2026-10-13 01:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 v2 S105-M1: v2 - the file is kept 7 days on the cell and the browser gets a link (`media_id`), never the bytes
      media: async (m) => {
        if (m.too_large || !m.path) {
          send({ type: "media", trace_id: env.trace_id, seq: mediaSeq++, kind: m.kind, name: m.name, mime: m.mime, bytes: m.bytes, caption: m.caption, too_large: true });
          return;
        }
        const saved = await saveCellChatMedia({ tenantId, accountId: account.id, ownerHash: axis.userHash, name: m.name, mime: m.mime, sourcePath: m.path });
        madeFiles.push({ mediaId: saved.mediaId, name: m.name, mime: m.mime, bytes: saved.bytes });
        outputs.push(toCellOutput({ mediaId: saved.mediaId, name: m.name, mime: m.mime, bytes: saved.bytes, expiresAt: saved.expiresAt }, { traceId: env.trace_id, sessionId, via: "cell_chat" }));
        send({ type: "media", trace_id: env.trace_id, seq: mediaSeq++, kind: m.kind, name: m.name, mime: m.mime, bytes: saved.bytes, caption: m.caption, media_id: saved.mediaId, expires_at: new Date(saved.expiresAt).toISOString() });
      },
      notice: (text) => twin("tool_notice", { text }),
    });
    send({ type: "final_started", trace_id: env.trace_id, role: axis.role, blocks: axis.blocks });
    twin("turn_started", {
      surface: env.surface,
      role: axis.role,
      blocks: axis.blocks,
      modes: axis.modes,
      mirror: "zalo_owner",
      thread: resolved.thread,
      linked: resolved.linked,
      session_id: sessionId,
      ...(axis.cellChat?.preferTool ? { prefer_tool: axis.cellChat.preferTool } : {}),
      ...(axis.cellChat?.baseSummary ? { base_summary_chars: axis.cellChat.baseSummary.length } : {}),
      agent: account.agentId ?? "",
      capture: axis.capture,
      simulate,
      ...(axis.contact ? { contact: axis.contact } : {}),
    });
    try {
      const result = await (deps.run ?? runAgentTurn)({
        port: zaloChannelPort(api),
        account,
        meta,
        batch: [msg],
        trace,
        abortSignal: deps.abortSignal,
        ...(deps.resolveModel ? { resolveModel: deps.resolveModel } : {}),
        // the number's own purpose + quota (`bot_zalo`): no `purpose` ⇒ the loop's default for a Zalo turn
        ghiNhanDaGui: (note) => toolNotes.push(note),
        ...(simulate ? { simulateTools: { record: () => undefined } } : {}),
        streamReply: stream,
        onTwinEvent: (e) => twin(e.event, e.data),
        axis,
        stepSink,
      });
      stream.finish();
      keepalive.stop();
      // the same leak guard a Zalo reply goes through before it reaches the person
      const clean = lamSachTheoCauHinh(result.text);
      const answerText = clean.chan ? "Em chưa trả lời được câu này ạ." : clean.text;
      for (const t of toolsOfTrace(trace)) emit({ type: "tool_done", trace_id: env.trace_id, tool: t.tool, ok: t.ok });
      spans.t_done = now() - t0;
      const tokens = { prompt: result.usage.inputTokens, completion: result.usage.outputTokens };
      const model = result.usage.model ?? "";
      await recordLlmUsage({
        tenantId,
        accountId: account.id,
        turnId: `cc.${env.trace_id}`,
        purpose: meta.llm?.purpose ?? "bot_zalo",
        provider: meta.llm?.provider ?? "openrouter",
        model,
        usage: {
          cost_usd: result.usage.costUsd ?? null,
          prompt_tokens: result.usage.inputTokens,
          completion_tokens: result.usage.outputTokens,
          cached_tokens: result.usage.cachedTokens ?? 0,
          reasoning_tokens: result.usage.reasoningTokens ?? 0,
        },
        latencyMs: now() - t0,
        surface: "cell_chat",
      });
      await recordCellChatExchange(account.id, msg.threadId, exchangeRows(msg, toolNotes, answerText, madeFiles));
      // [2026-10-13 02:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B3 — the summary lives on the thread ROW (`setThreadSummary` is an UPDATE): a thread this number never
      // saw (unlinked staff `cellchat:…`, or an owner who never wrote on Zalo) has no row ⇒ the summary would be lost and re-computed (an LLM call) every turn.
      // Create the row only when it is missing - never touch the name/platform of a real Zalo thread.
      if ((await getThreadType(account.id, msg.threadId)) === undefined) {
        await recordThreadActivity({ accountId: account.id, threadId: msg.threadId, threadType: ThreadType.User, displayName: resolved.thread === "cellchat_session" ? "Cell Chat · phiên TwinChat" : "Cell Chat · TwinChat", lastSenderName: msg.senderName, platform: "wp", channelRef: account.id }).catch(() => undefined);
      }
      await markThreadTurn(account.id, msg.threadId, { status: "ok", role: axis.role });
      // [2026-10-13 02:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.106 S106-B3 — idle session threads (30 days) are dropped, at most once an hour, not awaited
      if (resolved.thread === "cellchat_session" && !deps.awaitSummary) maybeSweepIdleSessions();
      // like a Zalo thread: turns that fell out of the replay window are folded into a rolling summary - after the answer, never awaited, never able to break the turn
      const summarize = deps.summarize ?? (async (a: string, t: string) => (await import("../../conversation/thread-summarizer.js")).maybeSummarizeThread(a, t));
      const summaryDone = Promise.resolve().then(() => summarize(account.id, msg.threadId)).catch(() => undefined);
      if (deps.awaitSummary) await summaryDone; // tests only
      // A4 before the last frame: the record survives a disconnect right after
      await emitTurnComplete({ axis, answer: answerText, finishReason: "stop", model, tokens, trace, spans, wpUserId: env.principal.wp_user_id, via: "cell_chat", session: { sessionId, threadKind: resolved.thread, files: outputs } });
      emit({ type: "final_done", trace_id: env.trace_id, answer_md: answerText, finish_reason: "stop", tokens, model, packs_read: [...axis.packsRead], ...(axis.contact ? { contact_out: axis.contact } : {}), mirror: true, thread: resolved.thread, session_id: sessionId });
      emit({ type: "end" });
      return { ok: true, answer: answerText, axis };
    } catch (err) {
      if (deps.abortSignal?.aborted === true) {
        emit({ type: "end" });
        return { ok: false, answer: "", axis };
      }
      if (err instanceof LoiCauHinhLlm) return fail("llm_not_configured", "Chưa cấu hình mô hình trả lời cho số này.", (err as Error).message, false, axis);
      await recordLlmUsage({ tenantId, accountId: account.id, turnId: `cc.${env.trace_id}`, purpose: meta.llm?.purpose ?? "bot_zalo", provider: meta.llm?.provider ?? "openrouter", model: meta.llm?.model ?? "", usage: partialUsageOfSteps(stepSink), latencyMs: now() - t0, isError: true, errorCode: "turn_failed", surface: "cell_chat" });
      await markThreadTurn(account.id, msg.threadId, { status: "error", role: axis.role });
      return fail("turn_failed", "Chưa trả lời được lượt này.", err instanceof Error ? err.message : String(err), true, axis);
    } finally {
      keepalive.stop();
      release?.();
    }
  });
}
