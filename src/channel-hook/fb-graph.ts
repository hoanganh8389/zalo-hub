// @axis twin-agent-axis@1 surface channel
import { env } from "../config/env.js";

/**
 * PHASE-0.109 S109-B10 — the cell calls Meta's Graph API itself (D-OB-8c: 100% of external APIs go through the cell).
 * One fetch seam (tests never touch the network), one error classifier, one splitter. The page token is passed in per call and
 * is never logged, returned, or placed in a thrown message.
 */
// [2026-10-14 07:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B10

export type GraphError = { code: number; subcode: number; message: string; kind: "window_closed" | "token" | "permission" | "rate" | "recipient" | "network" | "other" };
export type GraphResult = { ok: true; data: Record<string, unknown> } | { ok: false; error: GraphError };
export type GraphFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ status: number; text: () => Promise<string> }>;

export const MESSENGER_TEXT_MAX = 1900; // Messenger refuses > 2000 chars; keep a margin

const realFetch: GraphFetch = (url, init) => fetch(url, init);
let seam: GraphFetch = realFetch;

/** tests only */
export function bizcitySetGraphFetch(f: GraphFetch | null): void {
  seam = f ?? realFetch;
}

/** Meta error -> what the cell should DO about it (22 §6) */
export function bizcityClassifyGraphError(code: number, subcode: number): GraphError["kind"] {
  if (code === 10 && subcode === 2018278) return "window_closed"; // outside the 24 h window
  if (code === 10 || subcode === 2018278) return "window_closed";
  if (code === 190 || subcode === 460 || subcode === 463 || subcode === 467) return "token"; // expired / invalidated token
  if (code === 200 || code === 230 || code === 299 || code === 368) return "permission";
  if (code === 4 || code === 17 || code === 32 || code === 613) return "rate";
  if (code === 551 || code === 100) return "recipient"; // user unavailable / bad recipient id
  return "other";
}

async function call(method: string, path: string, token: string, body: unknown, timeoutMs: number): Promise<GraphResult> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const url = `https://graph.facebook.com/${env.FB_GRAPH_VERSION}${path}`;
    const res = await seam(url, {
      method,
      // token in the Authorization header, not the URL: URLs end up in proxy and error logs
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: ctl.signal,
    });
    let data: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(await res.text());
      if (parsed && typeof parsed === "object") data = parsed as Record<string, unknown>;
    } catch {
      /* non-JSON body: handled by status below */
    }
    if (res.status >= 400 || data.error) {
      const e = (data.error && typeof data.error === "object" ? data.error : {}) as Record<string, unknown>;
      const code = Number(e.code) || 0;
      const subcode = Number(e.error_subcode) || 0;
      return { ok: false, error: { code, subcode, message: typeof e.message === "string" ? e.message.slice(0, 200) : `HTTP ${res.status}`, kind: bizcityClassifyGraphError(code, subcode) } };
    }
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: { code: 0, subcode: 0, message: err instanceof Error && err.name === "AbortError" ? "timeout" : "network", kind: "network" } };
  } finally {
    clearTimeout(timer);
  }
}

/** `typing_on` / `mark_seen` / `typing_off` - best effort, short timeout, never throws */
export function bizcitySendAction(token: string, psid: string, action: "typing_on" | "typing_off" | "mark_seen"): Promise<GraphResult> {
  return call("POST", "/me/messages", token, { recipient: { id: psid }, sender_action: action }, 3000);
}

/** One text message in the 24 h window (`messaging_type: RESPONSE`) */
export function bizcitySendText(token: string, psid: string, text: string): Promise<GraphResult> {
  return call("POST", "/me/messages", token, { recipient: { id: psid }, messaging_type: "RESPONSE", message: { text } }, 20_000);
}

/** Token check for the setup preflight: `/me?fields=id` returns the page id the token belongs to */
export function bizcityGraphWhoAmI(token: string): Promise<GraphResult> {
  return call("GET", "/me?fields=id", token, undefined, 8000);
}

/**
 * Customer's public name (best effort) - `/{psid}?fields=first_name,last_name` (then `name`). [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-LC2: which field Meta returns for a PSID depends on the permissions of the app
 * (unverified), so ask for all three and take the first that exists; `reason` says why there is no name (the selfcheck / trace shows it).
 */
export async function bizcityGraphProfile(token: string, psid: string): Promise<{ name: string; reason?: string }> {
  // [2026-10-15 Johnny Chu - Chu Hoàng Anh] prod 2026-10-15: asking for all three fields at once got graph_100 (Graph rejects the WHOLE request when one field does not exist on the node). Ask for the
  // documented User Profile fields first; only if Meta refuses, try `name` alone (what the cell asked before). Two calls happen only on failure, and the 6 h negative cache stops repeats.
  let r = await call("GET", `/${encodeURIComponent(psid)}?fields=first_name,last_name`, token, undefined, 2500);
  if (!r.ok && r.error.code === 100) r = await call("GET", `/${encodeURIComponent(psid)}?fields=name`, token, undefined, 2500);
  if (!r.ok) return { name: "", reason: `graph_${r.error.code}` };
  const d = r.data as { first_name?: unknown; last_name?: unknown; name?: unknown };
  const joined = [d.last_name, d.first_name].filter((x): x is string => typeof x === "string" && x.trim() !== "").join(" ");
  const name = (typeof d.name === "string" && d.name.trim() ? d.name : joined).trim().slice(0, 120);
  return name ? { name } : { name: "", reason: "no_name_field" };
}

export async function bizcityGraphProfileName(token: string, psid: string): Promise<string> {
  return (await bizcityGraphProfile(token, psid)).name;
}

/**
 * Split an answer into Messenger-sized parts at paragraph, then sentence, then word boundaries - never mid-word unless a single
 * word is longer than the limit. Empty parts are dropped, order is kept.
 */
export function bizcitySplitMessengerText(text: string, max = MESSENGER_TEXT_MAX): string[] {
  const clean = text.replace(/\r\n/g, "\n").trim();
  if (!clean) return [];
  if (clean.length <= max) return [clean];
  const parts: string[] = [];
  let rest = clean;
  while (rest.length > max) {
    const window = rest.slice(0, max);
    let cut = window.lastIndexOf("\n\n");
    if (cut < max * 0.4) cut = window.lastIndexOf("\n");
    if (cut < max * 0.4) cut = Math.max(window.lastIndexOf(". "), window.lastIndexOf("! "), window.lastIndexOf("? ")) + 1;
    if (cut < max * 0.4) cut = window.lastIndexOf(" ");
    if (cut <= 0) cut = max;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts.filter(Boolean);
}

/* ---------------- product cards (S70-2) ---------------- */
// [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-2 — cards for a Messenger customer: generic template → single image → text. Limits of Meta (10 elements,
// title ≤ 80, 3 buttons, which image formats) are from memory of the Send API docs and are NOT verified against a live page: the fallbacks exist for that reason.

export type ChannelCard = { ref: string; title: string; subtitle: string; imageUrl: string; link: string };

export const MESSENGER_CARD_MAX = 3;

/** [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-3 — payload of the card's "Đặt hàng" button; the webhook parser turns it back into a customer message (fb-webhook-parse.ts). Title is display text only, never an instruction */
export const ORDER_POSTBACK_PREFIX = "BZC_ORDER|";
export function bizcityOrderPostbackPayload(c: Pick<ChannelCard, "ref" | "title">): string {
  return `${ORDER_POSTBACK_PREFIX}${c.ref}|${c.title.replace(/[|\r\n]/g, " ").trim().slice(0, 60)}`;
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const isHttps = (u: string): boolean => /^https:\/\/[^\s]+$/i.test(u);

/** Generic-template carousel body (pure, tested) */
export function bizcityCardTemplateBody(psid: string, cards: readonly ChannelCard[]): Record<string, unknown> {
  const elements = cards.slice(0, MESSENGER_CARD_MAX).map((c) => ({
    title: clip(c.title.trim() || "Sản phẩm", 80),
    ...(c.subtitle.trim() ? { subtitle: clip(c.subtitle.trim(), 80) } : {}),
    ...(isHttps(c.imageUrl) ? { image_url: c.imageUrl } : {}),
    ...(isHttps(c.link) ? { default_action: { type: "web_url", url: c.link } } : {}),
    // Meta allows up to 3 buttons: "Xem sản phẩm" (link) + "Đặt hàng" (postback → the customer's own words in the next turn)
    buttons: [...(isHttps(c.link) ? [{ type: "web_url", url: c.link, title: "Xem sản phẩm" }] : []), { type: "postback", title: "Đặt hàng", payload: bizcityOrderPostbackPayload(c) }],
  }));
  return { recipient: { id: psid }, messaging_type: "RESPONSE", message: { attachment: { type: "template", payload: { template_type: "generic", elements } } } };
}

export type CardSendResult = { sent: number; via: "template" | "image" | "text" | "none"; failed?: GraphError; mids: string[] };

const cardLine = (c: ChannelCard): string => [c.title, c.subtitle, c.link].filter((x) => x.trim() !== "").join("\n");

/**
 * Sends up to 3 cards after the text answer. Order of attempts: one generic template for all; if Meta refuses it, one image per card (with the text line
 * after it); if images are refused, the text line only. A window / token / rate error stops everything (nothing else will work either).
 */
export async function bizcitySendCards(token: string, psid: string, cards: readonly ChannelCard[]): Promise<CardSendResult> {
  const all = cards.slice(0, MESSENGER_CARD_MAX);
  const out: CardSendResult = { sent: 0, via: "none", mids: [] };
  if (all.length === 0) return out;
  // [2026-10-28 10:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 golden G — Kho photos (ref media:n) go as pictures alone, never as a product carousel / text line
  const photos = all.filter((c) => c.ref.startsWith("media:") && isHttps(c.imageUrl));
  const list = all.filter((c) => !c.ref.startsWith("media:"));
  const hard0 = (e: GraphError): boolean => e.kind === "window_closed" || e.kind === "token" || e.kind === "permission" || e.kind === "rate";
  for (const c of photos) {
    const im = await call("POST", "/me/messages", token, { recipient: { id: psid }, messaging_type: "RESPONSE", message: { attachment: { type: "image", payload: { url: c.imageUrl, is_reusable: true } } } }, 20_000);
    if (im.ok) {
      out.sent++;
      out.via = "image";
      out.mids.push(typeof im.data.message_id === "string" ? im.data.message_id : "");
    } else if (hard0(im.error)) return { ...out, failed: im.error };
  }
  if (list.length === 0) return out;
  const hard = (e: GraphError): boolean => e.kind === "window_closed" || e.kind === "token" || e.kind === "permission" || e.kind === "rate" || (e.kind === "recipient" && e.code !== 100); // code 100 = a bad template / image URL (the classifier calls it "recipient"): the fallback must still run
  const mid = (r: { data: Record<string, unknown> }): string => (typeof r.data.message_id === "string" ? r.data.message_id : "");

  const t = await call("POST", "/me/messages", token, bizcityCardTemplateBody(psid, list), 20_000);
  if (t.ok) return { sent: out.sent + list.length, via: "template", mids: [...out.mids, mid(t)] };
  if (hard(t.error)) return { ...out, failed: t.error };

  for (const c of list) {
    let delivered = false;
    if (isHttps(c.imageUrl)) {
      const im = await call("POST", "/me/messages", token, { recipient: { id: psid }, messaging_type: "RESPONSE", message: { attachment: { type: "image", payload: { url: c.imageUrl, is_reusable: true } } } }, 20_000);
      if (!im.ok && hard(im.error)) return { ...out, failed: im.error };
      if (im.ok) {
        out.via = "image";
        out.mids.push(mid(im));
        delivered = true;
      }
    }
    const tx = await bizcitySendText(token, psid, clip(cardLine(c), MESSENGER_TEXT_MAX));
    if (!tx.ok) return { ...out, sent: out.sent + (delivered ? 1 : 0), failed: tx.error };
    if (!delivered) out.via = out.via === "image" ? "image" : "text";
    out.mids.push(mid(tx));
    out.sent++;
  }
  return out;
}

/* ---------------- order payment (S70-3b) ---------------- */
// [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-3b — everything here comes from the SITE's order.pay_info (never from the model): a text, the VietQR image TTCK shows, a "Thanh toán" button.

export type ChannelPayment = {
  orderId: number;
  number: string;
  total: number;
  currency: string;
  payUrl: string;
  qrImageUrl: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  note: string;
};

const money = (n: number, cur: string): string => (cur.toUpperCase() === "VND" ? `${n.toLocaleString("vi-VN")}đ` : `${n} ${cur}`);

export function bizcityPaymentText(p: ChannelPayment): string {
  const lines = [`Đơn #${p.number} · Tổng ${money(p.total, p.currency)}`];
  if (p.accountNumber) lines.push(`Chuyển khoản: ${[p.bankName, p.accountNumber, p.accountName].filter((x) => x).join(" · ")}`);
  if (p.note) lines.push(`Nội dung chuyển khoản: ${p.note}`);
  lines.push(p.qrImageUrl ? "Quét mã QR bên dưới hoặc bấm nút Thanh toán." : "Bấm nút Thanh toán để xem mã QR.");
  return lines.join("\n");
}

export type PaymentSendResult = { sent: number; qr: boolean; button: boolean; failed?: GraphError };

/** text → QR image → button; a failed image / button does not lose the text (it already carries bank, amount and note); a hard error stops */
export async function bizcitySendPayment(token: string, psid: string, p: ChannelPayment): Promise<PaymentSendResult> {
  const out: PaymentSendResult = { sent: 0, qr: false, button: false };
  const hard = (e: GraphError): boolean => e.kind === "window_closed" || e.kind === "token" || e.kind === "permission" || e.kind === "rate" || (e.kind === "recipient" && e.code !== 100); // code 100 = a bad template / image URL (the classifier calls it "recipient"): the fallback must still run
  const t = await bizcitySendText(token, psid, bizcityPaymentText(p));
  if (!t.ok) return { ...out, failed: t.error };
  out.sent++;
  if (isHttps(p.qrImageUrl)) {
    const im = await call("POST", "/me/messages", token, { recipient: { id: psid }, messaging_type: "RESPONSE", message: { attachment: { type: "image", payload: { url: p.qrImageUrl, is_reusable: false } } } }, 20_000);
    if (im.ok) {
      out.qr = true;
      out.sent++;
    } else if (hard(im.error)) return { ...out, failed: im.error };
  }
  if (isHttps(p.payUrl)) {
    const bt = await call("POST", "/me/messages", token, { recipient: { id: psid }, messaging_type: "RESPONSE", message: { attachment: { type: "template", payload: { template_type: "button", text: clip(`Thanh toán đơn #${p.number}`, 600), buttons: [{ type: "web_url", url: p.payUrl, title: "Thanh toán" }] } } } }, 20_000);
    if (bt.ok) {
      out.button = true;
      out.sent++;
    } else if (hard(bt.error)) return { ...out, failed: bt.error };
  }
  return out;
}
