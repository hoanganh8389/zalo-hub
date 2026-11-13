// @axis twin-agent-axis@1 seam citations
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { taaDir } from "../../contracts/checksum.js";
import type { AccountConfig } from "../config/account-store.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import { thanhKetQuaStream, type KetQuaGenerate } from "./streaming-model-test-helper.js";
import { createCiteCollector, extractCitations } from "./citations.js";

/** twin-stream@1 `cite`: sources come from the tool results themselves; web threads get a rolling summary like Zalo's. */

const NOTEBOOK_OUT = `Kết quả tra sổ ghi chú (as_of 2026-10-03T08:00:00Z):
<<<DỮ LIỆU NGOÀI>>>
[Hợp đồng ABC - 20261002] (bizcity://notebook/23/passage/p11056)
Điều 5: thanh toán trong 30 ngày.

[Ghi chú họp] (bizcity://notebook/23/passage/p11057)
Giao hàng trước thứ 6.`;
const WEB_OUT = `1. Luật Lao động 2019 - Cổng thông tin
   https://vbpl.vn/luat-lao-dong-2019
   Toàn văn
2. Hướng dẫn thi hành
   https://thuvienphapluat.vn/van-ban/lao-dong/nghi-dinh-145
   Nghị định 145`;

describe("extractCitations", () => {
  it("notebook passages ⇒ canonical URIs with titles; web results ⇒ URLs; other tools / empty / objects ⇒ nothing invented", () => {
    const n = extractCitations("notebook_search", NOTEBOOK_OUT);
    assert.deepEqual(n.map((x) => [x.kind, x.ref]), [["notebook", "bizcity://notebook/23/passage/p11056"], ["notebook", "bizcity://notebook/23/passage/p11057"]]);
    assert.equal(n[0]!.title, "Hợp đồng ABC - 20261002");
    const w = extractCitations("web_search", WEB_OUT);
    assert.deepEqual(w.map((x) => [x.kind, x.ref]), [["web", "https://vbpl.vn/luat-lao-dong-2019"], ["web", "https://thuvienphapluat.vn/van-ban/lao-dong/nghi-dinh-145"]]);
    assert.equal(w[0]!.title, "Luật Lao động 2019 - Cổng thông tin");
    assert.deepEqual(extractCitations("biz_sales", NOTEBOOK_OUT), [], "a tool that is not a source");
    assert.deepEqual(extractCitations("web_search", ""), []);
    assert.deepEqual(extractCitations("notebook_search", undefined), []);
    assert.equal(extractCitations("notebook_search", { content: NOTEBOOK_OUT }).length, 2, "object outputs are read too");
  });

  it("MCP knowledge.* results count; titles are one line and capped (untrusted pages)", () => {
    const long = "x".repeat(400);
    const out = extractCitations("knowledge.search", `[${long}\n] (bizcity://notebook/1/passage/p1)`);
    assert.equal(out.length, 0, "a title with a newline does not match the single-line format");
    const ok = extractCitations("knowledge.search", `[${"y".repeat(150)}] (bizcity://notebook/1/passage/p2)`);
    assert.equal(ok[0]!.title.length, 120);
    const web = extractCitations("web_search", `1. Dòng một   \n   https://a.vn/x`);
    assert.equal(web[0]!.title, "Dòng một");
  });

  it("collector: a source is announced once per turn; cap per step", () => {
    const c = createCiteCollector();
    assert.equal(c.add([{ toolName: "notebook_search", output: NOTEBOOK_OUT }]).length, 2);
    assert.equal(c.add([{ toolName: "notebook_search", output: NOTEBOOK_OUT }]).length, 0, "same passages again");
    assert.equal(c.add([{ toolName: "web_search", output: WEB_OUT }]).length, 2);
    assert.equal(c.count(), 4);
    const many = Array.from({ length: 20 }, (_, i) => `${i + 1}. T${i}\n   https://s${i}.vn/p`).join("\n");
    assert.equal(createCiteCollector().add([{ toolName: "web_search", output: many }]).length, 8, "at most 8 per step");
    assert.deepEqual(createCiteCollector().add(undefined), []);
  });
});

// ---- the web adapter folds long threads into a summary after the answer ----
type Json = Record<string, any>;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(taaDir(), `${name}.json`), "utf8")) as Json;
const account: AccountConfig = {
  id: "100001", label: "Shop", enabled: true, agentId: "khong-co-agent-nay", allowlist: { mode: "all", userIds: [] },
  groupRequireMention: true, respondToGroups: true, groupPassiveListen: true, autoReactEnabled: false, autoReactIcon: "heart",
  typingIndicatorEnabled: false, disabledTools: [], ownerUserId: "1234567890123456789", autoKickFloodEnabled: false, tenantId: 0,
  mode: "auto", officeHours: null, pauseOnManualReply: false, aiEnabled: true, status: "connected", zaloUid: "", draining: false,
};
const USAGE = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } };
const answer = (text: string): KetQuaGenerate => ({ content: [{ type: "text", text }], finishReason: "stop", usage: USAGE, warnings: [] }) as never;

let dataDir: string;
let web: typeof import("./web-turn.js");
before(async () => {
  dataDir = setupTestEnv();
  web = await import("./web-turn.js");
});
after(async () => {
  await (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("web thread summary", () => {
  it("after a finished turn the summariser is asked for THIS account + web thread; a failing summariser never breaks the turn", async () => {
    const calls: [string, string][] = [];
    const env = web.webTurnEnvelopeSchema.parse({ ...structuredClone(fx("turn.gpt").request.body), tenant: { key_id: 7 } });
    const model = () => new MockLanguageModelV4({ doStream: async () => thanhKetQuaStream(answer("Chào anh.")) });
    const out = await web.runWebTurn(env, account, () => {}, { resolveModel: model, summarize: async (a, t) => { calls.push([a, t]); } });
    assert.ok(out.ok);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(calls.length, 1);
    assert.equal(calls[0]![0], "100001");
    assert.match(calls[0]![1], /^web:gpt:/);

    const bad = await web.runWebTurn(env, account, () => {}, { resolveModel: model, summarize: async () => { throw new Error("llm down"); } });
    assert.ok(bad.ok, "summary is best effort");
  });
});

// [2026-10-18 12:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A1-5 (I-6) — passages of the site's knowledge.search become chips "TL-123 · đoạn n"
describe("PHASE-0.121 A1-5 site passages ⇒ chips with the document code", () => {
  const site = (doc_code: string) => ({
    rank: 2, source_id: 88, passage_id: 501, citation_id: "S88-P501", doc_code, notebook_id: 7, title: 'Hợp đồng "thuê" nhà (TL-123)',
    heading_path: [], snippet: "Điều 4…", content: "Điều 4…", content_hash: "sha256:x", score: { final: 0.8, source: "vector" },
  });
  const out = (p: object) => `Kết quả tra trong TL-123 (nguồn: website trực tiếp):\n<wrapped>${JSON.stringify({ passages: [p], as_of: "2026-10-17" })}</wrapped>`;

  it("document passage ⇒ code + rank + title, canonical passage URI", () => {
    const c = extractCitations("notebook_search", out(site("TL-123")));
    assert.equal(c.length, 1);
    assert.equal(c[0]!.ref, "bizcity://notebook/7/passage/501");
    assert.equal(c[0]!.title, 'TL-123 · đoạn 2 · Hợp đồng "thuê" nhà (TL-123)');
  });

  it("no doc_code (chat memory / older site) ⇒ the title only; other tools never produce these chips", () => {
    assert.equal(extractCitations("notebook_search", out(site("")))[0]!.title, 'Hợp đồng "thuê" nhà (TL-123)');
    assert.deepEqual(extractCitations("web_fetch", out(site("TL-123"))), []);
  });
});

// [2026-10-18 12:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-L4 (I-6) — a passage that knows its page says so; page 0 (unknown) is never shown
describe("PHASE-0.121 S121-L4 chips carry the page when the site knows it", () => {
  const one = (page: number) =>
    `<wrapped>${JSON.stringify({ passages: [{ rank: 3, source_id: 88, passage_id: 501, citation_id: "S88-P501", doc_code: "TL-123", notebook_id: 7, title: "Hợp đồng thuê nhà", heading_path: [], page, snippet: "x" }] })}</wrapped>`;
  it("page 7 ⇒ '· trang 7'; page 0 ⇒ no page", () => {
    assert.equal(extractCitations("notebook_search", one(7))[0]!.title, "TL-123 · đoạn 3 · trang 7 · Hợp đồng thuê nhà");
    assert.equal(extractCitations("notebook_search", one(0))[0]!.title, "TL-123 · đoạn 3 · Hợp đồng thuê nhà");
  });
});
