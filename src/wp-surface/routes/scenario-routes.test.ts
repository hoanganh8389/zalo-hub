/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-08 12:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-B1/B2/B3 — /wp/packs/automation/status · /wp/scenario/dry-run · /wp/scenario/match-log so fixture automation/*.json
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { automationDir } from "../../../contracts/checksum.js";
import type { WpEnv } from "../middleware.js";
import { bootWpTest, createTenantAccount, hdr, json, type WpTestContext } from "../wp-test-harness.js";

const KEY = 123;
let ctx: WpTestContext;
let app: Hono<WpEnv>;
let accountId: string;
let packs: typeof import("../../brain-core/packs/store.js");
let packItems: typeof import("../../brain-core/packs/pack-items.js");
let matchLog: typeof import("../../brain-core/trace/scenario-match-log.js");
let dryRunMod: typeof import("./scenario-dry-run.js");

const read = <T>(f: string): T => JSON.parse(fs.readFileSync(path.join(automationDir(), f), "utf8")) as T;
const pack13 = read<{ pack: { items: unknown[]; version: string } }>("scenario.pack.v1.3.json");
const fxStatus = read<{ response: Record<string, unknown>; response_missing: Record<string, unknown> }>("scenario.status.json");
const fxDry = read<{ request: { body: Record<string, unknown> }; response: Record<string, unknown>; response_no_pack: Record<string, unknown> }>("scenario.dry-run.json");
const fxLog = read<{ response: { items: Record<string, unknown>[] }; outcomes: string[]; limits: { preview_chars: number } }>("scenario.match-log.json");

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
  accountId = await createTenantAccount(app, KEY, "Số thử", "1711111111111");
  packs = await import("../../brain-core/packs/store.js");
  packItems = await import("../../brain-core/packs/pack-items.js");
  matchLog = await import("../../brain-core/trace/scenario-match-log.js");
  dryRunMod = await import("./scenario-dry-run.js");
});
after(async () => {
  await ctx.close();
});

const get = (p: string, key: number = KEY) => app.request(p, { headers: hdr(key) });
const post = (p: string, b: unknown, key: number = KEY) => app.request(p, { method: "POST", headers: hdr(key), body: JSON.stringify(b) });

describe("GET /wp/packs/automation/status (S94-B1)", () => {
  it("chưa có gói ⇒ pack_missing với đúng khoá fixture", async () => {
    const r = await json<Record<string, unknown>>(await get(`/wp/packs/automation/status?account_id=${accountId}`));
    assert.deepEqual(Object.keys(r).sort(), Object.keys(fxStatus.response_missing).sort());
    assert.equal(r.code, "pack_missing");
    assert.equal((await get("/wp/packs/automation/status")).status, 400);
    assert.equal((await get("/wp/packs/automation/status?account_id=9999")).status, 404);
  });

  it("có gói 1.3 ⇒ slug/status/item_rev từng kịch bản, không keywords/inputs", async () => {
    const items = packItems.cleanPackItems("automation", pack13.pack.items);
    await packs.replacePack(KEY, accountId, { kind: "automation", userHash: packs.SITE_PACK_HASH, version: pack13.pack.version, asOf: "2026-10-07T21:59:00+07:00", items });
    const r = await json<{ items: Record<string, unknown>[]; item_count: number; version: string; stale: boolean } & Record<string, unknown>>(await get(`/wp/packs/automation/status?account_id=${accountId}`));
    assert.deepEqual(Object.keys(r).sort(), Object.keys(fxStatus.response).sort());
    assert.equal(r.version, pack13.pack.version);
    assert.equal(r.item_count, 4);
    assert.deepEqual(r.items, fxStatus.response.items);
    for (const it of r.items) assert.deepEqual(Object.keys(it).sort(), ["item_rev", "slug", "status"]);
  });
});

describe("POST /wp/scenario/dry-run (S94-B2)", () => {
  it("câu sự cố 21:22 ⇒ đúng thân fixture (không gọi model, không ghi gì)", async () => {
    const r = await json<Record<string, unknown>>(await post("/wp/scenario/dry-run", { ...fxDry.request.body, account_id: accountId }));
    assert.deepEqual(Object.keys(r).sort(), Object.keys(fxDry.response).sort());
    assert.equal(r.would, "explain_not_configured");
    assert.deepEqual(r.matches, fxDry.response.matches);
    assert.equal(r.hint_block, fxDry.response.hint_block);
    assert.equal(r.say, fxDry.response.say);
    assert.deepEqual(r.channels, ["web"]);
    const rows = await matchLog.bizcityListScenarioMatches(KEY, accountId, 10);
    assert.equal(rows.length, 0, "dry-run không ghi nhật ký nhận diện");
  });

  it("khách vãng lai + đăng web ⇒ không nhắc kịch bản đăng; thân sai ⇒ 400; số lạ ⇒ 404; trần 30/phút ⇒ 429", async () => {
    const g = await json<{ would: string; matches: unknown[] }>(await post("/wp/scenario/dry-run", { account_id: accountId, text: "đăng web về gout", role: "customer" }));
    assert.equal(g.would, "no_match_chat");
    assert.equal(g.matches.length, 0);
    assert.equal((await post("/wp/scenario/dry-run", { account_id: accountId, text: "", role: "owner" })).status, 400);
    assert.equal((await post("/wp/scenario/dry-run", { account_id: accountId, text: "x", role: "boss" })).status, 400);
    assert.equal((await post("/wp/scenario/dry-run", { account_id: "9999", text: "đăng web", role: "owner" })).status, 404);
    dryRunMod.bizcityResetDryRunRateForTest();
    for (let i = 0; i < 30; i++) assert.equal(dryRunMod.bizcityDryRunAllowed(KEY, 1_000_000), true);
    assert.equal(dryRunMod.bizcityDryRunAllowed(KEY, 1_000_000), false);
    assert.equal(dryRunMod.bizcityDryRunAllowed(KEY, 1_000_000 + 60_000), true, "phút sau mở lại");
    dryRunMod.bizcityResetDryRunRateForTest();
  });

  it("gói bị cắt (version -t) ⇒ không gợi ý, would no_match_chat", async () => {
    const items = packItems.cleanPackItems("automation", pack13.pack.items);
    await packs.replacePack(KEY, accountId, { kind: "automation", userHash: packs.SITE_PACK_HASH, version: "v-x-t", asOf: "2026-10-07T21:59:00+07:00", items });
    const r = await json<{ would: string; hint_block: string }>(await post("/wp/scenario/dry-run", { account_id: accountId, text: "đăng fb về khuyến mãi", role: "owner" }));
    assert.equal(r.would, "no_match_chat");
    assert.equal(r.hint_block, "");
    await packs.replacePack(KEY, accountId, { kind: "automation", userHash: packs.SITE_PACK_HASH, version: pack13.pack.version, asOf: "2026-10-07T21:59:00+07:00", items });
  });
});

describe("nhật ký nhận diện + GET /wp/scenario/match-log (S94-B3)", () => {
  it("che SĐT/email, cắt 60 ký tự, hash 16 hex", () => {
    assert.equal(matchLog.bizcityMaskPreview("gọi em 0912 345 678 hoặc a.b@c.vn nhé"), "gọi em [sđt] hoặc [email] nhé");
    assert.equal([...matchLog.bizcityMaskPreview("x".repeat(100))].length, fxLog.limits.preview_chars);
    assert.match(matchLog.bizcityTextHash("Đăng web"), /^[0-9a-f]{16}$/);
    assert.equal(matchLog.bizcityTextHash("Đăng web"), matchLog.bizcityTextHash("dang   WEB"), "hash trên câu chuẩn hoá");
  });

  it("kết cục từ meta: ran / asked / refused_not_configured / model_ignored / no_match", () => {
    const m = (would: string, slugs: string[]) => ({ pack_version: "v", would, publish_intent: true, channels: [], matches: slugs.map((s) => ({ slug: s, score: 1, strength: "keyword", status: "usable" })) });
    assert.equal(matchLog.bizcityScenarioOutcomeOf(m("run", ["a"]), [{ tool: "automation.run_scenario", ms: 1, ok: true, degraded: false }]).outcome, "ran");
    assert.equal(matchLog.bizcityScenarioOutcomeOf(m("ask_channel", []), []).outcome, "asked");
    assert.equal(matchLog.bizcityScenarioOutcomeOf(m("explain_not_configured", ["a"]), []).outcome, "refused_not_configured");
    assert.equal(matchLog.bizcityScenarioOutcomeOf(m("confirm_then_run", ["a"]), []).outcome, "model_ignored");
    assert.equal(matchLog.bizcityScenarioOutcomeOf(m("no_match_chat", []), undefined).outcome, "no_match");
    for (const o of ["ran", "asked", "refused_not_configured", "model_ignored", "no_match"]) assert.ok(fxLog.outcomes.includes(o));
  });

  it("ghi rồi đọc qua /wp: đúng khoá fixture, mới nhất trước, dọn quá 500 dòng", async () => {
    const hint = { pack_version: "v", would: "explain_not_configured", publish_intent: true, channels: ["web"], matches: [{ slug: "web_post", score: 10101, strength: "keyword", status: "not_configured" }] };
    await matchLog.bizcityLogScenarioMatch({ tenantId: KEY, accountId, role: "owner", text: "đăng web chủ đề về dinh dưỡng đặc biệt cho người bệnh gout nhé", hint, now: new Date("2026-10-07T14:22:58Z") });
    await matchLog.bizcityLogScenarioMatch({ tenantId: KEY, accountId, role: "customer", text: "kiểm tra đơn DH2291 giúp em", hint: { ...hint, would: "run", publish_intent: false, channels: [], matches: [{ slug: "tra_don", score: 10100, strength: "keyword", status: "usable" }] }, mcpCalls: [{ tool: "automation.run_scenario", ms: 900, ok: true, degraded: false }], now: new Date("2026-10-07T14:30:00Z") });
    const r = await json<{ items: Record<string, unknown>[] }>(await get(`/wp/scenario/match-log?account_id=${accountId}&limit=10`));
    assert.equal(r.items.length, 2);
    assert.deepEqual(Object.keys(r.items[0]!).sort(), Object.keys(fxLog.response.items[0]!).sort());
    assert.equal(r.items[0]!.outcome, "ran");
    assert.equal(r.items[1]!.outcome, "refused_not_configured");
    assert.equal(r.items[1]!.text_preview, "đăng web chủ đề về dinh dưỡng đặc biệt cho người bệnh gout n");
    assert.equal((await get("/wp/scenario/match-log")).status, 400);
    assert.equal((await get("/wp/scenario/match-log?account_id=9999")).status, 404);
    const other = await createTenantAccount(app, 124, "Số khác", "1711111111112");
    assert.equal((await json<{ items: unknown[] }>(await get(`/wp/scenario/match-log?account_id=${other}`, 124))).items.length, 0, "tenant khác không thấy");
    for (let i = 0; i < 510; i++) await matchLog.bizcityLogScenarioMatch({ tenantId: KEY, accountId, role: "owner", text: `câu ${i}`, hint: { ...hint, matches: [] }, now: new Date(Date.UTC(2026, 9, 7, 15, 0, i % 60)) });
    const all = await matchLog.bizcityListScenarioMatches(KEY, accountId, 100);
    assert.equal(all.length, 100);
    const n = await (await import("../../db/index.js")).getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM scenario_match_log WHERE tenant_id = ? AND account_id = ?", [KEY, accountId]);
    assert.ok(Number(n?.n) <= 501, `còn ${String(n?.n)} dòng`);
  });
});
