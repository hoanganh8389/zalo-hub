// @axis twin-agent-axis@1 surface twinchat,gpt
import { ThreadType } from "zca-js";
import { z } from "zod";
import { evaluate } from "../brain-core/entitlement/store.js";
import { recordLlmUsage } from "../brain-core/usage/record.js";
import type { AccountConfig } from "../config/account-store.js";
import { KNOWN_AGENT_MODES, type AgentMode, type OwnerAgentBlock } from "../config/owner-agent-block.js";
import type { StoredMessage } from "../conversation/history-store.js";
import { acquireTurnSlot, assertCircuitClosed } from "../tenant/tenant-quota.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";
import { runAgentTurn, type AgentTurnParams } from "./agent-loop.js";
import type { StepTrace } from "./agent-step-trace.js";
import { webChannelPort } from "./channel-port.js";
import { LoiCauHinhLlm } from "./llm-config-error.js";
import type { ReasoningEffort } from "./reasoning-options.js";
import type { EffortDecision } from "./llm-provider.js";
import { emitTurnComplete, toolsOfTrace } from "./turn-complete.js";
import type { TurnAxis } from "./turn-axis.js";
import type { TurnBlock } from "./turn-role.js";

/**
 * PHASE-0.87 BC-8 / BC-9 (web) - the web adapter of the ONE agent (R-TAA-1, Surface Adapter Guide §3):
 *   A1 intake   `twin-agent-turn@1.2` envelope built by the site (`POST …/turn` → prepare); history comes from the site
 *   A2 principal role/modes projected by the site (site key authenticated upstream) - never from the browser or the model
 *   A3 delivery typed frames (`final_started`, `final_token`, `tool_done`, `final_done`, `error`, `end`)
 *   A4 record   `twin-agent-turn-complete@1` with surface twinchat|gpt + wp_user_id (outbox → Hub → site)
 * and in between the SAME `runAgentTurn` as Zalo, with a web `ChannelPort` (no Zalo platform ⇒ no Zalo tools).
 *
 * The cell keeps no web history (the site owns it) and no capture from the web (owner-capture@1 is 1-1 Zalo only).
 * Exposure to the browser (ticket + public stream host, PHASE-0.84 RT-N2…N4) waits for NV-3/NV-4; today the only entry
 * is the Hub-only route `POST /wp/twin-agent/turn`.
 */

export const WEB_TURN_CONTRACT_RE = /^twin-agent-turn@1\.\d+\.\d+$/;
const HEX_HASH = /^[a-f0-9]{16,128}$/i;

const partSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string().max(8000) }),
  z.object({ type: z.literal("image"), url: z.string().url().max(2000) }),
]);

export const webTurnEnvelopeSchema = z.object({
  contract: z.string().regex(WEB_TURN_CONTRACT_RE),
  axis: z.literal("twin-agent-axis@1"),
  trace_id: z.string().min(8).max(80).regex(/^[A-Za-z0-9._:-]+$/),
  surface: z.enum(["twinchat", "gpt"]),
  tenant: z.object({ key_id: z.number().int().min(1), blog_id: z.number().int().optional() }),
  /** the number whose agent/Guru answers (site-chosen: the principal's bound number or the site's number) */
  account_id: z.string().min(1).max(64),
  principal: z.object({
    kind: z.literal("wp_user"),
    ref: z.string().max(64).default(""),
    wp_user_id: z.number().int().min(1),
    /** owner turns: sha256(blog|user|salt) - same value the Zalo bundle carries for that user */
    user_hash: z.string().max(128).optional(),
  }),
  // W2 staff on the web (twin-agent-turn@1.3): the site names the role, the cell checks it against the bundle
  role: z.enum(["owner", "staff", "customer"]),
  role_evidence: z.string().max(40).optional(),
  modes: z.array(z.string().max(40)).max(40).default([]),
  session: z.object({ session_id: z.string().min(1).max(100).regex(/^[A-Za-z0-9._:-]+$/), thread_key: z.string().max(200).optional() }),
  parts: z.array(partSchema).min(1).max(20),
  /** additive (1.x): recent turns of this session, oldest first - the site owns web history */
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(8000) })).max(40).default([]),
  focus: z.object({ notebook_id: z.number().int().optional() }).partial().optional(),
  /** additive (1.x): user-picked reasoning level (TwinChat / Twin GPT: Nhanh/Vừa/Cao/Sâu); absent ⇒ the agent's own level */
  effort: z.enum(["fast", "balanced", "high", "deep"]).optional(),
  guru_ref: z.string().max(80).optional(),
  sent_at: z.string().max(40).optional(),
});

export type WebTurnEnvelope = z.infer<typeof webTurnEnvelopeSchema>;

/** Envelope level → reasoning effort asked for this turn (only ever lowered further by the agent/plan ceiling and the model) */
export const WEB_EFFORT: Record<NonNullable<WebTurnEnvelope["effort"]>, ReasoningEffort> = { fast: "off", balanced: "low", high: "medium", deep: "high" };

type WebEffort = NonNullable<WebTurnEnvelope["effort"]>;
const EFFORT_LABEL: Record<WebEffort, string> = { fast: "Nhanh", balanced: "Vừa", high: "Cao", deep: "Sâu" };

/** Reasoning effort that ran → the UI scale (xhigh never comes from the web; shown as Sâu) */
export function webEffortOf(e: ReasoningEffort): WebEffort {
  return e === "off" ? "fast" : e === "low" ? "balanced" : e === "medium" ? "high" : "deep";
}

/**
 * The frame telling the user WHY the level they picked did not run (never a silent downgrade). Pure.
 *   effort_model_unsupported - the model has no reasoning ⇒ answered as Nhanh
 *   effort_capped            - above the level configured for this assistant ⇒ answered at that level
 */
export function effortLimitFrame(traceId: string, requested: WebEffort, d: EffortDecision): Extract<WebFrame, { type: "effort_limited" }> | null {
  if (!d.limit) return null;
  const effective = webEffortOf(d.effective);
  const want = EFFORT_LABEL[requested];
  const got = EFFORT_LABEL[effective];
  return d.limit === "effort_model_unsupported"
    ? {
        type: "effort_limited",
        trace_id: traceId,
        code: "effort_model_unsupported",
        requested,
        effective,
        message: `Model đang dùng không hỗ trợ suy nghĩ - lượt này trả lời ở mức ${got} thay vì ${want}.`,
        hint: "Chọn model có hỗ trợ suy nghĩ cho trợ lý (Bot Studio) nếu cần mức Cao/Sâu.",
      }
    : {
        type: "effort_limited",
        trace_id: traceId,
        code: "effort_capped",
        requested,
        effective,
        message: `Mức ${want} vượt mức tối đa đã cấu hình cho trợ lý - lượt này chạy ở mức ${got}.`,
        hint: "Quản trị viên có thể nâng mức suy nghĩ của trợ lý trong Bot Studio.",
      };
}

export type WebFrame =
  | { type: "final_started"; trace_id: string; role: string; blocks: TurnBlock[] }
  | { type: "final_token"; trace_id: string; seq: number; delta: string; len: number }
  | { type: "tool_done"; trace_id: string; tool: string; ok: boolean }
  | {
      type: "effort_limited";
      trace_id: string;
      code: "effort_model_unsupported" | "effort_capped";
      requested: "fast" | "balanced" | "high" | "deep";
      effective: "fast" | "balanced" | "high" | "deep";
      message: string;
      hint: string;
    }
  | {
      type: "final_done";
      trace_id: string;
      answer_md: string;
      finish_reason: "stop" | "error";
      tokens: { prompt: number; completion: number };
      model: string;
      /** reasoning level that really ran (after the agent ceiling and the model) */
      reasoning_effort?: ReasoningEffort;
      /** present only when the picked level was lowered: same code as the effort_limited frame */
      reasoning_limit?: { code: "effort_model_unsupported" | "effort_capped"; requested: string; effective: string };
      packs_read: TurnAxis["packsRead"];
    }
  | { type: "error"; trace_id: string; code: string; message: string; hint: string; help_code: string; retryable: boolean }
  | { type: "end" };

/**
 * A2 from server facts: owner only with a well-formed principal hash; unknown modes dropped; customer ⇒ no modes.
 * Staff (W2-8 rule, same as Zalo): `user_hash` must be one of THIS number's `owner_agent.staff[]` (never the owner's),
 * modes = what the site sent ∩ what the bundle grants that person; anything else (or no mode left) ⇒ customer.
 */
export function webAxisOf(env: WebTurnEnvelope, tenantId: number, block?: OwnerAgentBlock | null): TurnAxis {
  const hash = (env.principal.user_hash ?? "").toLowerCase();
  const known = env.modes.filter((m): m is AgentMode => (KNOWN_AGENT_MODES as readonly string[]).includes(m));
  const owner = env.role === "owner" && HEX_HASH.test(hash);
  const entry =
    env.role === "staff" && HEX_HASH.test(hash) && block?.enabled && block.principal?.userHash !== hash
      ? (block.staff ?? []).find((x) => x.userHash === hash) ?? null
      : null;
  const staffModes = entry ? known.filter((m) => entry.modes.includes(m)) : [];
  const role = owner ? "owner" : staffModes.length > 0 ? "staff" : "customer";
  const modes = role === "owner" ? known : role === "staff" ? staffModes : [];
  const agent = role !== "customer";
  return {
    surface: env.surface,
    role,
    modes: [...new Set(modes)],
    blocks: agent ? ["base", "owner_agent"] : ["base"],
    userHash: agent ? hash : "",
    traceId: env.trace_id,
    tenantId,
    accountId: env.account_id,
    // owner-capture@1 is the owner's 1-1 Zalo chat only: no file capture, no notebook_remember on the web
    capture: { files: false, remember: false },
    anchorMsgId: env.trace_id,
    packsRead: [],
    captured: 0,
    rememberCalls: 0,
  };
}

/** A1: the envelope as the loop's input (synthetic message on a per-session web thread) */
export function webMessageOf(env: WebTurnEnvelope): ParsedMessage {
  return {
    accountId: env.account_id,
    threadId: `web:${env.surface}:${env.session.session_id}`,
    threadType: ThreadType.User,
    isGroup: false,
    senderId: `wp:${env.principal.wp_user_id}`,
    senderName: "Bạn",
    text: env.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n").trim(),
    images: env.parts.flatMap((p) => (p.type === "image" ? [{ url: p.url }] : [])),
    msgId: env.trace_id,
    cliMsgId: "",
    isSelf: false,
    mentionsMe: false,
    rawData: {},
  };
}

export function webHistoryOf(env: WebTurnEnvelope): StoredMessage[] {
  return env.history.filter((h) => h.text.trim()).map((h) => ({ role: h.role, content: h.text }));
}

/**
 * Progressive tokens with the Zalo rule (stream-reply.ts): a paragraph is sent once it is complete; the unsent rest of a
 * step that ends in a tool call is dropped (the model's progress narration never reaches the user). `final_done.answer_md`
 * is the authoritative answer - the client renders from it.
 */
export function createWebTokenStream(traceId: string, emit: (f: WebFrame) => void) {
  let buf = "";
  let seq = 0;
  let len = 0;
  const flush = (text: string) => {
    if (!text) return;
    len += text.length;
    emit({ type: "final_token", trace_id: traceId, seq: seq++, delta: text, len });
  };
  return {
    onDelta(text: string) {
      buf += text;
      const cut = buf.lastIndexOf("\n\n");
      if (cut >= 0) {
        flush(buf.slice(0, cut + 2));
        buf = buf.slice(cut + 2);
      }
    },
    onStepEnd(coGoiTool: boolean) {
      if (coGoiTool) buf = "";
    },
    daPhatRa: () => seq > 0,
    /** end of the turn: send what is left of the final step */
    finish() {
      flush(buf);
      buf = "";
    },
  };
}

export type WebTurnDeps = {
  run?: typeof runAgentTurn;
  resolveModel?: AgentTurnParams["resolveModel"];
  abortSignal?: AbortSignal;
  now?: () => number;
};

export type WebTurnOutcome = { ok: boolean; answer: string; axis: TurnAxis };

/** Runs one web turn end to end. Never throws: every failure becomes an `error` frame followed by `end`. */
export async function runWebTurn(env: WebTurnEnvelope, account: AccountConfig, emit: (f: WebFrame) => void, deps: WebTurnDeps = {}): Promise<WebTurnOutcome> {
  const now = deps.now ?? Date.now;
  const t0 = now();
  const tenantId = account.tenantId ?? 0;
  const axis = webAxisOf(env, tenantId, account.ownerAgent);
  const spans: Record<string, number> = { t_recv: 0 };
  const trace: StepTrace[] = [];
  const fail = (code: string, message: string, hint: string, retryable: boolean): WebTurnOutcome => {
    emit({ type: "error", trace_id: env.trace_id, code, message, hint, help_code: `S87-WEB-${code.toUpperCase()}`, retryable });
    emit({ type: "end" });
    return { ok: false, answer: "", axis };
  };

  let release: (() => void) | undefined;
  try {
    release = await acquireTurnSlot(tenantId);
    assertCircuitClosed(tenantId);
    if (tenantId > 0) {
      const quyen = await evaluate(tenantId);
      if (!quyen.ok) return fail("entitlement_denied", "Gói dịch vụ hiện không cho phép trả lời.", String(quyen.reason), false);
    }
  } catch (err) {
    release?.();
    return fail("busy", "Hệ thống đang bận, thử lại sau ít giây.", err instanceof Error ? err.message : String(err), true);
  }

  const stream = createWebTokenStream(env.trace_id, (f) => {
    if (f.type === "final_token" && spans.t_first_token === undefined) spans.t_first_token = now() - t0;
    emit(f);
  });
  emit({ type: "final_started", trace_id: env.trace_id, role: axis.role, blocks: axis.blocks });
  const effortNote: { frame: Extract<WebFrame, { type: "effort_limited" }> | null } = { frame: null };
  try {
    const msg = webMessageOf(env);
    const result = await (deps.run ?? runAgentTurn)({
      port: webChannelPort(env.surface),
      account,
      batch: [msg],
      history: webHistoryOf(env),
      trace,
      abortSignal: deps.abortSignal,
      ...(deps.resolveModel ? { resolveModel: deps.resolveModel } : {}),
      // Model theo mục đích "chat" của platform config (C-2); usage ghi riêng là `chat_web` (BC-17, NV-5) - xem recordWebUsage
      purpose: "chat",
      ...(env.effort
        ? {
            requestedEffort: WEB_EFFORT[env.effort],
            onEffortResolved: (d: EffortDecision) => {
              const f = effortLimitFrame(env.trace_id, env.effort!, d);
              if (f) {
                effortNote.frame = f;
                emit(f);
              }
            },
          }
        : {}),
      streamReply: stream,
      axis,
    });
    stream.finish();
    for (const t of toolsOfTrace(trace)) emit({ type: "tool_done", trace_id: env.trace_id, tool: t.tool, ok: t.ok });
    spans.t_done = now() - t0;
    const tokens = { prompt: result.usage.inputTokens, completion: result.usage.outputTokens };
    const model = result.usage.model ?? "";
    // BC-17: chi tiêu cục bộ (cổng ngân sách) + event `llm_usage` purpose `chat_web`, đúng một lần mỗi lượt (request_id theo trace)
    await recordWebUsage(env, account, {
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
    // A4 before the last frame: the record survives a disconnect right after (PHASE-0.84 §6 rule)
    const lf = effortNote.frame;
    const reasoningLimit = lf ? { code: lf.code, requested: lf.requested, effective: lf.effective } : undefined;
    await emitTurnComplete({ axis, answer: result.text, finishReason: "stop", model, tokens, trace, spans, wpUserId: env.principal.wp_user_id, reasoningEffort: result.reasoningEffort, reasoningLimit });
    emit({ type: "final_done", trace_id: env.trace_id, answer_md: result.text, finish_reason: "stop", tokens, model, packs_read: [...axis.packsRead], ...(result.reasoningEffort ? { reasoning_effort: result.reasoningEffort } : {}), ...(reasoningLimit ? { reasoning_limit: reasoningLimit } : {}) });
    emit({ type: "end" });
    return { ok: true, answer: result.text, axis };
  } catch (err) {
    const aborted = deps.abortSignal?.aborted === true;
    if (aborted) {
      emit({ type: "end" });
      return { ok: false, answer: "", axis };
    }
    if (err instanceof LoiCauHinhLlm) return fail("llm_not_configured", "Chưa cấu hình mô hình trả lời cho số này.", (err as Error).message, false);
    // Như nhánh Zalo: lượt hỏng vẫn để lại một dòng usage is_error (Hub đối soát lỗi theo key)
    await recordWebUsage(env, account, { model: "", usage: null, latencyMs: now() - t0, isError: true, errorCode: "turn_failed" });
    return fail("turn_failed", "Chưa trả lời được lượt này.", err instanceof Error ? err.message : String(err), true);
  } finally {
    release?.();
  }
}

/** BC-17 (NV-5): usage của một lượt web - purpose `chat_web`, channel `web`, request_id gắn trace_id (Hub chống trùng) */
async function recordWebUsage(
  env: WebTurnEnvelope,
  account: AccountConfig,
  i: { model: string; usage: Parameters<typeof recordLlmUsage>[0]["usage"]; latencyMs: number; isError?: boolean; errorCode?: string },
): Promise<void> {
  await recordLlmUsage({
    tenantId: account.tenantId ?? 0,
    accountId: account.id,
    turnId: `web.${env.trace_id}`,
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
