/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 06:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-E2 / S133-E3 — new file: record the evidence of a publish / a send AFTER it succeeded,
// detached from the caller: an evidence failure is a log line, never a failed publish / send (doc 70 §6–§7). One journal.evidence.record per milestone.
import { createHash } from "node:crypto";
import { listSiteTools, type SiteToolScope } from "../brain-core/mcp/site-tools.js";
import { hubMcpConfigured } from "../brain-core/mcp/hub-mcp-client.js";
import { createLogger } from "../shared/logger.js";
import { deliveryEnvelope, fbPublicationEnvelope, stableUuidV7, wpPublicationEnvelope, type FbReadBack } from "./evidence-normalize.js";
import { get } from "./get.js";
import { evidenceRecord } from "./meta.js";
import type { BrainOpts } from "./types.js";

const log = createLogger("evidence");
const HEX64 = /^[0-9a-f]{64}$/;

type Deps = { record?: typeof evidenceRecord; get?: typeof get; opts?: BrainOpts; now?: () => Date };
let testDeps: Deps | null = null;
/** tests: fake record / get (null ⇒ real) */
export function setEvidenceDepsForTest(d: Deps | null): void {
  testDeps = d;
}

async function optsFor(scope: SiteToolScope): Promise<BrainOpts> {
  if (testDeps?.opts) return testDeps.opts;
  const listed = await listSiteTools(scope).catch(() => null);
  return { axis: { siteTools: listed?.ok ? listed.tools : undefined } };
}
/** no MCP to the site (tests, a cell without a Hub) ⇒ nothing is recorded and no read-back is spent */
const enabled = (): boolean => testDeps !== null || hubMcpConfigured();
const nowIso = (): string => (testDeps?.now ?? (() => new Date()))().toISOString();

async function send(scope: SiteToolScope, evidence: Record<string, unknown>, what: string, job?: { job_id: string }): Promise<boolean> {
  if (!enabled()) return false;
  try {
    const r = await (testDeps?.record ?? evidenceRecord)(scope, { evidence, ...(job ? { job } : {}) }, await optsFor(scope));
    if (!r.ok) log.warn({ what, code: r.code, site: r.site_code ?? null }, "Ghi bằng chứng lỗi - bỏ qua (việc chính vẫn xong)");
    return r.ok;
  } catch (err) {
    log.warn({ what, err: err instanceof Error ? err.message : String(err) }, "Ghi bằng chứng lỗi - bỏ qua");
    return false;
  }
}

/** Graph read-back rows (FACEBOOK_GET_PAGE_POSTS {data:[{id, permalink_url, created_time}]}) ⇒ did the post with THIS id come back? Pure. */
export function fbReadBackOf(data: unknown, nativeId: string): FbReadBack {
  const rows: unknown[] = [];
  const walk = (v: unknown, depth: number): void => {
    if (!v || typeof v !== "object" || depth > 3) return;
    if (Array.isArray(v)) {
      rows.push(...v);
      return;
    }
    const o = v as Record<string, unknown>;
    for (const k of ["data", "response_data", "posts"]) walk(o[k], depth + 1);
  };
  walk(data, 0);
  for (const r of rows) {
    const o = r && typeof r === "object" ? (r as Record<string, unknown>) : null;
    if (o && String(o.id ?? "") === nativeId && nativeId !== "") return { found: true, permalink: typeof o.permalink_url === "string" ? o.permalink_url : "", createdTime: typeof o.created_time === "string" ? o.created_time : "" };
  }
  return { found: false };
}

/**
 * A Fanpage post went out through Composio. `publication_uuid` = stable per draft (action id + its created time) so an approve retried never mints a second
 * one; `readBack` (optional) lists the page's recent posts through the SAME login. Never throws, never awaited by the approval path.
 */
export async function bizcityRecordFbPublication(c: {
  tenantId: number;
  accountId: string | null;
  principalHash: string;
  action: { id: string; kind: string; pageId: string; createdAt: string };
  nativeId: string;
  readBack?: () => Promise<unknown | null>;
}): Promise<boolean> {
  try {
    if (!enabled() || !c.accountId || !HEX64.test(c.principalHash) || !/^[0-9]{5,30}$/.test(c.action.pageId)) return false;
    const scope: SiteToolScope = { keyId: c.tenantId, accountId: c.accountId, principalHash: c.principalHash, turnId: `ev-${c.action.id}` };
    const rb = c.nativeId && c.readBack ? fbReadBackOf(await c.readBack().catch(() => null), c.nativeId) : null;
    const created = Date.parse(c.action.createdAt);
    const env = fbPublicationEnvelope({
      publicationUuid: stableUuidV7(`composio:${c.tenantId}:${c.action.id}`, Number.isFinite(created) ? created : Date.now()),
      actorRef: c.action.kind === "facebook.create_photo_post" ? "fb.post.create_photo" : "fb.post.create",
      occurredAt: nowIso(),
      pageId: c.action.pageId,
      nativeId: c.nativeId,
      photo: c.action.kind === "facebook.create_photo_post",
      readBack: rb,
      now: nowIso(),
    });
    return await send(scope, env, "fb_publication");
  } catch {
    return false;
  }
}

/** A WordPress page the assistant built went public (wp.page.publish answered status done + url). `siteRef` = the tenant's site instance. */
export async function bizcityRecordWpPublication(scope: SiteToolScope, c: { pageId: number; result: Record<string, unknown>; confirmToken: string }): Promise<boolean> {
  try {
    const env = wpPublicationEnvelope({
      publicationUuid: stableUuidV7(`wp:${scope.keyId}:${c.pageId}:${c.confirmToken}`, Date.now()),
      actorRef: "wp.page.publish",
      occurredAt: nowIso(),
      siteRef: `site:${scope.keyId}`,
      result: { post_type: "page", ...c.result, post_id: c.result.post_id ?? c.result.page_id ?? c.pageId },
      now: nowIso(),
    });
    return await send(scope, env, "wp_publication");
  } catch {
    return false;
  }
}

// ── delivery (S133-E3) ───────────────────────────────────────────────────────────────────────────────────────────────

const SENT_TTL_MS = 7 * 24 * 60 * 60_000;
const sentDocs = new Map<string, { versionRef: string; at: number }>();
export const sha256Of = (b: Buffer): string => createHash("sha256").update(b).digest("hex");

/** send_document handed TL-… bytes to this chat: remember sha ⇒ version so a later send_to_contact of the same bytes can pin the version (memory, 7 days) */
export function rememberSentDoc(sha: string, versionRef: string, now = Date.now()): void {
  if (!HEX64.test(sha) || !/^[A-Z]{2}-\d{1,12}@v\d{1,6}$/.test(versionRef)) return;
  if (sentDocs.size > 5000) for (const [k, v] of sentDocs) if (now - v.at > SENT_TTL_MS) sentDocs.delete(k);
  sentDocs.set(sha, { versionRef, at: now });
}
export function sentDocOf(sha: string, now = Date.now()): string {
  const v = sentDocs.get(sha);
  return v && now - v.at <= SENT_TTL_MS ? v.versionRef : "";
}

/** "TL-47" ⇒ "TL-47@v<n>" from the row (version.n / resource.source_ref); a row without a version family is its own v1 */
export async function versionRefOf(scope: SiteToolScope, ref: string): Promise<string> {
  const code = ref.trim().toUpperCase();
  if (!enabled()) return `${code}@v1`;
  try {
    const r = await (testDeps?.get ?? get)(scope, { ref: code }, await optsFor(scope));
    if (r.ok) {
      const res = r.row.resource as { source_ref?: unknown } | undefined;
      if (typeof res?.source_ref === "string" && /^[A-Z]{2}-\d{1,12}@v\d{1,6}$/.test(res.source_ref)) return res.source_ref;
      const n = Number((r.row.version as { n?: unknown } | undefined)?.n);
      if (Number.isInteger(n) && n > 0) return `${code}@v${n}`;
    }
  } catch {
    /* fall through */
  }
  return `${code}@v1`;
}

/** One document reached one resolved person ⇒ document.sent. Recipient = the h:/p: ref the cell already holds; never a name / phone. */
export async function bizcityRecordDelivery(scope: SiteToolScope, c: { versionRef: string; recipientRef: string; sha256?: string; providerMessageId?: string; jobId?: string }): Promise<boolean> {
  const env = deliveryEnvelope({ versionRef: c.versionRef, recipientRef: c.recipientRef, channel: "zalo", senderAccountRef: `zalo:${scope.accountId}`, sha256: c.sha256, providerMessageId: c.providerMessageId, sentAt: nowIso(), actorRef: "document.file.send" });
  if (!env) return false;
  return send(scope, env, "delivery", c.jobId && /^job_[0-9A-Za-z]{10,40}$/.test(c.jobId) ? { job_id: c.jobId } : undefined);
}
