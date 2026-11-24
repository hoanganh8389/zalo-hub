// @axis twin-agent-axis@1 surface twinchat,gpt
import { randomUUID } from "node:crypto";
import { ThreadType } from "zca-js";
import { z } from "zod";
import { evaluate } from "../brain-core/entitlement/store.js";
import { recordLlmUsage } from "../brain-core/usage/record.js";
import { partialUsageOfSteps } from "../brain-core/usage/read-usage.js"; // [2026-10-13 06:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B30 (G1)
// [2026-10-13 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B10/B11 — lượt web ghi agent_turns + danh tính hàng sổ cái
import { recordReplyActivity } from "../brain-core/activity/record-activity.js"; // [2026-10-15 07:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B2
import { identityOfTurn, setUsageIdentity, withUsageScope } from "../brain-core/ledger/usage-identity.js";
import { finishAgentTurn, openAgentTurn } from "../conversation/usage-store.js";
import type { AccountConfig } from "../config/account-store.js";
import { KNOWN_AGENT_MODES, type AgentMode, type OwnerAgentBlock } from "../config/owner-agent-block.js";
import { appendMessage, getRecentMessages, type StoredMessage } from "../conversation/history-store.js";
import { recordContactActivity } from "../conversation/contact-store.js";
import { markThreadTurn, recordThreadActivity } from "../conversation/thread-store.js";
import { acquireTurnSlot, assertCircuitClosed } from "../tenant/tenant-quota.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";
import { runAgentTurn, type AgentTurnParams } from "./agent-loop.js";
import type { StepTrace } from "./agent-step-trace.js";
import { webChannelPort } from "./channel-port.js";
import { LoiCauHinhLlm } from "./llm-config-error.js";
import type { ReasoningEffort } from "./reasoning-options.js";
import type { EffortDecision } from "./llm-provider.js";
import { emitTurnComplete, toolsOfTrace } from "./turn-complete.js";
import { recordGuruTurn } from "../ops/guru-feedback.js"; // [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL1 — bộ đếm + khen / chê theo Guru
import { probeNotebooks, type TurnSuggestion } from "./notebook-probe.js";
import { citedPassagesOf, followUpsOf, gateCitations, highlightOf } from "./notebook-graph.js"; // [2026-10-27 08:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.143 S143-B3
import type { TurnAxis } from "./turn-axis.js";
import type { TurnBlock } from "./turn-role.js";
import { contactOut, personIdOfRole } from "./contact-ref.js";
import { resolveVertical, withDisclaimer } from "./verticals/registry.js";
import { availableGroups, classifyTurn, compareRoute, makeDefaultGenerate, type RouteDeps, type RouteOutcome } from "./turn-router.js";
import { getTuning } from "../config/runtime-tuning-settings.js";
import { verticalAllowedForTenant } from "./tools/tenant-tool-policy.js";
import { getTenant } from "../tenant/tenant-store.js";
// [2026-10-08 02:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-6 — lượt web cũng ghi nhật ký nhận diện kịch bản + dấu vết người L4 như lượt Zalo (doc 70 G-6)
import { saveTurnMeta, type TurnMeta } from "../brain-core/trace/turn-meta.js"; // [2026-10-13 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B10 — + saveTurnMeta (trace_id trong meta)
import { bizcityLogScenarioMatch } from "../brain-core/trace/scenario-match-log.js";
import { bizcityAfterTurnPersonTrace, bizcityAfterTurnSummarize } from "../conversation/after-turn.js";
import { bizcityPersonKeyOf } from "../conversation/memory-ladder-store.js";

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
  /**
   * the number whose agent/Guru answers (site-chosen: the principal's bound number or the site's number). PHASE-0.90
   * (twin-agent-turn@1.4): optional - a site with no Zalo number answers through its tenant's web home (see `contact`).
   */
  account_id: z.string().min(1).max(64).optional(),
  /**
   * PHASE-0.90 (R-CONTACT-ID, contact-identity@1 ContactIn): who is asking, on which channel. Web = the site's own
   * channel: platform `wp` (logged-in user) / `web_guest`, channel_ref = the site's client_instance_id, platform_uid =
   * the WP user id. Never carries tenant or person id (R-CID-3): the cell derives both.
   */
  contact: z
    .object({
      platform: z.enum(["wp", "web_guest"]),
      channel_ref: z.string().min(1).max(190),
      platform_uid: z.string().min(1).max(190),
    })
    .optional(),
  // [2026-10-22 09:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 Q126-19 (owner: "để qua cell hết") — a /gpt/ GUEST (not logged in) now reaches the cell too:
  // kind `web_guest` + wp_user_id 0, only with contact.platform `web_guest` (the guest session) and role `customer` (refined below). Before, guests stayed on the site's MPR.
  principal: z.object({
    kind: z.enum(["wp_user", "web_guest"]),
    ref: z.string().max(64).default(""),
    wp_user_id: z.number().int().min(0),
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
  // [2026-10-27 08:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.143 S143-B1 (twin-agent-turn@1.7): + source_ids · use_kg · target_guru (the notebook screen's switches; older sites omit them)
  focus: z
    .object({
      notebook_id: z.number().int().optional(),
      source_ids: z.array(z.number().int().positive()).max(50).optional(),
      use_kg: z.boolean().optional(),
      target_guru: z.object({ character_id: z.number().int().positive() }).optional(),
    })
    .partial()
    .optional(),
  /** PHASE-0.89 S89-B1 (twin-agent-turn@1.4): the vertical brain mode asked for (registry id); the cell resolves the recipe */
  vertical: z.string().regex(/^[a-z_]{2,24}$/).optional(),
  /** additive (1.x): user-picked reasoning level (TwinChat / Twin GPT: Nhanh/Vừa/Cao/Sâu); absent ⇒ the agent's own level */
  effort: z.enum(["fast", "balanced", "high", "deep"]).optional(),
  guru_ref: z.string().max(80).optional(),
  sent_at: z.string().max(40).optional(),
  /** [2026-10-12 10:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B1 (twin-agent-turn@1.5, cell-chat@1): Cell Chat - run as the owner's Zalo 1-1 turn on `account_id` (see agent/cell-chat/) */
  mirror: z.literal("zalo_owner").optional(),
  // [2026-10-13 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.106 S106-B6 — + prefer_tool / prefer_label: the quick-create button pressed (a soft hint, cell-chat@1.1)
  mirror_opts: z.object({ simulate_actions: z.boolean().optional(), prefer_tool: z.string().regex(/^[a-z0-9_.]{1,64}$/).optional(), prefer_label: z.string().max(40).optional() }).partial().optional(),
}).superRefine((env, ctx) => {
  // PHASE-0.126 Q126-19 — a guest is never more than a customer, never on Cell Chat, always identified by its guest session; a logged-in user always has an id
  const guest = env.principal.kind === "web_guest";
  if (guest !== (env.principal.wp_user_id === 0)) ctx.addIssue({ code: "custom", path: ["principal", "wp_user_id"], message: "web_guest ⇔ wp_user_id 0" });
  if (guest && env.contact?.platform !== "web_guest") ctx.addIssue({ code: "custom", path: ["contact", "platform"], message: "a guest turn carries contact.platform web_guest" });
  if (guest && env.role !== "customer") ctx.addIssue({ code: "custom", path: ["role"], message: "a guest is a customer" });
  if (guest && env.mirror) ctx.addIssue({ code: "custom", path: ["mirror"], message: "a guest has no Cell Chat" });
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
  /** [2026-10-27 08:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.143 S143-B3: the graph nodes the answer stands on (TwinChat lights them in the graph view); the FE already listens to this event */
  | { type: "kg_highlight"; trace_id: string; entity_ids: number[]; entity_labels: string[] }
  /** [2026-10-12 10:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B4 (cell-chat@1 §2.1): a file/image/audio/video a tool made - bytes inline (base64) up to the cell's cap, else `too_large` */
  | { type: "media"; trace_id: string; seq: number; kind: "image" | "audio" | "video" | "file"; name: string; mime: string; bytes: number; caption: string; /** v2: the file is on the cell, fetched by link */ media_id?: string; expires_at?: string; too_large?: true }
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
      /** [2026-10-27 08:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.143 S143-B3: the passages the answer cited (source chips) · their entity ids · 2–4 follow-up questions; absent when the turn had no graph evidence */
      cited_passages?: Record<string, unknown>[];
      cited_entity_ids?: number[];
      follow_up?: string[];
      /** PHASE-0.89 S89-Q2 (doc 44): ≤ 3 notebook buttons + optional "deep" - names, ids, counts only; absent when nothing matched */
      suggestions?: TurnSuggestion[];
      /** PHASE-0.90 (R-CONTACT-ID ContactOut): hashes only - the site records the turn against this person */
      contact_out?: TurnAxis["contact"];
      /** [2026-10-12 10:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B1 (cell-chat@1 §2.3): the turn mirrored the owner's Zalo 1-1 turn; which thread it shared */
      mirror?: true;
      thread?: "zalo_1_1" | "cellchat" | "cellchat_session";
      /** [2026-10-13 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.106 S106-B1: the TwinChat session the turn was answered in (echo) */
      session_id?: string;
    }
  | { type: "error"; trace_id: string; code: string; message: string; hint: string; help_code: string; retryable: boolean }
  /** PHASE-0.89 S89-S2 (twin-stream@1): a live event of the turn; `event_type` mirrors `event` for clients that dispatch on it */
  | {
      type: "twin_event";
      trace_id: string;
      seq: number;
      event: string;
      event_type: string;
      at_ms: number;
      data: Record<string, unknown>;
      /** shape of the existing Twin Event Stream frame (TwinChat `twin_event` ingest + TwinEventTimeline): the cell nests into it */
      event_uuid: string;
      event_source: "cell";
      created_epoch_ms: number;
      payload: Record<string, unknown>;
    }
  /** twin-stream@1: sent while the turn is quiet (a long tool) so proxies/clients keep the stream open */
  | { type: "final_keepalive"; trace_id: string }
  | { type: "end" };

/**
 * A2 from server facts: owner only when the hash IS this number's bundle principal (PHASE-0.90 S90-A5, R-CONTACT-ID:
 * the site's `role` alone is never trusted - before this, any well-formed hash became the owner); unknown modes dropped;
 * customer ⇒ no modes.
 * Staff (W2-8 rule, same as Zalo): `user_hash` must be one of THIS number's `owner_agent.staff[]` (never the owner's),
 * modes = what the site sent ∩ what the bundle grants that person; anything else (or no mode left) ⇒ customer.
 */
export function webAxisOf(env: WebTurnEnvelope, tenantId: number, block?: OwnerAgentBlock | null): TurnAxis {
  const hash = (env.principal.user_hash ?? "").toLowerCase();
  const known = env.modes.filter((m): m is AgentMode => (KNOWN_AGENT_MODES as readonly string[]).includes(m));
  const owner = env.role === "owner" && HEX_HASH.test(hash) && Boolean(block?.enabled) && block?.principal?.userHash === hash;
  const entry =
    env.role === "staff" && HEX_HASH.test(hash) && block?.enabled && block.principal?.userHash !== hash
      ? (block.staff ?? []).find((x) => x.userHash === hash) ?? null
      : null;
  const staffModes = entry ? known.filter((m) => entry.modes.includes(m)) : [];
  const role = owner ? "owner" : staffModes.length > 0 ? "staff" : "customer";
  const modes = role === "owner" ? known : role === "staff" ? staffModes : [];
  const agent = role !== "customer";
  // S89-B5: a focused notebook only means something to a person who may read their own notebooks
  const focus = env.focus?.notebook_id ?? 0;
  const focusNotebookId = agent && modes.includes("notebook") && Number.isInteger(focus) && focus > 0 ? focus : undefined;
  return {
    ...(focusNotebookId ? { focusNotebookId } : {}),
    // PHASE-0.143 S143-B1: only meaningful with a focused notebook (the same gate as the focus itself)
    ...(focusNotebookId && env.focus?.source_ids?.length ? { focusSourceIds: env.focus.source_ids } : {}),
    ...(focusNotebookId && env.focus?.use_kg === false ? { useKg: false } : {}),
    ...(focusNotebookId && env.focus?.target_guru ? { targetGuruId: env.focus.target_guru.character_id } : {}),
    surface: env.surface,
    role,
    modes: [...new Set(modes)],
    blocks: agent ? ["base", "owner_agent"] : ["base"],
    userHash: agent ? hash : "",
    traceId: env.trace_id,
    tenantId,
    accountId: env.account_id ?? "",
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
    accountId: env.account_id ?? "",
    threadId: `web:${env.surface}:${env.session.session_id}`,
    threadType: ThreadType.User,
    isGroup: false,
    // the person's id on this channel: the contact (R-CID-1) when the site sent one - memory, history and the contact row share it
    // PHASE-0.126 Q126-19: a guest's id lives in its own namespace (`guest:<session>`), so a guest session can never read a logged-in user's memory or history
    senderId: `${env.principal.kind === "web_guest" ? "guest" : "wp"}:${env.contact?.platform_uid ?? env.principal.wp_user_id}`,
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

async function defaultSummarize(accountId: string, threadId: string): Promise<unknown> {
  const { maybeSummarizeThread } = await import("../conversation/thread-summarizer.js");
  return maybeSummarizeThread(accountId, threadId);
}

/** PHASE-0.90 Q90-1: the longer of the cell's stored window and the site's copy (oldest first) */
export async function webHistoryFor(accountId: string, threadId: string, env: WebTurnEnvelope): Promise<StoredMessage[]> {
  const fromSite = webHistoryOf(env);
  const stored = await getRecentMessages(accountId, threadId, WEB_HISTORY_WINDOW).catch(() => [] as StoredMessage[]);
  return stored.length >= fromSite.length ? stored : fromSite;
}

const WEB_HISTORY_WINDOW = 40;

/** Sessions list shows threads by name: a web thread (`web:<surface>:<session>`) is called after its surface, never by the raw id */
export function webThreadLabel(threadId: string): string {
  const surface = threadId.split(":")[1] ?? "";
  return surface === "gpt" ? "Web · /gpt/" : surface === "twinchat" ? "Web · TwinChat" : "Web";
}

/**
 * PHASE-0.90 Q90-1 + R-CID-1: after a finished turn the cell records the exchange (user + assistant) on the web thread and
 * keeps the person's contact row warm. Never throws: a storage failure must not turn a good answer into an error.
 */
export async function recordWebExchange(accountId: string, msg: ParsedMessage, answer: string, contact: WebTurnEnvelope["contact"], site = ""): Promise<void> {
  try {
    if (msg.text.trim()) await appendMessage(accountId, msg.threadId, { role: "user", content: msg.text, senderId: msg.senderId, senderName: msg.senderName });
    if (answer.trim()) await appendMessage(accountId, msg.threadId, { role: "assistant", content: answer });
    // PHASE-0.91 R-CLIENT-TREE (Q91-22): the web thread belongs to the site's web channel, never to the Zalo number it is stored under
    await recordThreadActivity({ accountId, threadId: msg.threadId, threadType: ThreadType.User, displayName: webThreadLabel(msg.threadId), lastSenderName: msg.senderName, platform: "wp", channelRef: contact?.channel_ref || site || accountId });
    if (contact) await recordContactActivity(accountId, msg.senderId, "", { platform: contact.platform, channelRef: contact.channel_ref, platformUid: contact.platform_uid });
  } catch {
    /* best effort */
  }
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
    /** text added after the model finished (the vertical's disclaimer): sent at once, same frame shape */
    append(text: string) {
      flush(text);
    },
    /** end of the turn: send what is left of the final step */
    finish() {
      flush(buf);
      buf = "";
    },
  };
}

/** twin-stream@1: quiet for this long ⇒ one `final_keepalive` */
export const WEB_KEEPALIVE_MS = 15_000;

/**
 * Emits `final_keepalive` whenever nothing was emitted for `intervalMs`. `touch()` after every real frame; `stop()` at the end.
 * The timer never keeps the process alive.
 */
export function createKeepalive(traceId: string, emit: (f: WebFrame) => void, intervalMs: number = WEB_KEEPALIVE_MS, nowFn: () => number = Date.now) {
  let last = nowFn();
  const timer = setInterval(() => {
    if (nowFn() - last >= intervalMs) {
      last = nowFn();
      emit({ type: "final_keepalive", trace_id: traceId });
    }
  }, Math.max(10, Math.floor(intervalMs / 3)));
  timer.unref?.();
  return { touch: () => { last = nowFn(); }, stop: () => clearInterval(timer) };
}

export type WebTurnDeps = {
  /** tests: replace the thread summariser (default: the same one Zalo uses) */
  summarize?: (accountId: string, threadId: string) => Promise<unknown>;
  /** tests: force the router mode / model call */
  routerMode?: "off" | "shadow" | "on";
  routeGenerate?: RouteDeps["generate"];
  keepaliveMs?: number;
  run?: typeof runAgentTurn;
  resolveModel?: AgentTurnParams["resolveModel"];
  abortSignal?: AbortSignal;
  now?: () => number;
  /** tests: replace the after-answer notebook probe (S89-Q1) */
  probe?: typeof probeNotebooks;
};

export type WebTurnOutcome = { ok: boolean; answer: string; axis: TurnAxis };

/** Runs one web turn end to end. Never throws: every failure becomes an `error` frame followed by `end`. */
export function runWebTurn(env: WebTurnEnvelope, account: AccountConfig, emit: (f: WebFrame) => void, deps: WebTurnDeps = {}): Promise<WebTurnOutcome> {
  // [2026-10-13 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B11 — phạm vi usage của lượt web (danh tính đặt khi đã biết vai)
  return withUsageScope(() => runWebTurnScoped(env, account, emit, deps));
}

async function runWebTurnScoped(env: WebTurnEnvelope, account: AccountConfig, emit: (f: WebFrame) => void, deps: WebTurnDeps): Promise<WebTurnOutcome> {
  const now = deps.now ?? Date.now;
  const t0 = now();
  const tenantId = account.tenantId ?? 0;
  const axis = webAxisOf(env, tenantId, account.ownerAgent);
  // PHASE-0.90 S90-Z4 (R-CONTACT-ID): the web person is (wp · this site · wp_user_id); channel_ref = the site instance
  axis.accountId = account.id;
  const site = env.contact?.channel_ref ?? (tenantId > 0 ? ((await getTenant(tenantId).catch(() => null))?.clientInstanceId || `key:${tenantId}`) : "local");
  const personId = personIdOfRole(account.ownerAgent, axis.role, axis.userHash);
  if (personId) axis.personId = personId;
  axis.contact = contactOut(tenantId, env.contact?.platform ?? "wp", site, env.contact?.platform_uid ?? String(env.principal.wp_user_id), personId);
  // [2026-10-13 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B11 — hàng sổ của lượt web: vai từ bundle (webAxisOf), owner/staff = user_hash, khách = platform_ref; không wp_user_id thô
  setUsageIdentity(identityOfTurn({ platform: "web", channelRef: `web:${account.id}`, threadId: `web:${env.surface}:${env.session.session_id}`, role: axis.role, userHash: axis.userHash, contactPlatformRef: axis.contact?.platform_ref, surface: env.surface }));
  // [2026-10-13 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B10 — id lượt thật (agent_turns) khi đã mở; trước đó / lỗi sớm ⇒ `web.<trace_id>` như cũ
  let turnRowId: number | null = null;
  // [2026-10-13 06:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B30 (G1) — bước đã tính tiền của lượt, kể cả khi lượt hỏng (nhánh lỗi ghi token/tiền đã đốt)
  const stepSink: NonNullable<AgentTurnParams["stepSink"]> = [];
  const spans: Record<string, number> = { t_recv: 0 };
  const trace: StepTrace[] = [];
  const fail = (code: string, message: string, hint: string, retryable: boolean): WebTurnOutcome => {
    emit({ type: "error", trace_id: env.trace_id, code, message, hint, help_code: `S87-WEB-${code.toUpperCase()}`, retryable });
    emit({ type: "end" });
    return { ok: false, answer: "", axis };
  };

  // PHASE-0.89 S89-B1: the vertical recipe is resolved from server facts (role) before anything is spent on the turn
  if (env.vertical) {
    const v = resolveVertical(env.vertical, axis.role);
    if (!v.ok) {
      return v.code === "vertical_unknown"
        ? fail("vertical_unknown", "Chế độ này chưa có.", "Chọn một chế độ trong danh sách của trợ lý.", false)
        : fail("vertical_forbidden", "Chế độ này không dành cho tài khoản của bạn.", "Chọn chế độ khác, hoặc nhờ quản trị viên cấp quyền.", false);
    }
    axis.vertical = v.vertical;
  }

  let release: (() => void) | undefined;
  try {
    release = await acquireTurnSlot(tenantId);
    assertCircuitClosed(tenantId);
    if (tenantId > 0) {
      const quyen = await evaluate(tenantId);
      if (!quyen.ok) return fail("entitlement_denied", "Gói dịch vụ hiện không cho phép trả lời.", String(quyen.reason), false);
      // S89-B11: the plan may exclude this vertical (Hub flag `vertical.<id>`; explicit false only). Checked here because `evaluate`
      // has just warmed the snapshot the synchronous policy reads.
      if (env.vertical && !verticalAllowedForTenant(env.vertical, tenantId)) {
        release?.();
        return fail("vertical_not_in_plan", "Gói hiện tại chưa gồm chế độ này.", "Nâng cấp gói hoặc chọn chế độ khác.", false);
      }
    }
  } catch (err) {
    release?.();
    return fail("busy", "Hệ thống đang bận, thử lại sau ít giây.", err instanceof Error ? err.message : String(err), true);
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
  send({ type: "final_started", trace_id: env.trace_id, role: axis.role, blocks: axis.blocks });
  // twin-stream@1: live events share one monotonic `seq`; data carries names/counts only (R-CID-11: hashes, never a raw id)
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
  twin("turn_started", { surface: env.surface, role: axis.role, ...(axis.contact ? { contact: axis.contact } : {}), blocks: axis.blocks });
  // PHASE-0.90 W-T3 (doc 40): the site said owner/staff but the cell's bundle disagrees (wrong hash, block off, no mode left) ⇒ the
  // turn is a customer turn; say so, with a reason code and never the hash, so the evidence and the UI can show it
  const asked = env.role as string;
  if ((asked === "owner" || asked === "staff") && axis.role === "customer") {
    twin("role_downgraded", { requested: asked, effective: "customer", reason: asked === "owner" ? "owner_hash_mismatch" : "staff_not_in_bundle" });
  }
  const effortNote: { frame: Extract<WebFrame, { type: "effort_limited" }> | null } = { frame: null };
  try {
    const msg = { ...webMessageOf(env), accountId: account.id };
    // PHASE-0.90 Q90-1: the cell keeps the conversation (window of the tenant, pruned like a number's). The site's own copy
    // is only used while the cell has less (first turns after the switch, or turns that ran on the PHP path).
    const history = await webHistoryFor(account.id, msg.threadId, env);
    // PHASE-0.89 S89-R1/R2 (turn-route@1): off = nothing; shadow = runs beside the turn and is only recorded; on = a confident route is applied
    let routing: Promise<RouteOutcome> | null = null;
    let routerMode: "off" | "shadow" | "on" = deps.routerMode ?? "off";
    if (deps.routerMode === undefined) {
      try {
        routerMode = getTuning("TURN_ROUTER_MODE") as typeof routerMode;
      } catch {
        routerMode = "off";
      }
    }
    if (routerMode !== "off") {
      const { getAgentForAccount } = await import("../config/agent-store.js");
      const { listAvailableTools } = await import("./tools/tool-registry.js");
      const agent = await getAgentForAccount(account.agentId);
      const keys = listAvailableTools({ agent, account }, { axis, noZalo: true }).map((t) => t.key);
      routing = classifyTurn(
        { text: msg.text, recent: history.slice(-6).map((h) => ({ role: h.role === "assistant" ? "assistant" : "user", text: h.content })), available: availableGroups(keys), vertical: env.vertical },
        { generate: deps.routeGenerate ?? makeDefaultGenerate(account, msg.threadId, env.trace_id) },
      );
    }
    const routeFrame = (o: RouteOutcome, shadow: boolean, used?: readonly string[]) =>
      twin("route_decided", {
        mode: routerMode,
        shadow,
        ms: o.ms,
        ...(o.route ? { needs: o.route.needs, confidence: o.route.confidence, reason_code: o.route.reason_code, action: o.route.action } : {}),
        ...(o.skipped ? { skipped: o.skipped } : {}),
        ...(o.route && used ? compareRoute(o.route, used) : {}),
      });
    if (routerMode === "on" && routing) {
      const o = await routing;
      routing = null;
      routeFrame(o, false);
      if (o.route) axis.route = o.route;
    }
    const turnMeta = {} as TurnMeta; // [2026-10-08 02:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-6 — agent-loop điền scenario_hint / mcp_calls vào đây
    // [2026-10-13 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B10 — lượt web ghi agent_turns như Zalo / Cell Chat (Tổng quan + Sessions đếm cả /gpt/ + Ask Brain).
    // Lỗi mở dòng không được làm hỏng lượt: giữ turnRowId = null ⇒ request_id `web.<trace_id>` như trước.
    turnRowId = await openAgentTurn(account.id, msg.threadId).catch(() => null);
    const result = await (deps.run ?? runAgentTurn)({
      port: webChannelPort(env.surface),
      account,
      ...(turnRowId ? { turnId: turnRowId } : {}),
      meta: turnMeta,
      batch: [msg],
      history,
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
      onTwinEvent: (e) => twin(e.event, e.data),
      axis,
      stepSink,
    });
    stream.finish();
    if (routing) {
      // shadow: how did the route compare with the tools the model really used? (recorded, nothing changed)
      routeFrame(await routing, true, toolsOfTrace(trace).map((t) => t.tool));
    }
    // the recipe's fixed closing line is added by the cell (not left to the model) and streamed like any other text
    const answerRaw = withDisclaimer(result.text, axis.vertical);
    if (answerRaw !== result.text) stream.append(answerRaw.slice(result.text.length));
    // [2026-10-27 08:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.143 S143-B3 (PC-4) — the code gate: a token the graph did not return is removed; the tokens that stay become source chips, graph highlights and follow-ups
    const evidence = axis.graphEvidence;
    const gate = evidence ? gateCitations(answerRaw, evidence) : null;
    const answerText = gate ? gate.text : answerRaw;
    if (gate && gate.stripped.length > 0) twin("citations_stripped", { count: gate.stripped.length });
    keepalive.stop(); // nothing may follow `end`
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
      turnRowId,
    });
    // [2026-10-13 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B10 — chốt dòng agent_turns; trace_id giữ trong meta (đường truy vết cũ theo trace không gãy)
    if (turnRowId) {
      await finishAgentTurn(turnRowId, result.usage).catch(() => undefined);
      await saveTurnMeta(turnRowId, { ...turnMeta, reply_kind: "agent", axis: "twin-agent-axis@1", surface: env.surface, role: axis.role, trace_id: env.trace_id }).catch(() => undefined);
    }
    await recordWebExchange(account.id, msg, answerText, env.contact, site);
    // [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL1 (doc 35 C-BM2/C-BM3) — kênh (Messenger…) / web: bộ đếm theo Guru + khen / chê của khách, như đường Zalo. Nền, không ném.
    if (turnRowId) void recordGuruTurn({ tenantId, accountId: account.id, threadId: msg.threadId, turnId: turnRowId, role: axis.role, replyKind: "agent", guruRef: turnMeta.guru?.ref, contactRef: axis.contact?.platform_ref, text: String(msg.text ?? "").slice(0, 2000), tools: toolsOfTrace(trace) });
    await markThreadTurn(account.id, msg.threadId, { status: "ok", role: axis.role });
    // [2026-10-15 07:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B2 — the web answer is complete ⇒ one `reply_delivered` row (customers only: owner/staff turns are skipped inside); never throws
    await recordReplyActivity({ tenantId, accountId: account.id, turnId: turnRowId ?? env.trace_id, code: "reply_delivered" });
    // [2026-10-08 02:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-6 — nền, không bao giờ làm hỏng lượt: L4 người (vai · kênh web) + nhật ký nhận diện khi lượt có gợi ý / ý định đăng
    const webUid = env.contact?.platform_uid ?? String(env.principal.wp_user_id);
    bizcityAfterTurnPersonTrace({ accountId: account.id, personKey: bizcityPersonKeyOf({ personId: axis.personId, platform: env.contact?.platform ?? "wp", platformUid: webUid }), role: axis.role, platform: env.surface }); // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-LC0
    const hint = turnMeta.scenario_hint;
    if (tenantId > 0 && hint && (hint.matches.length > 0 || hint.publish_intent)) {
      void bizcityLogScenarioMatch({ tenantId, accountId: account.id, role: axis.role, text: msg.text ?? "", hint, mcpCalls: axis.mcpCalls ?? turnMeta.mcp_calls }).catch(() => {});
    }
    // like a Zalo thread: turns that fell out of the replay window are folded into a rolling summary - after the answer, never awaited,
    // never able to break the turn
    bizcityAfterTurnSummarize({ accountId: account.id, threadId: msg.threadId, summarize: deps.summarize ?? defaultSummarize }); // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-LC0
    // A4 before the last frame: the record survives a disconnect right after (PHASE-0.84 §6 rule)
    const lf = effortNote.frame;
    const reasoningLimit = lf ? { code: lf.code, requested: lf.requested, effective: lf.effective } : undefined;
    // [2026-10-13 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.106 S106-B1 — Cell Chat on a site's web home (no Zalo number) runs here: same record as a numbered Cell Chat turn (session + via)
    const cellChatWeb = env.mirror === "zalo_owner" ? { via: "cell_chat" as const, session: { sessionId: env.session.session_id, threadKind: "cellchat_session" as const, files: [] } } : {};
    await emitTurnComplete({ axis, answer: answerText, finishReason: "stop", model, tokens, trace, spans, wpUserId: env.principal.wp_user_id, reasoningEffort: result.reasoningEffort, reasoningLimit, ...cellChatWeb });
    // S89-Q2: the person already got a notebook search this turn ⇒ no buttons; otherwise a cheap count of matching notebooks
    const searched = toolsOfTrace(trace).some((t) => t.tool === "notebook_search");
    const suggestions = searched ? [] : await (deps.probe ?? probeNotebooks)(axis, msg.text);
    // PHASE-0.143 S143-B3: the nodes + chips come BEFORE final_done (the FE builds the assistant message at the end of the stream)
    const hl = gate && evidence ? highlightOf(gate.used, evidence) : null;
    if (hl && hl.entity_ids.length > 0) emit({ type: "kg_highlight", trace_id: env.trace_id, entity_ids: hl.entity_ids, entity_labels: hl.entity_labels });
    const followUp = evidence && evidence.mode !== "empty" ? followUpsOf(evidence, msg.text) : [];
    if (followUp.length > 0) twin("suggestion_emitted", { message_id: "pending", reason: "follow_up", items: followUp });
    const graphFrames = gate && evidence ? { ...(gate.used.length ? { cited_passages: citedPassagesOf(gate.used) } : {}), ...(hl?.entity_ids.length ? { cited_entity_ids: hl.entity_ids } : {}), ...(followUp.length ? { follow_up: followUp } : {}) } : {};
    emit({ type: "final_done", trace_id: env.trace_id, answer_md: answerText, finish_reason: "stop", tokens, model, packs_read: [...axis.packsRead], ...graphFrames, ...(suggestions.length ? { suggestions } : {}), ...(axis.contact ? { contact_out: axis.contact } : {}), ...(result.reasoningEffort ? { reasoning_effort: result.reasoningEffort } : {}), ...(reasoningLimit ? { reasoning_limit: reasoningLimit } : {}) });
    emit({ type: "end" });
    return { ok: true, answer: answerText, axis };
  } catch (err) {
    const aborted = deps.abortSignal?.aborted === true;
    if (aborted) {
      emit({ type: "end" });
      return { ok: false, answer: "", axis };
    }
    if (err instanceof LoiCauHinhLlm) return fail("llm_not_configured", "Chưa cấu hình mô hình trả lời cho số này.", (err as Error).message, false);
    // Như nhánh Zalo: lượt hỏng vẫn để lại một dòng usage is_error (Hub đối soát lỗi theo key)
    await recordWebUsage(env, account, { model: "", usage: partialUsageOfSteps(stepSink), latencyMs: now() - t0, isError: true, errorCode: "turn_failed", turnRowId });
    // [2026-10-13 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B10 — lượt hỏng vẫn chốt dòng (không nằm lại ở 0 mà không có meta)
    if (turnRowId) {
      await finishAgentTurn(turnRowId, { inputTokens: 0, outputTokens: 0, totalTokens: 0, steps: 0 }).catch(() => undefined);
      await saveTurnMeta(turnRowId, { reply_kind: "fallback_error", axis: "twin-agent-axis@1", surface: env.surface, role: axis.role, trace_id: env.trace_id }).catch(() => undefined);
    }
    await markThreadTurn(account.id, `web:${env.surface}:${env.session.session_id}`, { status: "error", role: axis.role });
    return fail("turn_failed", "Chưa trả lời được lượt này.", err instanceof Error ? err.message : String(err), true);
  } finally {
    keepalive.stop();
    release?.();
  }
}

/** BC-17 (NV-5): usage của một lượt web - purpose `chat_web`, channel `web`, request_id gắn trace_id (Hub chống trùng) */
async function recordWebUsage(
  env: WebTurnEnvelope,
  account: AccountConfig,
  i: { model: string; usage: Parameters<typeof recordLlmUsage>[0]["usage"]; latencyMs: number; isError?: boolean; errorCode?: string; turnRowId?: number | null },
): Promise<void> {
  // S89-Q2: the vertical rides on the event (additive field) - the Hub keeps a per-vertical tally next to the ledger
  await recordLlmUsage({
    tenantId: account.tenantId ?? 0,
    accountId: account.id,
    // [2026-10-13 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B10 — id lượt thật thay `web.<trace_id>` khi dòng agent_turns đã mở
    turnId: i.turnRowId ? i.turnRowId : `web.${env.trace_id}`,
    purpose: "chat_web",
    channel: "web",
    vertical: env.vertical,
    provider: "openrouter",
    model: i.model,
    usage: i.usage,
    latencyMs: i.latencyMs,
    isError: i.isError,
    errorCode: i.errorCode,
    finishReason: i.isError ? "error" : "stop",
  });
}
