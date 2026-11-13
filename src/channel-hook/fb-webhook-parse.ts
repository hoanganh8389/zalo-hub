// @axis twin-agent-axis@1 surface channel
import { createHash } from "node:crypto";
import type { ChannelInbound } from "../agent/channel-turn.js";
import { ORDER_POSTBACK_PREFIX } from "./fb-graph.js";

/**
 * PHASE-0.109 S109-B8 — Meta webhook payload -> customer messages, pure. TS port of `BizCity_FB_Channel_Adapter::build_messenger`
 * (plugins/bizcity-facebook-bot/includes/class-fb-channel-adapter.php) extended with image attachments (Q109-4).
 *
 * Only a Messenger CUSTOMER message becomes a turn. Everything else is counted and ignored with a reason (the route still answers
 * 200 so Meta never disables the webhook over an event kind we do not use): echoes, the page itself, read/delivery receipts,
 * postbacks, comments (`feed` - debt N109-1), audio/video/file/location/sticker-only messages.
 */
// [2026-10-14 07:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B8

export const MESSENGER_WINDOW_MS = 24 * 3600_000;

export type FbCustomerMessage = {
  pageId: string;
  psid: string;
  mid: string;
  /** epoch ms of the customer's message (Meta `timestamp`), else receive time */
  at: number;
  text: string;
  imageUrls: string[];
};

export type FbIgnoreReason = "not_page_event" | "echo" | "self" | "no_sender" | "receipt" | "postback" | "unsupported" | "feed_not_enabled" | "empty";

export type FbParsed = { messages: FbCustomerMessage[]; ignored: Record<string, number> };

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const httpsUrl = (v: unknown): string => {
  const s = str(v);
  return /^https:\/\/[^\s]{1,1990}$/.test(s) ? s : "";
};

/**
 * [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-3 — `BZC_ORDER|<ref>|<title>` → "Mình muốn đặt hàng: <title> (mã <ref>)", or null for any other postback. The text is a CUSTOMER message like any typed one
 * (no privilege, no instruction): the Guru then runs its normal order flow. The ref must have the consult-ref shape; the title is shown text only.
 */
export function bizcityOrderFromPostback(pb: Record<string, unknown>): string | null {
  const payload = typeof pb.payload === "string" ? pb.payload : "";
  if (!payload.startsWith(ORDER_POSTBACK_PREFIX)) return null;
  const [ref = "", ...rest] = payload.slice(ORDER_POSTBACK_PREFIX.length).split("|");
  if (!/^[a-z_]{1,20}:[A-Za-z0-9_.-]{1,64}$/.test(ref)) return null;
  const title = rest.join(" ").replace(/s+/g, " ").trim().slice(0, 60);
  return `Mình muốn đặt hàng: ${title || "sản phẩm này"} (mã ${ref})`;
}

export function bizcityParseFbWebhook(payload: unknown, now: number = Date.now()): FbParsed {
  const out: FbParsed = { messages: [], ignored: {} };
  const skip = (r: FbIgnoreReason): void => {
    out.ignored[r] = (out.ignored[r] ?? 0) + 1;
  };
  const root = obj(payload);
  if (root.object !== "page" || !Array.isArray(root.entry)) {
    skip("not_page_event");
    return out;
  }
  for (const entryRaw of root.entry) {
    const entry = obj(entryRaw);
    const pageId = str(entry.id);
    if (!pageId) {
      skip("not_page_event");
      continue;
    }
    if (Array.isArray(entry.changes) && entry.changes.length) skip("feed_not_enabled"); // comments: debt N109-1
    for (const mRaw of Array.isArray(entry.messaging) ? entry.messaging : []) {
      const m = obj(mRaw);
      const psid = str(obj(m.sender).id);
      if (m.delivery || m.read) {
        skip("receipt");
        continue;
      }
      if (m.postback) {
        // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-3: the "Đặt hàng" button of a product card = the customer saying they want to order that product. Any other postback stays ignored.
        const order = bizcityOrderFromPostback(obj(m.postback));
        if (!order || !psid || psid === pageId) {
          skip("postback");
          continue;
        }
        const ts = Number(m.timestamp);
        const at = Number.isFinite(ts) && ts > 0 ? ts : now;
        const mid = str(obj(m.postback).mid) || `fbsim:${pageId}:${psid}:${Math.floor(at / 1000)}`;
        out.messages.push({ pageId, psid, mid, at, text: order, imageUrls: [] });
        continue;
      }
      const msg = obj(m.message);
      if (!m.message) {
        skip("receipt");
        continue;
      }
      if (msg.is_echo) {
        skip("echo");
        continue;
      }
      if (!psid) {
        skip("no_sender");
        continue;
      }
      if (psid === pageId) {
        skip("self");
        continue;
      }
      const text = str(msg.text).trim();
      const images: string[] = [];
      let unsupported = false;
      for (const aRaw of Array.isArray(msg.attachments) ? msg.attachments : []) {
        const a = obj(aRaw);
        const p = obj(a.payload);
        if (a.type === "image" && !p.sticker_id) {
          const u = httpsUrl(p.url);
          if (u && images.length < 4) images.push(u);
        } else {
          unsupported = true;
        }
      }
      if (!text && images.length === 0) {
        skip(unsupported ? "unsupported" : "empty");
        continue;
      }
      const ts = Number(m.timestamp);
      const at = Number.isFinite(ts) && ts > 0 ? ts : now;
      const mid = str(msg.mid) || `fbsim:${pageId}:${psid}:${Math.floor(at / 1000)}`;
      out.messages.push({ pageId, psid, mid, at, text: text.slice(0, 8000), imageUrls: images });
    }
  }
  return out;
}

const iso = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/** `CHTRACE` + 16 hex of sha256(platform|page|mid) - the same trace id the PHP adapter made, so a replayed delivery reuses it */
export function bizcityFbTraceId(pageId: string, mid: string): string {
  return `CHTRACE${createHash("sha256").update(`messenger|${pageId}|${mid}`).digest("hex").slice(0, 16).toUpperCase()}`;
}

/** Idempotency key of ONE customer message (PHASE-0.109 20 §2.1) */
export const bizcityFbIdem = (pageId: string, mid: string): string => `cm:messenger:${pageId}:${mid}`.slice(0, 190);

/** A parsed customer message as the cell's own `channel-inbound@1.x` body (the shape `runChannelTurn` already takes) */
export function bizcityFbToInbound(m: FbCustomerMessage, tenantId: number, displayName = ""): ChannelInbound {
  const parts: ChannelInbound["message"]["parts"] = [];
  if (m.text) parts.push({ type: "text", text: m.text });
  for (const u of m.imageUrls) parts.push({ type: "image", url: u });
  return {
    contract: "channel-inbound@1.5.0",
    kind: "message",
    idem: bizcityFbIdem(m.pageId, m.mid),
    trace_id: bizcityFbTraceId(m.pageId, m.mid),
    tenant: { key_id: tenantId },
    contact: { platform: "messenger", channel_ref: m.pageId, platform_uid: m.psid, ...(displayName ? { display_name: displayName.slice(0, 120) } : {}) },
    channel: { platform: "messenger", channel_ref: m.pageId },
    thread_key: m.psid,
    message: { id: m.mid.slice(0, 190), text: m.text, parts, sent_at: iso(m.at) },
    platform_meta: { kind: "message", window_24h_until: iso(m.at + MESSENGER_WINDOW_MS), comment_parent: null },
    history: [],
  };
}
