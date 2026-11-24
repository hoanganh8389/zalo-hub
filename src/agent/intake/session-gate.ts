/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 09:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B24 (D127-13, Q127-2/Q127-11, doc 53 §3) — new file.
//
// Phiên mới khi chủ / nhân viên quay lại sau một khoảng NGHỈ (mặc định 6 giờ) + MỘT dòng báo do mã viết, đứng đầu câu trả lời của tin đầu tiên
// sau khoảng nghỉ. Không gửi tin chủ động lúc vừa đủ 6 giờ (đỡ tốn lượt gửi Zalo, đỡ nhắn đêm). Chỉ chat 1-1 của chủ / nhân viên; khách và nhóm
// giữ nếp trí nhớ L0–L4 như cũ. Lệnh "phiên mới" (new-session.ts) vẫn là đường riêng có câu trả lời riêng.
import { getDb } from "../../db/index.js";
import { SESSION_BOUNDARY } from "../../conversation/history-store.js";
import { limitOf } from "../../config/agent-config.js";
import { env } from "../../config/env.js";

export const SESSION_IDLE_HOURS_DEFAULT = 6;

/**
 * [2026-11-15 08:17 PM Johnny Chu - Chu Hoàng Anh] owner 15/11: session end / resume rules are OFF until they are redesigned —
 * env SESSION_ROLLOVER (default false). Off ⇒ no idle new session (no notice), no "phiên mới" command path, no previous-session compact read.
 */
export function sessionRolloverOn(): boolean {
  return env.SESSION_ROLLOVER === true;
}
export type SessionSignal = "command" | "idle" | "new_job" | "job_closed";

/**
 * the hours of idle that open a new session — [2026-10-21 11:35 PM Johnny Chu - Chu Hoàng Anh] S127-B18b: agent-config@1 `memory.session_idle_hours`
 * (the number's override > cell > env SESSION_IDLE_HOURS > 6, clamped to 1–48)
 */
export function sessionIdleHours(accountId: string | null = null): number {
  return limitOf("SESSION_IDLE_HOURS", accountId);
}

/** pure: is this message after an idle gap long enough to open a new session? `lastAt` = the newest stored message BEFORE this one (either side) */
export function isIdleGap(lastAt: string | null, nowMs: number, idleHours: number): boolean {
  if (!lastAt) return false; // a first message ever is not a "come back"
  const t = Date.parse(lastAt);
  return Number.isFinite(t) && nowMs - t >= idleHours * 3_600_000;
}

/** the newest stored message of the thread (the current batch is written to history only after the turn), or null; a session boundary counts as "already new" */
export async function lastMessageOf(accountId: string, threadId: string): Promise<{ at: string; boundary: boolean } | null> {
  const r = await getDb().get<{ created_at: string; content: string }>("SELECT created_at, content FROM messages WHERE account_id = ? AND thread_id = ? ORDER BY id DESC LIMIT 1", [accountId, threadId]);
  return r ? { at: r.created_at, boundary: r.content === SESSION_BOUNDARY } : null;
}

/** Q127-11 (option 1): the ONE line put in front of the reply — written by code, never by the model (R-ASK-SUGGEST AS-7) */
export function idleNotice(hours: number, lastJobRef: string | null): string {
  return `(Đã hơn ${hours} giờ từ lần trước — em mở phiên mới${lastJobRef ? `; việc cũ em vẫn nhớ ở sổ: ${lastJobRef}` : ""}.)`;
}

/** the newest background job of this chat in the last 7 days, as a short reference (`JB-…` when the site gave one, else «its goal»; null when it has neither) */
export async function lastJobRefOf(tenantId: number, accountId: string, threadId: string, nowMs = Date.now()): Promise<string | null> {
  const since = new Date(nowMs - 7 * 86_400_000).toISOString();
  const rows = await getDb().all<{ job_id: string; contract_json: string }>("SELECT job_id, contract_json FROM assistant_jobs WHERE tenant_id = ? AND skill_id LIKE 'plan:%' AND created_at > ? ORDER BY created_at DESC LIMIT 20", [tenantId, since]);
  for (const r of rows) {
    try {
      const c = JSON.parse(r.contract_json) as { origin?: { account_id?: string }; inputs?: { thread_id?: string; journal_ref?: string; plan?: { goal?: string } } };
      // [2026-10-23 07:49 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-OR7 (owner test 19:38) — the owner never reads a cell job id ("job_mvjpnv2sc017081729a9"): the JB- code, else the job's goal in words
      const goal = String(c.inputs?.plan?.goal ?? "").replace(/(?:\+?84|0)(?:[\s.-]?\d){8,10}/g, "***").replace(/\s+/g, " ").trim().slice(0, 60);
      if (String(c.origin?.account_id ?? "") === accountId && String(c.inputs?.thread_id ?? "") === threadId) return c.inputs?.journal_ref ?? (goal ? `«${goal}»` : null);
    } catch {
      /* unreadable contract: skip */
    }
  }
  return null;
}
