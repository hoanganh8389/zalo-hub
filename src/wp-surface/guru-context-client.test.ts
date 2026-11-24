import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * R-GURU-SOURCE (doc 24 GS-6) — cell side of `bizcity-guru-context/1.0`: profile cached by etag, context never cached,
 * instruction → persona and prompt → external-data section kept separate, fail open.
 *
 * MUTATION CHECK (private mirror only): drop the `if-none-match` header ⇒ the 304 test goes red; put prompt blocks into the
 * persona ⇒ the separation test goes red; remove the catch in getGuruContext ⇒ the timeout test throws.
 */
let dataDir: string;
let g: typeof import("./guru-context-client.js");

type Call = { url: string; method: string; headers: Record<string, string>; body: string };
let calls: Call[] = [];
let reply: (url: string, init: RequestInit) => Response | Promise<Response> = () => new Response("{}", { status: 500 });
const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
  calls.push({ url: String(input), method: String(init?.method ?? "GET"), headers, body: String(init?.body ?? "") });
  return reply(String(input), init ?? {});
}) as typeof fetch;

const PROFILE = {
  contract: "bizcity-guru-context/1.0",
  guru: { ref: "guru:17", etag: "g17-abc" },
  instruction: { source: "guru", text: "Bạn là tư vấn viên của Shop A.", faq: [{ q: "Ship?", a: "Có, 1-3 ngày." }] },
  scope: { knowledge: "base", contact_block: "on" },
  compose: { prefer: "guru" },
};
const CONTEXT = { contract: "bizcity-guru-context/1.0", prompt: { blocks: [{ kind: "contact", label: "Hồ sơ khách", text: "Tên: Lan; đã mua 2 đơn; thích hoa hồng đỏ; ở Đà Nẵng" }] } };
const agent = { agentRef: "guru:17", tenantId: 7 };

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "s", CELL_ID: "zh-test-1", HUB_BASE_URL: "http://hub.test/wp-json/bizcity/v1" });
  g = await import("./guru-context-client.js");
});
after(() => cleanupTestEnv(dataDir));
beforeEach(() => {
  calls = [];
  g.resetGuruContextCache();
  reply = (url) => new Response(JSON.stringify(url.endsWith("/context") ? CONTEXT : PROFILE), { status: 200 });
});

describe("guru-context-client", () => {
  it("chỉ agent tenant gắn Guru (guru:N) mới đi đường này", () => {
    assert.equal(g.guruRefOf(agent), "guru:17");
    assert.equal(g.guruRefOf({ agentRef: "guru:0", tenantId: 7 }), "guru:0");
    assert.equal(g.guruRefOf({ agentRef: "guru:17", tenantId: 0 }), null, "cell-local agent");
    assert.equal(g.guruRefOf({ agentRef: "default", tenantId: 7 }), null);
  });

  it("instruction → persona, prompt → mục dữ liệu ngoài; hai phần không trộn", async () => {
    const r = await g.guruForTurn({ agent, accountId: "100001", threadId: "u-55", query: "Ship Đà Nẵng?" }, { fetch: fakeFetch });
    assert.equal(r.source, "profile");
    assert.match(r.persona!, /^Bạn là tư vấn viên của Shop A\./);
    assert.match(r.persona!, /Ship\?/, "FAQ đi cùng instruction");
    assert.doesNotMatch(r.persona!, /Lan/, "persona không chứa dữ liệu lượt");
    assert.match(r.section, /<noi_dung_ngoai/, "prompt luôn là dữ liệu ngoài");
    assert.match(r.section, /Lan/);
    assert.doesNotMatch(r.section, /tư vấn viên/, "section không chứa instruction");
    const [profileCall, contextCall] = calls;
    assert.equal(profileCall!.method, "GET");
    assert.equal(profileCall!.url, "http://hub.test/wp-json/bizcity/v1/zalo-hub/guru/guru:17?key_id=7&account_id=100001"); // [2026-10-28 06:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 golden G — the colon stays raw (Hub route guru:<n>)
    assert.equal(profileCall!.headers.authorization, "Bearer s");
    assert.equal(profileCall!.headers["x-bizcity-cell-id"], "zh-test-1");
    assert.equal(contextCall!.method, "POST");
    assert.doesNotMatch(contextCall!.url, /Nẵng/, "câu hỏi của khách không nằm trên URL");
    assert.deepEqual(JSON.parse(contextCall!.body), { key_id: 7, account_id: "100001", thread_id: "u-55", query: "Ship Đà Nẵng?" });
  });

  it("profile cache theo etag: trong TTL không gọi; hết TTL gửi If-None-Match, 304 dùng lại", async () => {
    let now = 1_000_000;
    await g.getGuruProfile(7, "100001", "guru:17", { fetch: fakeFetch, now: () => now });
    await g.getGuruProfile(7, "100001", "guru:17", { fetch: fakeFetch, now: () => now + 1000 });
    assert.equal(calls.length, 1);
    now += g.PROFILE_TTL_MS + 1;
    reply = () => new Response(null, { status: 304 });
    const p = await g.getGuruProfile(7, "100001", "guru:17", { fetch: fakeFetch, now: () => now });
    assert.equal(calls[1]!.headers["if-none-match"], '"g17-abc"');
    assert.equal(p!.instruction.text, PROFILE.instruction.text);
  });

  it("compose.prefer=engine_default ⇒ persona rỗng (chỉ BASE_PERSONA của cell); scope không có gì ⇒ không gọi context", async () => {
    reply = (url) => new Response(JSON.stringify(url.endsWith("/context") ? CONTEXT : { ...PROFILE, compose: { prefer: "engine_default" }, scope: { knowledge: "base", contact_block: "off" } }), { status: 200 });
    const r = await g.guruForTurn({ agent, accountId: "100001", threadId: "u-55", query: "x" }, { fetch: fakeFetch });
    assert.equal(r.persona, "");
    assert.equal(r.section, "");
    assert.equal(calls.filter((c) => c.url.endsWith("/context")).length, 0);
  });

  it("fail open: Hub lỗi ⇒ giữ persona bundle (persona undefined), context lỗi/timeout ⇒ section rỗng, không ném", async () => {
    reply = () => new Response(JSON.stringify({ ok: false, code: "site_guru_unsupported" }), { status: 502 });
    const r = await g.guruForTurn({ agent, accountId: "100001", threadId: "u-55", query: "x" }, { fetch: fakeFetch });
    assert.equal(r.persona, undefined);
    assert.equal(r.source, "bundle");
    assert.equal(r.section, "");
    reply = () => { throw new TypeError("fetch failed"); };
    assert.equal(await g.getGuruContext(7, "100001", "guru:17", { threadId: "t", query: "q" }, { fetch: fakeFetch }), null);
  });

  it("GS-7 fixture chuẩn `contracts/guru-context/*`: checksum khớp; request cell gửi đúng hình dạng; response fixture đọc được", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const ck = await import("../../contracts/checksum.js");
    const dir = ck.guruContextDir();
    assert.deepEqual(ck.diffChecksums(ck.computeChecksums(dir), ck.readChecksumManifest(dir)), [], "fixture guru-context lệch CHECKSUMS.json");
    const load = (n: string) => JSON.parse(fs.readFileSync(path.join(dir, `${n}.json`), "utf8"));
    const prof = load("guru_profile");
    const ctx = load("guru_context");
    assert.equal(prof.contract, "bizcity-guru-context/1.0");
    assert.equal(ctx.contract, "bizcity-guru-context/1.0");
    assert.equal("prompt" in prof.response, false, "profile không mang dữ liệu lượt");
    assert.equal("instruction" in ctx.response, false, "context không mang instruction khi không xin");

    reply = (url) => new Response(JSON.stringify(url.endsWith("/context") ? ctx.response : prof.response), { status: 200 });
    const r = await g.guruForTurn({ agent: { agentRef: "guru:17", tenantId: 123 }, accountId: "1711111111111", threadId: "9123456780", query: "Shop có ship ra Đà Nẵng không?" }, { fetch: fakeFetch });
    assert.ok(r.persona!.startsWith(prof.response.instruction.text));
    assert.match(r.persona!, /Ship toàn quốc không\?/);
    assert.match(r.section, /Khách thử b2i_test/);
    const [pc, cc] = calls;
    const u = (s: string) => { const x = new URL(s); return decodeURIComponent(x.pathname + x.search); };
    assert.equal(u(pc!.url), prof.request.path, "GET profile = fixture");
    assert.deepEqual(JSON.parse(cc!.body), ctx.request.body, "body cell gửi = fixture");
    assert.equal(u(cc!.url), ctx.request.path, "POST context = fixture");

    g.resetGuruContextCache();
    reply = () => new Response(JSON.stringify(prof.default_profile), { status: 200 });
    const d = await g.getGuruProfile(123, "1711111111111", "guru:0", { fetch: fakeFetch });
    assert.equal(d!.instruction.source, "default_guru");
    assert.match(g.personaFromProfile(d!), /Shop b2i_test/);
  });

  it("scheduled/isolated turn: có persona nhưng không lấy ngữ cảnh lượt", async () => {
    const r = await g.guruForTurn({ agent, accountId: "100001", threadId: "u-55", query: "x", isolated: true }, { fetch: fakeFetch });
    assert.ok(r.persona);
    assert.equal(calls.some((c) => c.url.endsWith("/context")), false);
  });

  // [2026-10-12 10:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 D100-25 owner-only — site cũ còn gửi khoá khách: bỏ qua an toàn, không làm hỏng bundle
  it("profile cũ còn journal.guest_capture / guest_capture_threads / guest_journal_kinds ⇒ bỏ qua, lượt vẫn ra persona + không có trường khách", async () => {
    reply = (url) => new Response(JSON.stringify(url.endsWith("/context") ? CONTEXT : { ...PROFILE, journal: { guest_capture: true }, guest_capture_threads: ["u-55"], guest_journal_kinds: ["nutri.meal"] }), { status: 200 });
    const r = await g.guruForTurn({ agent, accountId: "100001", threadId: "u-55", query: "x" }, { fetch: fakeFetch });
    assert.ok(r.persona);
    assert.equal("guestCaptureThreads" in r, false);
    assert.equal("guestJournalKinds" in r, false);
  });
});
