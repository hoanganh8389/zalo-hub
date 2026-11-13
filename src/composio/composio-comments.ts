// @axis twin-agent-axis@1 surface channel
import { createHash } from "node:crypto";
import { bizcityMarkChannelAnswerUnsent, bizcityPersistChannelAnswer, runChannelTurn, type ChannelInbound, type ChannelTurnDeps } from "../agent/channel-turn.js";
import { answeringAccount } from "../channel-hook/channel-care-runner.js";
import { bizcityEffectiveToolsOff } from "../channel-hook/channel-tool-groups.js";
import type { ChannelConnection } from "../channel-hook/channel-store.js";
import { env } from "../config/env.js";
import { ensureWebHomeAccount } from "../conversation/web-home-store.js";
import { createLogger } from "../shared/logger.js";
import { claimOutbound, completeOutbound, failOutbound } from "../wp-surface/outbound-idempotency-store.js";
import { READ_OPS } from "./composio-catalog.js";
import type { ComposioResult } from "./composio-client.js";
import { bizcityComposioDeliverComment } from "./composio-service.js";
import { bizcityRecordCommentPoll, type ComposioPage } from "./composio-store.js";

const log = createLogger("composio-comments");

/**
 * PHASE-0.114 S114-B15 (round 3) — the cell reads the COMMENTS of a Composio-only Fanpage, the way the poller reads Messenger, and runs the
 * SAME customer turn (`runChannelTurn`, the page's Guru, the "Chăm khách" tool preset) on each new top-level comment. The reply goes UNDER the
 * comment (`channel-inbound@1` platform `fb`, thread `<post>#<comment>`), and — unlike Messenger — a PUBLIC reply is a draft a person approves
 * unless the owner asked for the cell to answer in public (page mode auto + COMPOSIO_COMMENTS=send + COMPOSIO_AUTO_SEND).
 *
 * Fences: cursor starts at NOW; never the Page's own comments; never a comment that already has a reply (a person, or this cell, answered);
 * top-level comments only (v1); idem claim per comment id; at most MAX_PER_BEAT per look, oldest first, the cursor stops at the last one taken.
 */
// [2026-10-15 06:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B15

export type PageComment = { pageId: string; postId: string; commentId: string; fromId: string; fromName: string; text: string; at: number };

export type CommentDeps = {
  now?: () => number;
  turn?: Pick<ChannelTurnDeps, "run" | "resolveModel" | "abortSignal" | "now">;
};

/** one Composio call of the poller (metered + counted against the daily budget by the poller) */
export type CommentCall = (op: string, slug: string, args: Record<string, unknown>, timeoutMs: number) => Promise<ComposioResult<unknown>>;

const SKEW_MS = 2000;
const MAX_PER_BEAT = 10;
const POSTS_PER_LOOK = 5;
const POSTS_WITH_FALLBACK = 3;
const COMMENTS_PER_POST = 10;
const EXPAND_FIELDS = `id,message,created_time,comments.limit(${COMMENTS_PER_POST}).filter(toplevel){id,message,created_time,from,comment_count}`;
const COMMENT_FIELDS = "id,message,created_time,from,comment_count,parent";

/** the first time the expanded read is refused by Composio, the poller switches to one call per post and stays there until restart */
let expandRefused = false;

/** tests only */
export function bizcityResetCommentState(): void {
  expandRefused = false;
}

function parseTime(v: unknown): number {
  if (typeof v !== "string") return 0;
  const t = Date.parse(v.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  return Number.isFinite(t) ? t : 0;
}

const rowsOf = (v: unknown): Record<string, unknown>[] => {
  const d = v as Record<string, unknown> | unknown[] | null;
  const list = Array.isArray(d) ? d : d && Array.isArray((d as Record<string, unknown>).data) ? ((d as Record<string, unknown>).data as unknown[]) : [];
  return list.filter((x): x is Record<string, unknown> => !!x && typeof x === "object");
};

const idOf = (v: unknown): string => (v && typeof v === "object" ? String((v as Record<string, unknown>).id ?? "") : "");
const nameOf = (v: unknown): string => (v && typeof v === "object" ? String((v as Record<string, unknown>).name ?? "") : "");

export const bizcityFbCommentIdem = (pageId: string, commentId: string): string => `cc:fb:${pageId}:${commentId}`.slice(0, 190);

/** A page comment as the cell's own `channel-inbound@1` body (fixture `channel-inbound.fb-comment`) */
export function bizcityFbCommentToInbound(c: PageComment, tenantId: number): ChannelInbound {
  const thread = `${c.postId}#${c.commentId}`.slice(0, 190);
  const trace = `CHTRACE${createHash("sha256").update(`fb|${c.pageId}|${c.commentId}`).digest("hex").slice(0, 16).toUpperCase()}`;
  return {
    contract: "channel-inbound@1.5.0",
    kind: "message",
    idem: bizcityFbCommentIdem(c.pageId, c.commentId),
    trace_id: trace,
    tenant: { key_id: tenantId },
    // a commenter Facebook hides from the page has no id: a stable id per COMMENT keeps the turn working, it just does not group that person
    contact: { platform: "fb", channel_ref: c.pageId, platform_uid: c.fromId || `anon_${createHash("sha256").update(c.commentId).digest("hex").slice(0, 12)}`, ...(c.fromName ? { display_name: c.fromName.slice(0, 120) } : {}) },
    channel: { platform: "fb", channel_ref: c.pageId },
    thread_key: thread,
    message: { id: c.commentId.slice(0, 190), text: c.text, parts: [{ type: "text", text: c.text }], sent_at: new Date(c.at).toISOString() },
    platform_meta: { kind: "comment", window_24h_until: null, comment_parent: thread },
    history: [],
  };
}

type RawComment = { postId: string; id: string; at: number; fromId: string; fromName: string; text: string; replies: number };

function commentOf(postId: string, r: Record<string, unknown>): RawComment | null {
  const id = String(r.id ?? "");
  if (!/^[0-9]{3,30}_[0-9]{3,30}$/.test(id) && !/^[0-9]{3,30}$/.test(id)) return null;
  return { postId, id, at: parseTime(r.created_time), fromId: idOf(r.from), fromName: nameOf(r.from), text: typeof r.message === "string" ? r.message : "", replies: Number(r.comment_count ?? 0) || 0 };
}

/** posts (newest first) with their latest top-level comments: ONE call when Composio honours field expansion, else one call per post */
async function readComments(page: ComposioPage, call: CommentCall): Promise<{ ok: true; comments: RawComment[] } | { ok: false; kind: string }> {
  const postsDef = READ_OPS["facebook.posts"];
  if (env.COMPOSIO_COMMENTS_EXPAND && !expandRefused) {
    const r = await call("facebook.comments", postsDef.slug, { page_id: page.pageId, limit: POSTS_PER_LOOK, fields: EXPAND_FIELDS }, postsDef.timeoutMs);
    if (r.ok) {
      const out: RawComment[] = [];
      for (const p of rowsOf(r.data)) {
        const postId = String(p.id ?? "");
        const c = p.comments;
        const list = Array.isArray(c) ? c : c && typeof c === "object" ? rowsOf(c) : [];
        for (const x of list) {
          const cm = x && typeof x === "object" ? commentOf(postId, x as Record<string, unknown>) : null;
          if (cm) out.push(cm);
        }
      }
      return { ok: true, comments: out };
    }
    if (r.error.kind !== "bad_request" && r.error.kind !== "provider") return { ok: false, kind: r.error.kind };
    expandRefused = true; // Composio refused the nested fields: from now on one call per post
    log.warn({ kind: r.error.kind }, "Composio không nhận fields lồng — chuyển sang đọc từng bài");
  }
  const posts = await call("facebook.comments", postsDef.slug, { page_id: page.pageId, limit: POSTS_PER_LOOK, fields: "id,created_time" }, postsDef.timeoutMs);
  if (!posts.ok) return { ok: false, kind: posts.error.kind };
  const cdef = READ_OPS["facebook.comments"];
  const out: RawComment[] = [];
  for (const p of rowsOf(posts.data).slice(0, POSTS_WITH_FALLBACK)) {
    const postId = String(p.id ?? "");
    if (!/^[0-9]{3,30}(_[0-9]{3,30})?$/.test(postId)) continue;
    const r = await call("facebook.comments", cdef.slug, { object_id: postId, limit: COMMENTS_PER_POST, order: "reverse_chronological", filter: "toplevel", fields: COMMENT_FIELDS }, cdef.timeoutMs);
    if (!r.ok) return { ok: false, kind: r.error.kind };
    for (const x of rowsOf(r.data)) {
      const cm = commentOf(postId, x);
      if (cm) out.push(cm);
    }
  }
  return { ok: true, comments: out };
}

/** One comment → one customer turn → a public reply leg. `taken` = this call took it · `dup` = an earlier look already did (the idem claim) · `failed` = the turn broke and the claim was freed. */
async function takeComment(conn: ChannelConnection, page: ComposioPage, c: PageComment, deps: CommentDeps): Promise<"taken" | "dup" | "failed"> {
  const inbound = bizcityFbCommentToInbound(c, conn.tenantId);
  const home = await ensureWebHomeAccount(conn.tenantId);
  const claim = await claimOutbound(conn.tenantId, home.id, inbound.idem ?? bizcityFbCommentIdem(c.pageId, c.commentId), createHash("sha256").update(JSON.stringify({ i: inbound.idem, t: c.text })).digest("hex"));
  if (claim.status !== "claimed") return "dup";
  try {
    const account = await answeringAccount(conn, home);
    const { out } = await runChannelTurn(inbound, account, { ...deps.turn, toolsOff: bizcityEffectiveToolsOff(conn, "fb"), deferAnswer: true });
    if (out.status !== "reply") {
      await completeOutbound(claim.id, { status: "handoff", reason: out.skip_reason ?? "bot_error" });
      return "taken";
    }
    const text = out.parts.map((p) => p.text).join("\n\n");
    const rep = await bizcityComposioDeliverComment(conn.tenantId, c.pageId, c.commentId, text, c.text, page.automationMode);
    if (rep.kind === "sent") {
      await bizcityPersistChannelAnswer(account, inbound, text);
      await completeOutbound(claim.id, { status: "replied", via: "composio" });
    } else {
      // a draft is not an answer: it stays out of the conversation history until a person sends it (C7)
      await bizcityMarkChannelAnswerUnsent(account, inbound);
      await completeOutbound(claim.id, rep.kind === "drafted" ? { status: "drafted", action: rep.actionId } : { status: "handoff", reason: rep.kind === "failed" ? rep.reason : rep.reason });
    }
    return "taken";
  } catch (err) {
    log.error({ err }, "Bình luận: lượt hỏng ngoài dự kiến");
    await failOutbound(claim.id).catch(() => undefined); // free the claim so the next look can try again
    return "failed";
  }
}

export type CommentOutcome = { accepted: number; note: string };

/** One look at the comments of ONE page. Never throws; `note` is for the log / the screen. */
export async function bizcityPollComments(page: ComposioPage, conn: ChannelConnection, deps: CommentDeps, call: CommentCall): Promise<CommentOutcome> {
  const nowMs = (deps.now ?? Date.now)();
  if (page.commentCursor === "") {
    await bizcityRecordCommentPoll(page.tenantId, page.pageId, { cursor: new Date(nowMs).toISOString() });
    return { accepted: 0, note: "comments_started" };
  }
  const cursorMs = parseTime(page.commentCursor);
  const read = await readComments(page, call);
  if (!read.ok) {
    await bizcityRecordCommentPoll(page.tenantId, page.pageId, {}); // the cursor does NOT move: the next look reads the same comments again
    return { accepted: 0, note: `comments_error:${read.kind}` };
  }
  const seen = new Map<string, RawComment>();
  for (const c of read.comments) if (c.at > 0) seen.set(c.id, c);
  const all = [...seen.values()].sort((a, b) => a.at - b.at);
  const fresh = all.filter((c) => c.at > cursorMs - SKEW_MS && c.fromId !== page.pageId && c.text.trim() !== "" && c.replies === 0);
  // [2026-10-15 07:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B17: the cursor trails by SKEW_MS, so the comments of the last look are read again — the idem claim drops them and they must NOT count against the cap,
  // or the comments behind the cap would never get their turn. A comment whose turn broke stops the walk: the cursor does not pass it.
  let accepted = 0;
  let processedTo = cursorMs;
  let stop: "cap" | "failed" | null = null;
  for (const c of fresh) {
    if (accepted >= MAX_PER_BEAT) {
      stop = "cap";
      break;
    }
    const r = await takeComment(conn, page, { pageId: page.pageId, postId: c.postId, commentId: c.id, fromId: c.fromId, fromName: c.fromName, text: c.text.slice(0, 4000), at: c.at }, deps);
    if (r === "failed") {
      stop = "failed";
      break;
    }
    if (r === "taken") accepted++;
    processedTo = c.at;
  }
  const newest = all.length > 0 ? all[all.length - 1].at : cursorMs;
  const next = stop === "failed" ? cursorMs : stop === "cap" ? processedTo : Math.max(cursorMs, newest);
  await bizcityRecordCommentPoll(page.tenantId, page.pageId, { cursor: new Date(next).toISOString() });
  return { accepted, note: stop === "cap" ? "comments_backlog" : stop === "failed" ? "comments_error:turn" : "comments_ok" };
}
