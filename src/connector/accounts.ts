// [2026-11-26 09:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-12 (K4) — phiên Zalo của máy kết nối gọn: đăng nhập (cookie đã lưu / QR), nghe tin, đổi tin thành bizcity_touch@1.
// KHÔNG đi incoming-message-router (router đó chạy lượt agent). Tin vào chỉ: parse ⇒ touch ⇒ outbox ⇒ Cake. Tin vọng của chính lệnh Cake (origin "cake") không phát lại.
import type { API } from "zca-js";
import { createAccount, getAccount, listEnabledAccounts, setAccountStatus, type AccountConfig } from "../config/account-store.js";
import { buildBizcityTouch } from "../hub-sink/bizcity-touch.js";
import { takeOutboundOrigin } from "../hub-sink/outbound-origin-registry.js";
import { createLogger } from "../shared/logger.js";
import { loginWithQRForWeb, loginWithStoredCredentials } from "../zalo/zalo-client.js";
import { startListener } from "../zalo/zalo-listener.js";
import { parseIncomingMessage } from "../zalo/zalo-message-parser.js";
import { recordSelfEcho } from "../zalo/self-echo-registry.js";
import { CONNECTOR_TENANT, queueTouch } from "./cake-sink.js";

const log = createLogger("connector-accounts");
type Running = { config: AccountConfig; api: API; selfId: string; stop: () => void };
const running = new Map<string, Running>();

export const runningApi = (accountId: string): API | undefined => running.get(accountId)?.api;
export const listRunning = () => [...running.values()].map((r) => ({ id: r.config.id, label: r.config.label, zaloUid: r.selfId }));

/** Một tin thô từ listener ⇒ touch (khách ⇒ message.received; chủ gõ trên máy ⇒ message.sent; tin của lệnh Cake ⇒ bỏ). */
export async function onRawMessage(config: AccountConfig, selfId: string, raw: unknown): Promise<void> {
  const msg = parseIncomingMessage(config.id, selfId, raw);
  if (!msg.threadId) return;
  if (msg.isSelf) {
    if (msg.msgId && msg.cliMsgId) recordSelfEcho(config.id, msg.msgId, msg.cliMsgId); // nguồn cliMsgId duy nhất cho thu hồi
    if (takeOutboundOrigin(config.id, msg.msgId) === "cake") return;
  }
  await queueTouch(config.id, buildBizcityTouch({ ...config, zaloUid: config.zaloUid || selfId }, msg, msg.isSelf ? "native_zalo" : "customer"));
}

export async function attach(config: AccountConfig, api: API): Promise<void> {
  running.get(config.id)?.stop();
  const selfId = String(api.getOwnId());
  const stop = startListener(config.id, api, (raw) => onRawMessage(config, selfId, raw).catch((err) => log.warn({ accountId: config.id, err: String(err) }, "Không đổi được tin thành touch")));
  running.set(config.id, { config, api, selfId, stop });
  await setAccountStatus(config.id, "connected", selfId);
  log.info({ accountId: config.id }, "Số Zalo sẵn sàng (máy kết nối)");
}

export async function startAll(): Promise<void> {
  for (const a of (await listEnabledAccounts()).filter((x) => x.platform !== "facebook_personal")) {
    try { await attach(a, await loginWithStoredCredentials(a.id)); } catch (err) {
      await setAccountStatus(a.id, "expired").catch(() => undefined);
      log.warn({ accountId: a.id, err: String(err) }, "Không đăng nhập lại được bằng phiên đã lưu - cần quét QR");
    }
  }
}
export const stopAll = () => { for (const r of running.values()) r.stop(); running.clear(); };

export async function addAccount(label: string, platform: "zalo_personal" | "facebook_personal" = "zalo_personal"): Promise<AccountConfig> {
  return createAccount({ id: `${Date.now()}${Math.floor(Math.random() * 900 + 100)}`, label: label.slice(0, 120) || (platform === "facebook_personal" ? "Facebook" : "Zalo"), tenantId: CONNECTOR_TENANT, platform });
}

// ── QR: một phiên / số, hết hạn 3 phút (cùng nhịp qr-login-manager của cell, viết gọn để không kéo account-manager) ──
type Qr = { status: "starting" | "waiting_scan" | "scanned" | "success" | "declined" | "expired" | "error"; qr?: string; error?: string; at: number };
const qrs = new Map<string, Qr>();
export function startQr(accountId: string, login = loginWithQRForWeb): Qr {
  const cur = qrs.get(accountId);
  if (cur && ["starting", "waiting_scan", "scanned"].includes(cur.status) && Date.now() - cur.at < 180_000) return cur;
  running.get(accountId)?.stop();
  const s: Qr = { status: "starting", at: Date.now() };
  qrs.set(accountId, s);
  void login(accountId, (e) => {
    if (e.type === "qr") Object.assign(s, { status: "waiting_scan", qr: e.qrBase64 });
    else if (e.type === "scanned") s.status = "scanned";
    else if (e.type === "declined") s.status = "declined";
    else if (e.type === "expired") s.status = "expired";
  }).then(async (api) => {
    const config = await getAccount(accountId);
    if (config) await attach(config, api);
    s.status = "success";
  }).catch((err) => { if (!["declined", "expired"].includes(s.status)) Object.assign(s, { status: "error", error: String(err).slice(0, 200) }); });
  return s;
}
export const qrStatus = (accountId: string) => {
  const s = qrs.get(accountId);
  if (!s) return { status: "idle" as const };
  return { status: s.status, ...(s.qr ? { qrDataUri: s.qr.startsWith("data:") ? s.qr : `data:image/png;base64,${s.qr}` } : {}), ...(s.error ? { error: s.error } : {}) };
};
