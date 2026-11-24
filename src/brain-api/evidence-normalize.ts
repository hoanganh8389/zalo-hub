/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 06:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-E2 / S133-E3 — new file: provider results ⇒ evidence envelopes (doc 70 §1–§7, R-SOURCE-FIRST-VAULT EV-1…8), PURE.
// Four ids never mixed: publication_uuid (ours, ONE per publish intent, stable across retries) · provider_native_id (THEIRS, verbatim — "pageId_postId" stays a
// string, never forced into a UUID, never invented) · external_event_id · evidence_uuid (the site mints it). No native id ⇒ never `verified`.
// verification.method ∈ provider_response · readback · provider_response_plus_readback · webhook · manual · none (site enum; anything else ⇒ none ⇒ pending).
import { createHash, randomBytes } from "node:crypto";

export const PUBLICATION_SCHEMA = "external-publication-evidence@1";
export const DELIVERY_SCHEMA = "delivery-evidence@1";
export type VerificationMethod = "provider_response" | "readback" | "provider_response_plus_readback" | "webhook" | "manual" | "none";
export type Envelope = Record<string, unknown>;

/** UUID v7 from a millisecond time + 10 random bytes (RFC 9562: 48-bit time · ver 7 · variant 10). Pure given `rand`. */
export function uuidV7(ms: number = Date.now(), rand: Buffer = randomBytes(10)): string {
  const hex = Math.max(0, Math.trunc(ms)).toString(16).padStart(12, "0").slice(-12) + rand.subarray(0, 10).toString("hex").padEnd(20, "0");
  // same layout as the site's BizCity_Brain_Resource_Link::uuid_v7: time_hi(48) | 7 + rand_a(12) | variant 10 + rand_b(62)
  const variant = ((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, "0");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7${hex.slice(13, 16)}-${variant}${hex.slice(18, 20)}-${hex.slice(20, 32)}`;
}

/** The SAME v7 for the same intent: time = when the intent was made (draft created_at), random bits = sha256 of the intent key. A retry never mints a new one. */
export function stableUuidV7(intentKey: string, createdAtMs: number): string {
  return uuidV7(createdAtMs, createHash("sha256").update(`publication|${intentKey}`).digest().subarray(0, 10));
}

export const isUuid = (s: string): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(s);
const code = (v: unknown, prefix = "[A-Z]{2}"): string => {
  const s = String(v ?? "").trim().toUpperCase();
  return new RegExp(`^${prefix}-\\d{1,12}$`).test(s) ? s : "";
};
const https = (v: unknown): string => (typeof v === "string" && /^https:\/\/[^\s<>"]{3,500}$/.test(v.trim()) ? v.trim() : "");
const iso = (v: unknown): string => {
  if (typeof v !== "string" || !v.trim()) return "";
  const s = v.trim().replace(/([+-]\d{2})(\d{2})$/, "$1:$2"); // Graph answers "+0000"
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(s) ? s : "";
};
/** a provider id kept verbatim: only control chars stripped; > 255 chars ⇒ "" (a cut id is a wrong id) */
export function nativeIdOf(v: unknown): string {
  if (typeof v !== "string" && typeof v !== "number") return "";
  const s = String(v).replace(/[\u0000-\u001F\u007F]/g, "");
  return s.length > 255 ? "" : s;
}

export type PublicationCommon = { publicationUuid: string; jobRef?: string; outputRef?: string; sourceRefs?: readonly string[]; contentVersionRef?: string; actorRef: string; occurredAt: string };

/** what came back from Facebook (Composio): {id | post_id} maybe under data / response_data; Graph read-back row {id, permalink_url, created_time} */
export type FbReadBack = { found: boolean; permalink?: string; createdTime?: string };

function common(c: PublicationCommon, event: string): Envelope {
  return {
    schema: PUBLICATION_SCHEMA,
    event_type: event,
    publication_uuid: c.publicationUuid,
    ...(code(c.jobRef, "JB") ? { job_ref: code(c.jobRef, "JB") } : {}),
    ...(code(c.outputRef) ? { output_ref: code(c.outputRef) } : {}),
    ...(c.sourceRefs?.length ? { source_refs: c.sourceRefs.filter((r) => /^[A-Za-z]{2}-\d{1,12}(@v\d{1,6})?$/.test(r)).slice(0, 20) } : {}),
    ...(c.contentVersionRef ? { content_version_ref: c.contentVersionRef } : {}),
    actor: { kind: "executor", ref: c.actorRef.replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 64) },
    occurred_at: c.occurredAt,
  };
}

/**
 * Facebook post result ⇒ envelope. `nativeId` = what the provider answered (bizcityPostRefOf), verbatim. A read-back that FOUND the id ⇒ verified
 * (provider_response_plus_readback, permalink + created time); only the reply ⇒ pending (provider_response); no id ⇒ publication.unknown.
 */
export function fbPublicationEnvelope(c: PublicationCommon & { pageId: string; nativeId: string; photo: boolean; readBack?: FbReadBack | null; now: string }): Envelope {
  const native = nativeIdOf(c.nativeId);
  const rb = c.readBack?.found ? c.readBack : null;
  const status = !native ? "unknown" : rb ? "verified" : "pending";
  const method: VerificationMethod = !native ? "none" : rb ? "provider_response_plus_readback" : "provider_response";
  return {
    ...common(c, native ? "publication.published" : "publication.unknown"),
    destination: {
      provider: "facebook",
      provider_account_ref: c.pageId.replace(/[^0-9]/g, "").slice(0, 30),
      object_type: c.photo ? "photo" : "post",
      provider_native_id: native,
      ...(https(rb?.permalink) ? { canonical_url: https(rb?.permalink) } : {}),
      visibility: native ? "public" : "unknown",
    },
    verification: { status, method, checked_at: c.now, ...(iso(rb?.createdTime) ? { provider_created_at: iso(rb?.createdTime) } : {}) },
  };
}

/** WordPress publish result {site_ref, post_id, post_type, link|url, status} ⇒ envelope; native id = post_id as a string; the site's own answer = provider_response */
export function wpPublicationEnvelope(c: PublicationCommon & { siteRef: string; result: Record<string, unknown>; now: string }): Envelope {
  const r = c.result;
  const native = nativeIdOf(typeof r.post_id === "number" || typeof r.post_id === "string" ? r.post_id : typeof r.page_id === "number" || typeof r.page_id === "string" ? r.page_id : "");
  const status = String(r.status ?? "");
  const live = native && (status === "" || status === "done" || status === "publish" || status === "published");
  const siteRef = c.siteRef.replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 80);
  return {
    ...common(c, native ? "publication.published" : "publication.unknown"),
    destination: {
      provider: "wordpress",
      provider_account_ref: siteRef,
      site_ref: siteRef,
      object_type: String(r.post_type ?? "page") === "post" ? "post" : "page",
      post_type: String(r.post_type ?? "page").toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 32) || "page",
      provider_native_id: native,
      ...(https(r.link ?? r.url) ? { canonical_url: https(r.link ?? r.url) } : {}),
      visibility: live ? "public" : native ? "draft" : "unknown",
    },
    verification: { status: !native ? "unknown" : live ? "verified" : "pending", method: native ? "provider_response" : "none", checked_at: c.now },
  };
}

/** One document sent to one resolved person ⇒ delivery-evidence@1 (recipient = h:/p: ref, never a name / phone; version pinned "TL-47@v2"). Null ⇒ not recordable. */
export function deliveryEnvelope(c: { versionRef: string; recipientRef: string; channel: "zalo" | "messenger" | "email" | "other"; senderAccountRef: string; sha256?: string; providerMessageId?: string; sentAt: string; jobRef?: string; actorRef: string }): Envelope | null {
  if (!/^[A-Za-z]{2}-\d{1,12}@v\d{1,6}$/.test(c.versionRef) || !/^[hp]:[0-9a-f]{16}$/.test(c.recipientRef)) return null;
  const msg = nativeIdOf(c.providerMessageId ?? "");
  return {
    schema: DELIVERY_SCHEMA,
    event_type: "document.sent",
    document_version_ref: c.versionRef.toUpperCase().replace(/@V/, "@v"),
    ...(code(c.jobRef, "JB") ? { job_ref: code(c.jobRef, "JB") } : {}),
    source_refs: [c.versionRef],
    actor: { kind: "cell", ref: c.actorRef.replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 64) },
    delivery: {
      channel: c.channel,
      sender_account_ref: c.senderAccountRef.replace(/[^A-Za-z0-9_.:@-]/g, "").slice(0, 80),
      recipient_principal_ref: c.recipientRef,
      ...(msg ? { provider_message_id: msg } : {}),
      ...(c.sha256 && /^[0-9a-f]{64}$/.test(c.sha256) ? { sha256: c.sha256 } : {}),
      sent_at: c.sentAt,
    },
    verification: { status: msg ? "verified" : "pending", method: msg ? "provider_response" : "none", checked_at: c.sentAt },
    occurred_at: c.sentAt,
  };
}
