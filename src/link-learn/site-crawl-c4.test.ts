/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-11-22 07:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C4 — tests of: "học cả website" on Zalo (the question, the answers, the start + its receipt),
// "Học lại" telling a changed page from the same one, and the AI pass (≤ 5 pages a tick, the card of code replaced by the model's, the row closes when all are read).
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { setupTestEnv } from "../shared/test-env-setup.js";

setupTestEnv();
const { siteRequestOf, linkIntake, resetLinkIntakeForTest } = await import("./link-intake.js");
const { siteJobOf, siteIndexMarkdown, parseSiteIndex, stepSiteCrawl, resetSiteCrawlForTest, siteDoneText, noteIdOf, SITE_AI_BATCH } = await import("./site-crawl.js");
const { bizcityStartSiteCrawl, runnableOf } = await import("./site-crawl-sweep.js");
type HubMcpResult = import("../brain-core/mcp/hub-mcp-client.js").HubMcpResult;
type Crawl = import("./site-crawl.js").Crawl;
type Page = import("./link-page.js").Page;

const ok = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { content: [{ type: "text", text: JSON.stringify({ success: true, data }) }], structuredContent: { success: true, data }, isError: false } });

describe("Zalo: học cả website (code reads the ask)", () => {
  beforeEach(() => resetLinkIntakeForTest());
  it("knows a whole-website ask and its host; a one-page ask is not one", () => {
    assert.equal(siteRequestOf("học cả website super-mro.com"), "https://super-mro.com/");
    assert.equal(siteRequestOf("Học hết web https://www.Super-MRO.com/san-pham giúp anh"), "https://super-mro.com/");
    assert.equal(siteRequestOf("crawl shop.vn"), "https://shop.vn/");
    assert.equal(siteRequestOf("lưu toàn bộ trang web của shop.vn nhé"), "https://shop.vn/");
    assert.equal(siteRequestOf("học link này https://shop.vn/a"), null);
    assert.equal(siteRequestOf("website shop.vn đẹp quá"), null);
    assert.equal(siteRequestOf("học cả website nhé"), null); // no host ⇒ the turn goes on as usual
  });
  it("asks with the suggestion first; ok ⇒ the website job, 2 ⇒ the home page + links, 0 ⇒ nothing", () => {
    const a = linkIntake("acc|t", "học cả website super-mro.com", 1000)!;
    assert.equal(a.kind, "site_ask");
    assert.match(a.reply, /1\. Có — tối đa 200 trang.*← em đề xuất/);
    const s = linkIntake("acc|t", "ok", 2000)!;
    assert.equal(s.kind, "site_start");
    assert.match(s.reply, /Em đã nhận việc học website super-mro\.com/);
    linkIntake("acc|t", "crawl shop.vn", 3000);
    const two = linkIntake("acc|t", "2", 4000)!;
    assert.deepEqual([two.kind, (two as { depth: number }).depth], ["start", 1]);
    linkIntake("acc|t", "crawl shop.vn", 5000);
    assert.equal(linkIntake("acc|t", "0", 6000)!.kind, "cancel");
  });
});

describe("the index keeps what it knew of each page", () => {
  it("round-trips ref · note · text hash · ai; an older index reads too", () => {
    const plan = { run: 2, urls: ["https://shop.vn/a", "https://shop.vn/b"], done: new Map([["https://shop.vn/a", "LK-9"]]), info: new Map([["https://shop.vn/a", { ref: "LK-9", id: "shop.vn/0a1b2c3d4e5f", h: "1a2b3c4d", ai: true }], ["https://shop.vn/b", { ref: "LK-10", id: "shop.vn/aaaaaaaaaaaa", h: "ffffffff" }]]) };
    const md = siteIndexMarkdown("https://shop.vn/", plan, { state: "reading" }, "x");
    assert.match(md, /- \[x\] https:\/\/shop\.vn\/a · LK-9 · id:shop\.vn\/0a1b2c3d4e5f · h:1a2b3c4d · ai/);
    const back = parseSiteIndex(md, 2);
    assert.deepEqual(back.info!.get("https://shop.vn/a"), plan.info.get("https://shop.vn/a"));
    assert.equal(back.info!.get("https://shop.vn/b")!.h, "ffffffff");
    assert.equal(back.done.has("https://shop.vn/b"), false); // not done this run, but its hash is kept for "Học lại"
    assert.equal(parseSiteIndex("- [x] https://shop.vn/a · LK-9\n", 1).done.get("https://shop.vn/a"), "LK-9");
    assert.equal(noteIdOf("lib:/link/super-mro.com/0a1b2c3d4e5f.md"), "super-mro.com/0a1b2c3d4e5f");
    assert.equal(noteIdOf("lib:/note/x.md"), "");
  });
  it("the Zalo receipt says pages, drops, changes and the AI pass", () => {
    const t = siteDoneText("shop.vn", "LK-5", { state: "done", stored: 20, failed: 1, changed: 2, unchanged: 18, dropped: { junk: 3, dup: 1, over_limit: 4, robots: 0, external: 0 }, sections: [{ path: "/san-pham", kept: 10, stored: 10 }] }, "05");
    assert.match(t, /✅ Học xong shop\.vn · LK-5/);
    assert.match(t, /20 trang vào Kho 05 · 1 lỗi · bỏ 8/);
    assert.match(t, /2 trang đổi · 18 trang giữ nguyên/);
    assert.match(t, /tóm tắt dần từng trang bằng AI/);
  });
});

describe("one job: Học lại + the AI pass (fake site)", () => {
  beforeEach(() => resetSiteCrawlForTest());
  const urls = Array.from({ length: 7 }, (_, i) => `https://shop.vn/san-pham/p${i}`);
  const sitemap = `<urlset>${urls.map((u) => `<url><loc>${u}</loc></url>`).join("")}</urlset>`;
  const hex = (i: number) => `${i}`.padStart(12, "0").replace(/[^0-9a-f]/g, "a");

  function fakeSite() {
    const notes = new Map<string, string>();
    const ids = new Map<string, number>();
    const meta: Record<string, unknown>[] = [];
    let next = 600;
    const call = async (_s: unknown, name: string, args: Record<string, unknown>): Promise<HubMcpResult> => {
      if (name === "vault.write") {
        const url = String((args.link as { url: string }).url);
        const path = String(args.path ?? `/link/shop.vn/${hex(urls.indexOf(url) + 1)}.md`);
        notes.set(path, String(args.markdown));
        const id = ids.get(path) ?? ++next;
        ids.set(path, id);
        return ok({ id: `lib:${path}`, source_ref: `LK-${id}@v1`, entry_id: id });
      }
      if (name === "vault.get") {
        const md = notes.get(String(args.id).slice(4)) ?? "";
        return md ? ok({ markdown: md, next_offset: null }) : ({ ok: false, kind: "tool_error", status: 404, code: "vault_not_found", message: "x" } as unknown as HubMcpResult);
      }
      if (name === "journal.meta.set") meta.push(args);
      return ok({ entry_id: args.entry_id ?? 1 });
    };
    return { notes, meta, call };
  }
  let body = "bản 1";
  const read = async (list: readonly string[]): Promise<Page[]> => list.map((u) => ({ url: u, title: `Trang ${u.slice(-2)}`, text: `# Trang ${u.slice(-2)}\n\n${u.endsWith("p3") ? body : "giữ nguyên"} ${"chữ ".repeat(60)}`, links: [], via: "tavily_extract" as const }));
  const asked: string[] = [];
  const generate = async (prompt: string) => { asked.push(prompt.slice(0, 20)); return JSON.stringify({ title: "Tên AI", about: "AI tóm tắt trang này.", keywords: ["máy", "khoan"] }); };
  const scope = { keyId: 0, accountId: "a1", principalHash: "h", turnId: "t" };
  const who = { accountId: "a1", ownerKey: "0|7" };
  const lastCrawl = (m: Record<string, unknown>[]): Crawl => ((m.filter((x) => (x.meta as Record<string, unknown>).crawl).at(-1)!.meta as Record<string, unknown>).crawl) as Crawl;
  const lastStatus = (m: Record<string, unknown>[]) => m.filter((x) => (x.meta as Record<string, unknown>).crawl).at(-1)!.meta as Record<string, unknown>;
  const job = (crawl: Crawl, status = "pending", want: unknown = null) => siteJobOf({ entry_id: 512, ref_code: "LK-512", card: { url: "https://shop.vn/", web_kind: "site" }, meta: { status, crawl, crawl_want: want } })!;

  it("reads 7 pages, keeps the row pending for the AI pass, the AI reads 5 then 2, then the row closes", async () => {
    const s = fakeSite();
    const d = { call: s.call as never, read, generate, map: { get: async (u: string) => (u.endsWith("sitemap.xml") ? sitemap : ""), tavilyMap: async () => ({ results: [] }) }, tavilyAllowed: async () => true, now: () => new Date("2026-11-22T12:00:00Z") };
    let c: Crawl = { state: "queued", limit: 200, run: 1, scope: { host: "shop.vn" } };
    await stepSiteCrawl(job(c), scope, who, d); // map
    c = lastCrawl(s.meta);
    assert.equal(await stepSiteCrawl(job(c), scope, who, d), "done"); // 7 pages in one batch
    c = lastCrawl(s.meta);
    assert.equal(lastStatus(s.meta).status, "pending"); // the AI pass is still to come
    assert.equal(c.understood, 0);
    await stepSiteCrawl(job(c, "pending"), scope, who, d);
    c = lastCrawl(s.meta);
    assert.equal(c.understood, SITE_AI_BATCH);
    assert.equal(lastStatus(s.meta).status, "pending");
    await stepSiteCrawl(job(c, "pending"), scope, who, d);
    c = lastCrawl(s.meta);
    assert.equal(c.understood, 7);
    assert.equal(lastStatus(s.meta).status, "done");
    assert.equal(asked.length, 7);
    const aiCard = s.meta.find((m) => (m.meta as { about?: string }).about === "AI tóm tắt trang này.")!;
    assert.match(String(aiCard.ref), /^LK-\d+$/); // written to the page's own row
    assert.match(s.notes.get("/link/shop.vn/_site.md")!, / · ai/);
    assert.equal(await stepSiteCrawl(job(c, "done"), scope, who, d), "done"); // closed: nothing more
  });

  it("Học lại: the same text is kept (no write, its AI card stays), a changed page is rewritten and read by the AI again", async () => {
    const s = fakeSite();
    asked.length = 0;
    body = "bản 1";
    const d = { call: s.call as never, read, generate, map: { get: async (u: string) => (u.endsWith("sitemap.xml") ? sitemap : ""), tavilyMap: async () => ({ results: [] }) }, tavilyAllowed: async () => true, now: () => new Date("2026-11-22T12:00:00Z") };
    let c: Crawl = { state: "queued", limit: 200, run: 1, scope: { host: "shop.vn" } };
    await stepSiteCrawl(job(c), scope, who, d);
    await stepSiteCrawl(job(lastCrawl(s.meta)), scope, who, d);
    await stepSiteCrawl(job(lastCrawl(s.meta), "pending"), scope, who, d);
    await stepSiteCrawl(job(lastCrawl(s.meta), "pending"), scope, who, d);
    c = lastCrawl(s.meta);
    assert.equal(c.understood, 7);
    // the site moved the job back to queued with run + 1 (POST /crawl/<id>/recrawl); the page p3 changed on the website
    body = "bản 2 — giá mới";
    resetSiteCrawlForTest(); // a fresh process: the plan comes back from the index note
    const writesBefore = s.notes.size;
    c = { ...c, state: "queued", run: 2 };
    await stepSiteCrawl(job(c, "pending", { do: "recrawl", at: "2026-11-22T12:30:00Z" }), scope, who, d);
    c = lastCrawl(s.meta);
    assert.equal(c.want_seen, "2026-11-22T12:30:00Z");
    assert.equal(await stepSiteCrawl(job(c), scope, who, d), "done");
    c = lastCrawl(s.meta);
    assert.deepEqual([c.changed, c.unchanged, c.stored], [1, 6, 7]);
    assert.equal(s.notes.size, writesBefore);
    assert.equal(c.understood, 6); // the 6 unchanged pages keep their AI card
    asked.length = 0;
    await stepSiteCrawl(job(c, "pending"), scope, who, d);
    assert.equal(asked.length, 1); // only the changed page is read by the model again
    assert.equal(lastStatus(s.meta).status, "done");
  });
});

describe("Zalo start: one job per person, the same note + meta as the dialog, the result back to the chat", () => {
  beforeEach(() => resetSiteCrawlForTest());
  const scope = { keyId: 4560, accountId: "a1", principalHash: "h", turnId: "t" };
  const findWith = (items: unknown[]) => (async () => ok({ items, total: items.length })) as never;
  // [2026-11-22 08:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C5 (chủ 22/11: dca.com.vn phải hiện đang chờ super-mro.com) — another website QUEUES; ONE sentence says where it waits
  it("another website running ⇒ the new one is queued (note + meta written) and the ONE reply says behind whom; nothing sent on its own", async () => {
    const said: string[] = [];
    const writes: string[] = [];
    const r = await bizcityStartSiteCrawl({ scope, host: "dca.com.vn", url: "https://dca.com.vn/", folder: "05" }, async (t) => { said.push(t); return true; }, {
      call: (async (_s: unknown, n: string) => { writes.push(n); return n === "vault.write" ? ok({ id: "lib:/link/dca.com.vn/_site.md", source_ref: "LK-650@v1", entry_id: 650 }) : ok({}); }) as never,
      find: findWith([{ entry_id: 348, ref_code: "LK-348", card: { url: "https://super-mro.com/", web_kind: "site" }, meta: { status: "pending", crawl: { state: "reading", stored: 120, kept: 200 } } }]),
      sweep: async () => 0,
    });
    assert.equal(r.out, "queued");
    assert.match(r.text, /Em đã xếp việc học website dca\.com\.vn .*thứ 1, sau super-mro\.com \(đang 120\/200 trang\)/);
    assert.deepEqual(writes, ["vault.write", "journal.meta.set"]);
    assert.deepEqual(said, []);
  });
  it("the same website twice ⇒ refused with one sentence, nothing written", async () => {
    const writes: string[] = [];
    const r = await bizcityStartSiteCrawl({ scope, host: "super-mro.com", url: "https://super-mro.com/", folder: "05" }, async () => true, {
      call: (async (_s: unknown, n: string) => { writes.push(n); return ok({}); }) as never,
      find: findWith([{ entry_id: 348, ref_code: "LK-348", card: { url: "https://super-mro.com/", web_kind: "site" }, meta: { status: "pending", crawl: { state: "reading", stored: 120, kept: 200 } } }]),
      sweep: async () => 0,
    });
    assert.equal(r.out, "busy");
    assert.match(r.text, /đã xếp\) website super-mro\.com rồi/);
    assert.deepEqual(writes, []);
  });
  it("one runs, the oldest queued is next, a queued job can still be cancelled while it waits", () => {
    const j = (id: number, state: string, want: unknown = null) => siteJobOf({ entry_id: id, ref_code: `LK-${id}`, card: { url: `https://s${id}.vn/`, web_kind: "site" }, meta: { status: "pending", crawl: { state }, crawl_want: want } })!;
    assert.deepEqual([...runnableOf([j(700, "queued"), j(348, "reading"), j(650, "queued")])], [348]);
    assert.deepEqual([...runnableOf([j(700, "queued"), j(650, "queued")])], [650]);
    assert.deepEqual([...runnableOf([j(700, "queued", { do: "cancel", at: "2026-11-22T13:00:00Z" }), j(348, "reading")])].sort(), [348, 700]);
    assert.deepEqual([...runnableOf([j(100, "done"), j(650, "queued")])].sort(), [100, 650]); // a finished job (its AI pass) does not hold the slot
  });
  it("queues the website note + crawl meta, and the result reaches the chat when the job ends", async () => {
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    const said: string[] = [];
    const out = await bizcityStartSiteCrawl({ scope, host: "shop.vn", url: "https://shop.vn/", folder: "05" }, async (t) => { said.push(t); return true; }, {
      call: (async (_s: unknown, name: string, args: Record<string, unknown>) => { calls.push({ name, args }); return name === "vault.write" ? ok({ id: "lib:/link/shop.vn/_site.md", source_ref: "LK-700@v1", entry_id: 700 }) : ok({}); }) as never,
      find: findWith([]),
      sweep: async () => 0,
      now: () => new Date("2026-11-22T12:00:00Z"),
    });
    assert.equal(out.out, "queued");
    assert.match(out.text, /Em đã nhận việc học website shop\.vn/);
    assert.equal(calls[0]!.args.path, "/link/shop.vn/_site.md");
    assert.deepEqual((calls[0]!.args.link as Record<string, unknown>).kind, "site");
    const m = calls[1]!.args.meta as { status: string; crawl: Crawl };
    assert.deepEqual([m.status, m.crawl.state, m.crawl.limit, m.crawl.scope!.host], ["pending", "queued", 200, "shop.vn"]);
    // the job then fails on a site that answers nothing ⇒ the chat hears it once
    const site = async () => ok({ entry_id: 700 });
    await stepSiteCrawl(siteJobOf({ entry_id: 700, ref_code: "LK-700", card: { url: "https://shop.vn/", web_kind: "site" }, meta: { status: "pending", crawl: m.crawl } })!, scope, { accountId: "a1", ownerKey: "4560|7" },
      { call: site as never, map: { get: async () => "", tavilyMap: async () => ({ results: [] }) }, tavilyAllowed: async () => true });
    assert.equal(said.length, 1);
    assert.match(said[0]!, /Em chưa học được shop\.vn: trang chủ không trả lời/);
  });
});
