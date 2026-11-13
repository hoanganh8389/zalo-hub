// @axis twin-agent-axis@1 surface twinchat
// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
import { createHash } from "node:crypto";
import type { OwnerAgentBlock } from "../../config/owner-agent-block.js";
import { resolveTurnRole, type TurnRoleResult } from "../turn-role.js";

/**
 * [2026-10-12 10:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B1/B2/B11 — WHO a Cell Chat turn speaks as, from server facts only.
 *
 * The site sends `principal.user_hash`; the cell compares it with THIS number's bundle (never trusts `role`/`modes` from the site,
 * and a wrong hash is an error - NOT a silent downgrade to customer like a plain web turn):
 *   owner hash                     ⇒ the number's owner: `resolveTurnRole` with sender = "UID chủ tài khoản" (the SAME function Zalo uses),
 *                                    thread = the owner's Zalo 1-1 thread (shared history/summary/memory - owner decision Q105-1)
 *   staff hash, entry has a UID    ⇒ that staff member as on Zalo, thread = their 1-1 thread
 *   staff hash, entry has no UID   ⇒ staff with the entry's modes, own thread `cellchat:<account>:<hash8>` (works, just not linked to Zalo)
 *   anything else                  ⇒ `not_owner`
 */
export type MirrorFailCode = "not_owner" | "owner_uid_missing";

export type MirrorResolved =
  | {
      ok: true;
      role: Extract<TurnRoleResult, { turn: true }>;
      /** sender id of the synthetic message (a Zalo UID when linked) */
      senderId: string;
      /** thread of the turn: the Zalo 1-1 thread when linked, else a Cell Chat thread */
      threadId: string;
      thread: CellChatThreadKind;
      linked: boolean;
      /** the person's MAIN thread (Zalo 1-1, or the own Cell Chat thread when not linked) - equals threadId outside a session thread (PHASE-0.106) */
      mainThreadId: string;
    }
  | { ok: false; code: MirrorFailCode; message: string; hint: string };

const HEX_HASH = /^[a-f0-9]{16,128}$/i;

/**
 * [2026-10-13 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.106 S106-B2 (owner Q106-1a) — TwinChat sessions on the cell.
 * The cell keys memory by (account, thread): a Zalo thread is "who you talk to", so one person = one endless thread. TwinChat owns sessions
 * (`brain_sess_…` on the site's event stream); each NEW session becomes a thread of its own here, so its short memory (20-row window,
 * 30-row summary, turn lock) starts clean, while long memory (facts, notebook, profile) stays per person. The MAIN session keeps the
 * person's main thread (the owner's Zalo 1-1 - Q105-1). A Zalo message never lands in a session thread.
 */
export type CellChatThreadKind = "zalo_1_1" | "cellchat" | "cellchat_session";
/**
 * The MAIN session id the site uses for a WordPress user: `brain_sess_0_<wp_user_id>_cc00` - shaped like any Ask Brain session id
 * (`brain_sess_<ms>_<uid>_<4hex>`, so the site's sessions VIEW / validator take it as is) with the impossible timestamp 0 as its mark.
 */
export const MAIN_SESSION_RE = /^brain_sess_0_\d+_cc00$/;
export const mainSessionId = (wpUserId: number): string => `brain_sess_0_${Math.max(0, Math.trunc(wpUserId))}_cc00`;

/** No session, the main-session id, or the 0.105 fallback `cc_u<id>` ⇒ the person's main thread (pure) */
export function isMainSession(sessionId: string | undefined): boolean {
  const s = (sessionId ?? "").trim();
  return s === "" || MAIN_SESSION_RE.test(s) || /^cc_u\d+$/.test(s);
}

/** Thread id of one TwinChat session (pure, stable). `threads.thread_id` / `messages.thread_id` are VARCHAR(64): a longer id is hashed whole. */
export function sessionThreadId(accountId: string, personKey: string, sessionId: string): string {
  const h8 = createHash("sha256").update(sessionId).digest("hex").slice(0, 8);
  const id = `cc:${accountId}:${personKey}:${h8}`;
  return id.length <= 64 ? id : `cc:${createHash("sha256").update(`${accountId}:${personKey}:${sessionId}`).digest("hex").slice(0, 40)}`;
}

/** Moves a resolved MAIN-thread turn onto the session's own thread when the session is not the main one (pure) */
function onSession(r: Extract<MirrorResolved, { ok: true }>, accountId: string, personKey: string, sessionId: string | undefined): MirrorResolved {
  if (isMainSession(sessionId)) return r;
  return { ...r, threadId: sessionThreadId(accountId, personKey, String(sessionId).trim()), thread: "cellchat_session" };
}

type MirrorAccount = { id: string; ownerUserId: string; ownerAgent?: OwnerAgentBlock | null };

export function resolveMirror(account: MirrorAccount, userHashRaw: string, sessionId?: string): MirrorResolved {
  const hash = (userHashRaw ?? "").trim().toLowerCase();
  const oa = account.ownerAgent?.enabled ? account.ownerAgent : null;
  const notOwner: MirrorResolved = {
    ok: false,
    code: "not_owner",
    message: "Tài khoản này không phải chủ hoặc nhân sự của số.",
    hint: "Cell Chat chỉ dành cho chủ số (và nhân sự được cấp quyền). Kiểm Bot Studio › Agent của chủ.",
  };
  if (!oa || !HEX_HASH.test(hash)) return notOwner;

  if (oa.principal && oa.principal.userHash.toLowerCase() === hash) {
    const uid = (account.ownerUserId ?? "").trim();
    if (!uid) {
      return { ok: false, code: "owner_uid_missing", message: "Số này chưa khai UID chủ tài khoản.", hint: "Khai \"UID chủ tài khoản\" trong Bot Studio để Cell Chat nói như chủ trên Zalo." };
    }
    const role = resolveTurnRole({ account: { ownerUserId: uid, ownerAgent: oa }, latest: { senderId: uid, isGroup: false, isSelf: false } });
    if (!role.turn || role.role !== "owner") return notOwner;
    return onSession({ ok: true, role, senderId: uid, threadId: uid, thread: "zalo_1_1", linked: true, mainThreadId: uid }, account.id, uid, sessionId);
  }

  const entry = (oa.staff ?? []).find((s) => s.userHash.toLowerCase() === hash);
  if (!entry || entry.modes.length === 0) return notOwner;
  const uid = (entry.uid ?? "").trim();
  if (uid && uid !== (account.ownerUserId ?? "").trim()) {
    const role = resolveTurnRole({ account: { ownerUserId: account.ownerUserId, ownerAgent: oa }, latest: { senderId: uid, isGroup: false, isSelf: false } });
    if (role.turn && role.role === "staff") return onSession({ ok: true, role, senderId: uid, threadId: uid, thread: "zalo_1_1", linked: true, mainThreadId: uid }, account.id, uid, sessionId);
  }
  // not linked to a Zalo UID: still a staff turn (the bundle grants the modes), on a thread of its own
  const role: Extract<TurnRoleResult, { turn: true }> = {
    turn: true,
    role: "staff",
    evidence: "staff_uid_match",
    modes: [...entry.modes],
    blocks: ["base", "owner_agent"],
    userHash: entry.userHash,
    ...(entry.caps ? { caps: [...entry.caps] } : {}),
    capture: { files: entry.capture.files, remember: entry.capture.remember },
  };
  const short = hash.slice(0, 8);
  const own = `cellchat:${account.id}:${short}`;
  return onSession({ ok: true, role, senderId: `wp:${short}`, threadId: own, thread: "cellchat", linked: false, mainThreadId: own }, account.id, `wp${short}`, sessionId);
}
