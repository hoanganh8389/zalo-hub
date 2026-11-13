/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 06:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-E2 / S133-E3 — evidence normalizers (FB · WP · delivery), UUID v7, read-back, the recorder
// (detached, never throws, one call per milestone) and the reverse lookup. Provider results: contracts/fixtures/s133/evidence.v1.json (masked, fake ids).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { s133Dir } from "../../contracts/checksum.js";
import { deliveryEnvelope, fbPublicationEnvelope, isUuid, nativeIdOf, stableUuidV7, uuidV7, wpPublicationEnvelope } from "./evidence-normalize.js";
import { setupTestEnv } from "../shared/test-env-setup.js";

setupTestEnv();
const ev = await import("./evidence-record.js");
const { reverseLookup, sayUsage, usageLineOf, codeOf } = await import("./reverse-lookup.js");
const { bizcityPostRefOf } = await import("../composio/composio-service.js");

const FX = JSON.parse(readFileSync(path.join(s133Dir(), "evidence.v1.json"), "utf8")) as { valid: Record<string, unknown>[]; provider_results: Record<string, Record<string, unknown>> };
const METHODS = new Set(["provider_response", "readback", "provider_response_plus_readback", "webhook", "manual", "none"]);
const U = "b".repeat(64);
const SCOPE = { keyId: 7, accountId: "100001", principalHash: U, turnId: "t" };
const NOW = "2026-10-24T10:05:00.000Z";
const common = { publicationUuid: stableUuidV7("composio:7:act_1", Date.parse("2026-10-24T10:00:00Z")), actorRef: "fb.post.create", occurredAt: NOW, now: NOW };

describe("UUID v7 (doc 70 §1)", () => {
  it("well-formed v7, time-ordered; the same intent ⇒ the same uuid (retry never mints another)", () => {
    const a = uuidV7(1_761_300_000_000);
    const b = uuidV7(1_761_300_000_001);
    assert.ok(isUuid(a) && isUuid(b), a);
    assert.equal(a[14], "7");
    assert.ok(a.slice(0, 13) < b.slice(0, 13));
    assert.equal(stableUuidV7("composio:7:act_1", 1_761_300_000_000), stableUuidV7("composio:7:act_1", 1_761_300_000_000));
    assert.notEqual(stableUuidV7("composio:7:act_1", 1_761_300_000_000), stableUuidV7("composio:7:act_2", 1_761_300_000_000));
  });
});

describe("Facebook publication (S133-E2)", () => {
  it("native id from the Composio reply is kept VERBATIM; read-back found ⇒ verified + provider_response_plus_readback + permalink + created time", () => {
    const native = bizcityPostRefOf(FX.provider_results.composio_fb_post);
    assert.equal(native, "1029384756_8877665544");
    const rb = ev.fbReadBackOf(FX.provider_results.composio_fb_readback, native);
    assert.equal(rb.found, true);
    const env = fbPublicationEnvelope({ ...common, pageId: "1029384756", nativeId: native, photo: false, readBack: rb });
    const d = env.destination as Record<string, unknown>;
    const v = env.verification as Record<string, unknown>;
    assert.equal(env.event_type, "publication.published");
    assert.equal(d.provider_native_id, "1029384756_8877665544");
    assert.equal(d.provider_account_ref, "1029384756");
    assert.equal(d.canonical_url, "https://www.facebook.com/1029384756/posts/8877665544");
    assert.deepEqual([v.status, v.method, v.provider_created_at], ["verified", "provider_response_plus_readback", "2026-10-24T10:04:58+00:00"]);
    assert.ok(isUuid(String(env.publication_uuid)));
    // same top-level shape as the site's own example
    for (const k of ["event_type", "publication_uuid", "actor", "destination", "verification", "occurred_at"]) assert.ok(k in env && k in FX.valid[0]!, k);
  });

  it("reply only ⇒ pending + provider_response; no id ⇒ publication.unknown + none; photo post ⇒ object_type photo; methods ⊂ site enum", () => {
    const pending = fbPublicationEnvelope({ ...common, pageId: "1029384756", nativeId: "1029384756_8877665544", photo: false, readBack: { found: false } });
    assert.deepEqual([(pending.verification as Record<string, unknown>).status, (pending.verification as Record<string, unknown>).method], ["pending", "provider_response"]);
    const none = fbPublicationEnvelope({ ...common, pageId: "1029384756", nativeId: bizcityPostRefOf(FX.provider_results.composio_fb_no_id), photo: false });
    assert.equal(none.event_type, "publication.unknown");
    assert.deepEqual([(none.verification as Record<string, unknown>).status, (none.verification as Record<string, unknown>).method], ["unknown", "none"]);
    const photo = fbPublicationEnvelope({ ...common, pageId: "1029384756", nativeId: bizcityPostRefOf(FX.provider_results.composio_fb_photo_post), photo: true });
    assert.equal((photo.destination as Record<string, unknown>).object_type, "photo");
    for (const e of [pending, none, photo]) assert.ok(METHODS.has(String((e.verification as Record<string, unknown>).method)));
  });

  it("odd native ids stay byte for byte (`_`, `:`, long); > 255 chars is refused, never cut", () => {
    assert.equal(nativeIdOf("123_456:abc/def"), "123_456:abc/def");
    assert.equal(nativeIdOf(12345), "12345");
    assert.equal(nativeIdOf("x".repeat(255)).length, 255);
    assert.equal(nativeIdOf("x".repeat(256)), "");
    assert.equal(nativeIdOf("a\u0000b"), "ab");
  });
});

describe("WordPress publication (S133-E2)", () => {
  it("{site_ref, post_id, post_type, link} ⇒ provider wordpress, native id = post id string, provider_response", () => {
    const env = wpPublicationEnvelope({ ...common, actorRef: "wp.page.publish", siteRef: "site:7", result: { post_type: "page", ...FX.provider_results.wp_page_publish, post_id: 1532 } });
    const d = env.destination as Record<string, unknown>;
    assert.deepEqual([d.provider, d.provider_account_ref, d.site_ref, d.post_type, d.object_type, d.provider_native_id, d.canonical_url, d.visibility], ["wordpress", "site:7", "site:7", "page", "page", "1532", "https://vibeyeu.vn/trang-moi/", "public"]);
    assert.deepEqual([(env.verification as Record<string, unknown>).status, (env.verification as Record<string, unknown>).method], ["verified", "provider_response"]);
    const none = wpPublicationEnvelope({ ...common, siteRef: "site:7", result: { status: "done" } });
    assert.equal((none.verification as Record<string, unknown>).status, "unknown");
  });
});

describe("delivery-evidence@1 (S133-E3)", () => {
  it("pins TL-…@v<n> + sha + h:/p: recipient; a name / phone / unpinned version is not recordable", () => {
    const env = deliveryEnvelope({ versionRef: "TL-60@v2", recipientRef: "h:0123456789abcdef", channel: "zalo", senderAccountRef: "zalo:100001", sha256: "c".repeat(64), sentAt: NOW, actorRef: "document.file.send" });
    assert.ok(env);
    assert.equal(env!.document_version_ref, "TL-60@v2");
    assert.deepEqual(env!.source_refs, ["TL-60@v2"]);
    const dl = env!.delivery as Record<string, unknown>;
    assert.deepEqual([dl.recipient_principal_ref, dl.sha256, dl.channel], ["h:0123456789abcdef", "c".repeat(64), "zalo"]);
    assert.equal((env!.verification as Record<string, unknown>).status, "pending", "no Zalo msg id ⇒ not verified");
    assert.equal(deliveryEnvelope({ versionRef: "TL-60@v2", recipientRef: "Chị Lan", channel: "zalo", senderAccountRef: "", sentAt: NOW, actorRef: "x" }), null);
    assert.equal(deliveryEnvelope({ versionRef: "TL-60", recipientRef: "h:0123456789abcdef", channel: "zalo", senderAccountRef: "", sentAt: NOW, actorRef: "x" }), null);
    const withMsg = deliveryEnvelope({ versionRef: "TL-60@v2", recipientRef: "p:0123456789abcdef", channel: "zalo", senderAccountRef: "z", providerMessageId: "msg.881", sentAt: NOW, actorRef: "x" });
    assert.deepEqual([(withMsg!.verification as Record<string, unknown>).status, (withMsg!.verification as Record<string, unknown>).method], ["verified", "provider_response"]);
  });

  it("sha ⇒ version memory for a later send_to_contact", () => {
    ev.rememberSentDoc("d".repeat(64), "TL-9@v3", 1000);
    assert.equal(ev.sentDocOf("d".repeat(64), 2000), "TL-9@v3");
    assert.equal(ev.sentDocOf("d".repeat(64), 1000 + 8 * 24 * 3600_000), "", "expires after 7 days");
    ev.rememberSentDoc("not-a-sha", "TL-9@v3");
    assert.equal(ev.sentDocOf("not-a-sha"), "");
  });
});

describe("recorder (detached, never throws) + reverse lookup", () => {
  it("FB: one evidence.record with a stable publication uuid; a site refusal is false, not a throw; read-back via the same login", async () => {
    const sent: Record<string, unknown>[] = [];
    let refuse = false;
    ev.setEvidenceDepsForTest({
      opts: {},
      now: () => new Date(NOW),
      record: async (_s, a) => (sent.push(a.evidence), refuse ? { ok: false, code: "journal_refused", message: "x", hint: "y", help_code: "journal_record", door: "ready", answered: true, ms: 1 } : { ok: true, data: { ref_code: "EV-1" }, ms: 1, raw: { ok: true, result: {} } as never }),
    });
    const action = { id: "act_1", kind: "facebook.create_post", pageId: "1029384756", createdAt: "2026-10-24T10:00:00Z" };
    assert.equal(await ev.bizcityRecordFbPublication({ tenantId: 7, accountId: "100001", principalHash: U, action, nativeId: "1029384756_8877665544", readBack: async () => FX.provider_results.composio_fb_readback }), true);
    refuse = true;
    assert.equal(await ev.bizcityRecordFbPublication({ tenantId: 7, accountId: "100001", principalHash: U, action, nativeId: "1029384756_8877665544", readBack: async () => { throw new Error("boom"); } }), false);
    assert.equal(sent.length, 2);
    assert.equal(sent[0]!.publication_uuid, sent[1]!.publication_uuid, "retry of the same draft keeps its publication uuid");
    assert.equal((sent[1]!.verification as Record<string, unknown>).status, "pending", "a failed read-back is never 'verified'");
    assert.equal(await ev.bizcityRecordFbPublication({ tenantId: 7, accountId: null, principalHash: U, action, nativeId: "1" }), false, "no number ⇒ nothing");
    ev.setEvidenceDepsForTest(null);
  });

  it("reverse lookup: EV- rows ⇒ fixed lines; another code's version is dropped; nothing ⇒ said plainly", async () => {
    const rows = [
      { ref_code: "EV-3", kind: "job.evidence", card: { ref_kind: "publication", event: "publication.published", provider: "facebook", provider_account_ref: "1029384756", provider_native_id: "1029384756_8877665544", canonical_url: "https://www.facebook.com/1029384756/posts/8877665544", verification: "verified" }, origin: { ref: "JB-31" } },
      { ref_code: "EV-4", kind: "job.evidence", card: { ref_kind: "delivery", event: "document.sent", channel: "zalo", recipient: "h:0123456789abcdef", sent_at: "2026-10-24T11:10:00Z", version: "TL-47@v2", verification: "pending" } },
      { ref_code: "EV-5", kind: "job.evidence", card: { ref_kind: "delivery", version: "TL-470@v1", recipient: "h:1111111111111111", verification: "pending" } },
    ];
    const calls: Record<string, unknown>[] = [];
    const call = async (_s: unknown, name: string, args: Record<string, unknown>) => (calls.push({ name, ...args }), { ok: true, result: { content: [], structuredContent: { success: true, data: { items: rows, total: rows.length } }, isError: false } }) as never;
    const r = await reverseLookup(SCOPE, "tl 47", { call, axis: { siteTools: [{ name: "journal.find" }] } });
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.deepEqual(calls[0], { name: "journal.find", kind: "job.evidence", terms: ["TL-47"], match: "any", limit: 20 });
    assert.deepEqual(r.lines.map((l) => l.ev_ref), ["EV-3", "EV-4"]);
    const say = sayUsage(r.code, r.lines);
    assert.match(say, /Đăng Facebook · tài khoản\/trang 1029384756 · mã bài 1029384756_8877665544 · https:\/\/www\.facebook\.com\/1029384756\/posts\/8877665544 \(đã xác minh · EV-3 · JB-31\)/);
    assert.match(say, /Đã gửi TL-47@v2 cho người nhận h:0123456789abcdef lúc 2026-10-24T11:10:00Z \(chờ xác minh · EV-4\)/);
    assert.match(sayUsage("TL-1", []), /Chưa có bằng chứng.*không đoán/);
    assert.equal(codeOf("hello"), "");
    assert.equal(usageLineOf({ card: { canonical_url: "javascript:alert(1)" } }).url, "", "only https links");
  });
});
