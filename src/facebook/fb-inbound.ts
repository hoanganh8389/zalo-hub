// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z5 — đường tin Facebook vào: sự kiện bridge ⇒ parser ⇒ chống trùng (fb_inbound_seen)
// ⇒ chỉ tenant khai nhận Facebook (D017-5) ⇒ outbox `inbound_forward` (cùng hàng chờ, cùng retry với Zalo). P1 không chạy agent (D017-7).
// @axis twin-agent-axis@1 seam fb-inbound
import { getAccount } from "../config/account-store.js";
import { env } from "../config/env.js";
import { getDb, nowIso } from "../db/index.js";
import { emitHubEvent } from "../hub-sink/hub-sink.js";
import { hashIdentifier } from "../hub-sink/hub-client.js";
import { takeOutboundOrigin, whenOwnSendsSettle } from "../hub-sink/outbound-origin-registry.js";
import { rememberFbThread } from "./fb-threads.js";
import { createLogger } from "../shared/logger.js";
import { tenantAcceptsPlatform, tenantTargetsCake } from "../tenant/tenant-store.js";
import { buildFbTouch } from "../hub-sink/bizcity-touch.js"; // [2026-11-26 06:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-11
import { tenantIdOf } from "../tenant/tenant-registry.js";
import { buildFbInboundForward } from "./fb-message-parser.js";
import type { FbBridgeEvent } from "./fb-rpc-process.js";

const log = createLogger("fb-inbound");
const GIU_NGAY = 7;
let lanDonCuoi = 0;

export type FbInboundOutcome = "forwarded" | "duplicate" | "skipped" | "not_accepted" | "no_account";

/** true = lần đầu thấy tin này. Bridge nối lại phát lại tin cũ ⇒ false (S5). */
export async function claimFbInbound(tenantId: number, accountId: string, messageId: string): Promise<boolean> {
  const db = getDb();
  const sql = db.dialect === "sqlite"
    ? "INSERT OR IGNORE INTO fb_inbound_seen (tenant_id, account_id, external_message_id, seen_at) VALUES (?, ?, ?, ?)"
    : "INSERT IGNORE INTO fb_inbound_seen (tenant_id, account_id, external_message_id, seen_at) VALUES (?, ?, ?, ?)";
  const r = await db.run(sql, [tenantId, accountId, messageId.slice(0, 191), nowIso()]);
  return r.changes > 0;
}

async function donCu(): Promise<void> {
  if (Date.now() - lanDonCuoi < 3_600_000) return;
  lanDonCuoi = Date.now();
  const truoc = new Date(Date.now() - GIU_NGAY * 86_400_000).toISOString();
  await getDb().run("DELETE FROM fb_inbound_seen WHERE seen_at < ?", [truoc]).catch(() => undefined);
}

export async function handleFbInbound(accountId: string, e: FbBridgeEvent): Promise<FbInboundOutcome> {
  const acc = await getAccount(accountId);
  if (!acc || acc.platform !== "facebook_personal") return "no_account";
  const ev = buildFbInboundForward({ id: acc.id, label: acc.label, fbUid: acc.fbUid }, e, env.CELL_ID, "");
  if (!ev) return "skipped";
  const tenantId = tenantIdOf(accountId);
  // [2026-11-26 06:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-11 — hai đích độc lập: site WP chỉ khi khai nhận FB (D017-5); Open CRM khi tenant bật `cake` (Cake hiểu facebook_personal)
  const toWp = await tenantAcceptsPlatform(tenantId, "facebook_personal");
  const toCake = await tenantTargetsCake(tenantId).catch(() => false);
  if (!toWp && !toCake) {
    // Site cũ không biết `platform` sẽ ghi tin Facebook vào hộp thư Zalo ⇒ giữ lại, không phát (D017-5)
    log.warn({ accountId }, "Tenant chưa khai nhận Facebook cá nhân - không phát tin");
    return "not_accepted";
  }
  if (!(await claimFbInbound(tenantId, accountId, ev.message_id))) return "duplicate";
  // Z6: nhớ thread E2EE hay thường để tin ra chọn đúng đường gửi
  const chatJid = String((e.data as { chatJid?: string } | undefined)?.chatJid ?? "");
  await rememberFbThread(tenantId, accountId, ev.thread_id, ev.e2ee === true, chatJid).catch(() => undefined);
  let fromCake = false;
  if (ev.is_self === 1) {
    // Tin nhân viên gửi từ Open CRM vọng về: đợi lần gửi xong để biết msgId của mình ⇒ origin crm (không phải chủ gõ trên điện thoại)
    await whenOwnSendsSettle(accountId, ev.thread_id);
    const o = takeOutboundOrigin(accountId, ev.message_id);
    if (o === "crm" || o === "cake") ev.origin = "crm";
    fromCake = o === "cake"; // [2026-11-26 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-7 — tin của chính lệnh Cake: không phát lại sang Cake (D018-4)
  }
  ev.trace_id = hashIdentifier(`${accountId}:${ev.message_id}`);
  if (toWp) await emitHubEvent(accountId, ev);
  if (toCake && !fromCake) {
    try {
      await emitHubEvent(accountId, { event: "bizcity_touch", ...buildFbTouch({ id: acc.id, label: acc.label, fbUid: acc.fbUid }, ev) });
    } catch (err) {
      log.warn({ accountId, err: err instanceof Error ? err.message : String(err) }, "Không dựng được bizcity_touch Facebook - bỏ qua");
    }
  }
  void donCu();
  return "forwarded";
}
