// @axis twin-agent-axis@1 surface zalo_personal
// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-13 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.106 S106-B4 (Q106-5, default: owner/staff turns only) — files a Zalo turn made also reach "Tệp đã tạo".
import { basename } from "node:path";
import type { API } from "zca-js";
import { isToolTempFile } from "../../shared/temp-file-store.js";
import { mimeOfName } from "./cell-chat-api.js";
import { saveCellChatMedia } from "./cell-chat-media-store.js";
import { toCellOutput, type CellOutput } from "./cell-output.js";
import { versionStoreFor } from "../../file-versions/version-record.js";
import { versionNote } from "../../file-versions/version-text.js";
import { botTimeZone } from "../../config/runtime-tuning-settings.js";
import { bindGeneratedSource } from "../../brain-api/generated-source.js";

/**
 * Every media / file builtin ends in `zaloOf(ctx).sendMessage({msg, attachments:[path]}, threadId, type)` on a temp file it deletes right after.
 * For an OWNER or STAFF turn the Zalo handle is wrapped by this: before the real send, each attachment the tool BUILT (a file under the temp store - not a
 * `send_file` forward) is copied into the 7-day media store and described as `cell-output@1`; the turn-complete then lists it on the site.
 *
 * Safe by construction: it never changes what is sent, never throws (a failed copy is dropped), and it is not used for customer turns (their files can hold
 * other people's data and are not the owner's to list).
 */
export function recordingZaloApi(
  api: API,
  ctx: { tenantId: number; accountId: string; ownerHash: string; sessionId: string; traceId: string },
  out: CellOutput[],
  save: typeof saveCellChatMedia = saveCellChatMedia,
): API {
  const send = api.sendMessage.bind(api) as (...a: unknown[]) => Promise<unknown>;
  const wrapped = (async (...args: unknown[]) => {
    const msg = args[0] as { attachments?: unknown } | undefined;
    const list = Array.isArray(msg?.attachments) ? (msg!.attachments as unknown[]).filter((p): p is string => typeof p === "string" && isToolTempFile(p)) : [];
    for (const p of list) {
      try {
        const name = basename(p).replace(/^[0-9a-f]{12}-/, "");
        const mime = mimeOfName(name);
        const saved = await save({ tenantId: ctx.tenantId, accountId: ctx.accountId, ownerHash: ctx.ownerHash, name, mime, sourcePath: p });
        const rec = toCellOutput({ mediaId: saved.mediaId, name, mime, bytes: saved.bytes, expiresAt: saved.expiresAt }, { traceId: ctx.traceId, sessionId: ctx.sessionId, via: "zalo" });
        // [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] doc 82 §13 FV-7 — file đã có phiên bản (ghi trước khi gửi) ⇒ dòng sổ web mang số bản + ghi chú đã sửa gì
        const hit = versionStoreFor(ctx.accountId).byName(name);
        if (hit) rec.version = { family: hit.family.family, v: hit.entry.v, parent_v: hit.entry.parent_v, at: hit.entry.at, note: versionNote(hit.entry, botTimeZone()), ...(hit.family.group ? { group: { gid: hit.family.group.gid, ref: hit.family.group.ref } } : {}) }; // [2026-10-19 11:43 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W4
        out.push(rec);
        // [2026-10-25 Johnny Chu - Chu Hoàng Anh] PHASE-0.134 D134-14 — the readable copy of a file the tool built waits for its journal row (TL-)
        bindGeneratedSource({ tenantId: ctx.tenantId, accountId: ctx.accountId, ownerHash: ctx.ownerHash }, name, rec.output_id);
      } catch {
        /* too large / unreadable: the person still got the file on Zalo */
      }
    }
    return send(...args);
  }) as unknown as API["sendMessage"];
  return new Proxy(api, {
    get(target, prop, receiver) {
      if (prop === "sendMessage") return wrapped;
      return Reflect.get(target, prop, receiver);
    },
  });
}

/** The session id a Zalo turn's files are filed under on the site (not a TwinChat session: it never shows in the Sessions list). */
export const zaloSessionId = (accountId: string): string => `zalo1_${accountId}`.slice(0, 64);
