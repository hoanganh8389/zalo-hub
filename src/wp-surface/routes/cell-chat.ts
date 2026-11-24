// @axis twin-agent-axis@1 surface twinchat
// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
import fs from "node:fs";
import { Readable } from "node:stream";
import { Hono } from "hono";
import { dispositionOf, getCellChatMedia, MEDIA_FILE_MAX_BYTES, MEDIA_ID_RE, MEDIA_TTL_MS, parseByteRange, splitFileMarkers } from "../../agent/cell-chat/cell-chat-media-store.js";
import { resolveMirror } from "../../agent/cell-chat/cell-chat-role.js";
import { quickCreateBuiltins } from "../../agent/cell-chat/quick-create.js";
import { listPacks } from "../../brain-core/packs/store.js";
import { getRecentMessages, type StoredMessage } from "../../conversation/history-store.js";
import { getSkillPlan } from "../../skills/skill-plan-store.js";
import { standingHeld } from "../guru-context-client.js";
import { fail } from "../errors.js";
import { accountOfTenant, notFoundAccount, type WpEnv } from "../middleware.js";

/**
 * [2026-10-12 11:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B8/B12 (cell-chat@1 §3, §7) — what the site asks the cell about Cell Chat
 * (Hub → cell only: `/wp/*` is loopback + Bearer cell secret + X-BizCity-Key-Id).
 *   GET /wp/cell-chat/capabilities                         ⇒ the site shows the chip only when this answers `cell_chat:1`
 *   GET /wp/cell-chat/history?account_id=&user_hash=&limit ⇒ the shared thread, newest 30, with `via` Zalo / Web and `files[]` (S105-B12)
 *   GET /wp/cell-chat/skills?account_id=&names=a,b         ⇒ the skills pack this cell holds + the compiled plan of each named skill (S105-K1)
 *   GET /wp/cell-chat/media/<id>?account_id=&user_hash=    ⇒ a file the turn made (v2, S105-M1): bytes, Range, owner checked
 * Nothing here returns a hash, a UID or a phone number.
 */
export const CELL_CHAT_CONTRACT = "cell-chat@1";

const clampLimit = (raw: string | undefined, d = 30): number => Math.min(60, Math.max(1, Number(raw) || d));

export type HistoryFile = { media_id: string; name: string; mime: string; bytes: number; kind: "image" | "audio" | "video" | "file"; expired: boolean };
export type HistoryItem = { role: "user" | "assistant"; text: string; via: "zalo" | "cell_chat"; at: string; files?: HistoryFile[] };

const kindOfMime = (m: string): HistoryFile["kind"] => (m.startsWith("image/") ? "image" : m.startsWith("audio/") ? "audio" : m.startsWith("video/") ? "video" : "file");

/**
 * history rows → what the browser shows: role, text, via, time, files (pure; the sender id never leaves).
 * A `[[cell-file:…]]` marker row (cell-chat@1 §7) becomes the `files[]` of an item; `isExpired` says whether the file is still on the cell.
 */
export function historyItems(rows: readonly StoredMessage[], isExpired: (mediaId: string) => boolean = () => false): HistoryItem[] {
  const out: HistoryItem[] = [];
  for (const r of rows) {
    const { text, files } = r.role === "assistant" ? splitFileMarkers(r.content) : { text: r.content.trim(), files: [] };
    if (!text && files.length === 0) continue;
    out.push({
      role: r.role,
      text,
      via: r.origin === "cell_chat" ? "cell_chat" : "zalo",
      at: r.createdAt ?? "",
      ...(files.length ? { files: files.slice(0, 10).map((f) => ({ media_id: f.mediaId, name: f.name, mime: f.mime, bytes: f.bytes, kind: kindOfMime(f.mime), expired: isExpired(f.mediaId) })) } : {}),
    });
  }
  return out;
}

export const cellChatRoutes = new Hono<WpEnv>()
  // [2026-10-13 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.106 S106-B5 — + `sessions:1` (a TwinChat session gets its own thread) and, with `account_id`, `builtins` (the quick-create buttons that number can run)
  .get("/cell-chat/capabilities", async (c) => {
    const base = { ok: true, cell_chat: 1, contract: CELL_CHAT_CONTRACT, media: "link", media_max_bytes: MEDIA_FILE_MAX_BYTES, media_ttl_s: Math.round(MEDIA_TTL_MS / 1000), sessions: 1, prefer_tool: 1 };
    const accountId = (c.req.query("account_id") ?? "").trim();
    if (!accountId) return c.json(base);
    const acc = await accountOfTenant(c, accountId);
    return c.json(acc ? { ...base, builtins: quickCreateBuiltins(acc) } : base);
  })
  .get("/cell-chat/history", async (c) => {
    const accountId = (c.req.query("account_id") ?? "").trim();
    const userHash = (c.req.query("user_hash") ?? "").trim();
    if (!accountId || !userHash) return fail(c, 400, "invalid_param", "Thiếu account_id hoặc user_hash", "Gửi account_id của số và user_hash của người đang hỏi.");
    const acc = await accountOfTenant(c, accountId);
    if (!acc) return notFoundAccount(c);
    // PHASE-0.106 S106-B2: `session_id` ⇒ the thread of that TwinChat session (absent / main session ⇒ the main thread, as in 0.105)
    const r = resolveMirror(acc, userHash, (c.req.query("session_id") ?? "").trim() || undefined);
    if (!r.ok) return fail(c, 403, r.code, r.message, r.hint);
    const keyId = c.get("tenant").keyId;
    const rows = await getRecentMessages(acc.id, r.threadId, clampLimit(c.req.query("limit")));
    return c.json({ ok: true, thread: r.thread, linked: r.linked, items: historyItems(rows, (id) => getCellChatMedia(keyId, id).status !== "ok") });
  })
  .get("/cell-chat/media/:id", async (c) => {
    const id = c.req.param("id");
    const accountId = (c.req.query("account_id") ?? "").trim();
    const userHash = (c.req.query("user_hash") ?? "").trim();
    if (!MEDIA_ID_RE.test(id) || !accountId || !userHash) return fail(c, 400, "invalid_param", "Thiếu hoặc sai media_id / account_id / user_hash", "Gửi mã tệp cm_…, account_id của số và user_hash của người hỏi.");
    const acc = await accountOfTenant(c, accountId);
    if (!acc) return notFoundAccount(c);
    const r = resolveMirror(acc, userHash);
    if (!r.ok) return fail(c, 403, r.code, r.message, r.hint);
    const found = getCellChatMedia(c.get("tenant").keyId, id);
    if (found.status === "expired") return fail(c, 404, "media_expired", "Tệp đã hết hạn", "Tệp chỉ được giữ 7 ngày — nhờ trợ lý tạo lại.");
    if (found.status !== "ok") return fail(c, 404, "media_not_found", "Không có tệp này", "Kiểm tra mã tệp.");
    // the file belongs to the number it was made on (the owner check above already proved the caller owns / staffs THAT number)
    if (found.meta.accountId !== acc.id) return fail(c, 403, "not_owner", "Tệp này không thuộc số này", "Mở lại Cell Chat của đúng số.");
    const size = found.meta.bytes;
    const range = parseByteRange(c.req.header("range"), size);
    const base: Record<string, string> = {
      "Content-Type": found.meta.mime,
      "Accept-Ranges": "bytes",
      "Content-Disposition": dispositionOf(found.meta.mime, found.meta.name),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=3600",
    };
    if (range === "invalid") return new Response(null, { status: 416, headers: { ...base, "Content-Range": `bytes */${size}` } });
    const [start, end, status] = range ? [range.start, range.end, 206] : [0, Math.max(0, size - 1), 200];
    const body = size === 0 ? null : (Readable.toWeb(fs.createReadStream(found.file, { start, end })) as unknown as ReadableStream);
    return new Response(body, {
      status,
      headers: { ...base, "Content-Length": String(size === 0 ? 0 : end - start + 1), ...(range ? { "Content-Range": `bytes ${start}-${end}/${size}` } : {}) },
    });
  })
  .get("/cell-chat/skills", async (c) => {
    const accountId = (c.req.query("account_id") ?? "").trim();
    if (!accountId) return fail(c, 400, "invalid_param", "Thiếu account_id", "Gửi account_id của số.");
    const acc = await accountOfTenant(c, accountId);
    if (!acc) return notFoundAccount(c);
    const keyId = c.get("tenant").keyId;
    const pack = (await listPacks(keyId, acc.id)).find((p) => p.kind === "skills") ?? null;
    const names = (c.req.query("names") ?? "").split(",").map((n) => n.trim()).filter((n) => /^[a-z0-9][a-z0-9-]{1,62}$/.test(n)).slice(0, 30);
    const plans = [];
    for (const name of names) {
      const row = await getSkillPlan(keyId, name).catch(() => null);
      if (row) plans.push({ name, body_hash: row.bodyHash, compiled_at: row.compiledAt ?? null, status: row.status });
    }
    return c.json({
      ok: true,
      pack: pack ? { version: pack.version, as_of: pack.asOf, stale: pack.stale, synced_at: pack.syncedAt } : null,
      plans,
      standing: standingHeld(keyId, acc.id), // [2026-11-23 09:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K10 — the "always · everyone" skills this number holds (names + versions, never text)
    });
  });
