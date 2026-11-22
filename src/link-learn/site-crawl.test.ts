/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-11-22 07:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C2 — tests of "học cả website": robots + sitemap parsing, the plan, the state machine on a fake site
// (map ⇒ batches ⇒ done), the person's buttons (pause / resume / cancel), a restart that reads the index back, the daily cap.
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { setupTestEnv } from "../shared/test-env-setup.js";

setupTestEnv();
const { parseRobots, parseSitemap, planSite, dropReasonOf, sectionOf, mapSite, creditEstimate } = await import("./site-map.js");
const { siteJobOf, nextAction, siteIndexMarkdown, parseSiteIndex, pageMetaOf, stepSiteCrawl, resetSiteCrawlForTest, sitePath, SITE_BATCH } = await import("./site-crawl.js");
const { waitingJobsOf } = await import("./link-learn-sweep.js");
type HubMcpResult = import("../brain-core/mcp/hub-mcp-client.js").HubMcpResult;
type Crawl = import("./site-crawl.js").Crawl;
type Page = import("./link-page.js").Page;

const ok = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { content: [{ type: "text", text: JSON.stringify({ success: true, data }) }], structuredContent: { success: true, data }, isError: false } });
const ctx = { tenantId: 0, accountId: "a1", threadId: "t", tavily: true };

describe("site-map (pure)", () => {
  it("reads robots.txt for * only, with its sitemaps", () => {
    const r = parseRobots("User-agent: Googlebot\nDisallow: /g-only\n\nUser-agent: *\nDisallow: /wp-admin/\nDisallow: /gio-hang*\nAllow: /x\nSitemap: https://shop.vn/sitemap_index.xml # main\n");
    assert.deepEqual(r.disallow, ["/wp-admin/", "/gio-hang"]);
    assert.deepEqual(r.sitemaps, ["https://shop.vn/sitemap_index.xml"]);
    assert.equal(parseRobots("User-agent: *\nDisallow: /\n").disallow.includes("/"), true);
  });
  it("reads a sitemap index and a urlset (CDATA, &amp;)", () => {
    assert.deepEqual(parseSitemap('<?xml version="1.0"?><sitemapindex><sitemap><loc>https://shop.vn/a.xml</loc></sitemap></sitemapindex>'), { pages: [], sitemaps: ["https://shop.vn/a.xml"] });
    assert.deepEqual(parseSitemap("<urlset><url><loc><![CDATA[https://shop.vn/p?a=1&amp;b=2]]></loc></url><url><loc> https://shop.vn/q </loc></url></urlset>").pages, ["https://shop.vn/p?a=1&b=2", "https://shop.vn/q"]);
  });
  it("drops what is outside, junk, excluded or disallowed", () => {
    const scope = { host: "shop.vn", exclude: ["/tuyen-dung"] };
    assert.equal(dropReasonOf("https://other.vn/x", scope, []), "external");
    assert.equal(dropReasonOf("https://blog.shop.vn/x", scope, []), "external");
    assert.equal(dropReasonOf("https://blog.shop.vn/x", { ...scope, subdomains: true }, []), null);
    assert.equal(dropReasonOf("https://shop.vn/gio-hang", scope, []), "junk");
    assert.equal(dropReasonOf("https://shop.vn/tuyen-dung/ky-thuat", scope, []), "junk");
    assert.equal(dropReasonOf("https://shop.vn/private/x", scope, ["/private"]), "robots");
    assert.equal(dropReasonOf("https://shop.vn/tin-tuc/a", { ...scope, path: "/san-pham" }, []), "external");
    assert.equal(dropReasonOf("https://www.shop.vn/san-pham/a", scope, []), null);
  });
  it("shares the cap across sections, de-duplicates, counts every drop and cuts at the limit", () => {
    const found = ["https://shop.vn/san-pham/b", "https://shop.vn/gioi-thieu", "https://www.shop.vn/gioi-thieu/", "https://shop.vn/san-pham/a", "https://shop.vn/cart", "https://x.vn/y", "https://shop.vn/tin-tuc/c"];
    const p = planSite(found, { host: "shop.vn" }, [], 3);
    assert.deepEqual(p.kept, ["https://shop.vn/san-pham/a", "https://shop.vn/gioi-thieu", "https://shop.vn/tin-tuc/c"]); // one seat per section first
    assert.deepEqual(p.dropped, { junk: 1, dup: 1, over_limit: 1, robots: 0, external: 1 });
    assert.deepEqual(p.sections, [{ path: "/san-pham", kept: 1 }, { path: "/", kept: 1 }, { path: "/tin-tuc", kept: 1 }]); // equal counts keep the order they were chosen
    // the real case (super-mro.com, 22/11): many root category pages must not take every seat from the products
    const roots = Array.from({ length: 50 }, (_, i) => `https://shop.vn/danh-muc-${i}`);
    const products = Array.from({ length: 50 }, (_, i) => `https://shop.vn/san-pham/sp-${i}.html`);
    const q = planSite([...roots, ...products], { host: "shop.vn" }, [], 20);
    assert.equal(q.kept.filter((u) => u.includes("/san-pham/")).length, 10);
    assert.equal(sectionOf("https://shop.vn/san-pham/x.html"), "/san-pham");
    assert.equal(creditEstimate(200, 400), 80);
  });
  it("maps through robots + sitemap index (never another host's sitemap) + Tavily only when short", async () => {
    const files: Record<string, string> = {
      "https://shop.vn/robots.txt": "User-agent: *\nDisallow: /private\nSitemap: https://shop.vn/idx.xml\nSitemap: https://evil.vn/s.xml",
      "https://shop.vn/idx.xml": "<sitemapindex><sitemap><loc>https://shop.vn/p.xml</loc></sitemap></sitemapindex>",
      "https://shop.vn/p.xml": "<urlset><url><loc>https://shop.vn/san-pham/a</loc></url><url><loc>https://shop.vn/private/x</loc></url></urlset>",
    };
    const asked: string[] = [];
    let tav: Record<string, unknown> | null = null;
    const m = await mapSite("https://shop.vn/", { host: "shop.vn", exclude: ["/gio-hang"] }, 200, ctx, {
      get: async (u) => { asked.push(u); return files[u] ?? ""; },
      tavilyMap: async (b) => { tav = b; return { results: ["https://shop.vn/tin-tuc/b", "https://shop.vn/san-pham/a"], usage: { credits: 1 } }; },
    });
    assert.ok(!asked.includes("https://evil.vn/s.xml"));
    assert.deepEqual(m.disallow, ["/private"]);
    assert.equal(m.viaSitemap, 2);
    assert.equal(m.viaTavily, 1);
    assert.equal((tav as unknown as { allow_external: boolean }).allow_external, false);
    assert.deepEqual((tav as unknown as { exclude_paths: string[] }).exclude_paths, ["^/gio-hang(/.*)?$"]);
    assert.equal(m.reachable, true);
  });
});

describe("site-crawl (pure)", () => {
  it("a website row is a job; a page row is not (and the one-link reader skips website rows)", () => {
    const row = { entry_id: 512, ref_code: "LK-512", card: { url: "https://shop.vn/", web_kind: "site" }, meta: { status: "pending", folder: "60", crawl: { state: "queued" } } };
    const j = siteJobOf(row)!;
    assert.equal(j.host, "shop.vn");
    assert.equal(j.folder, "60");
    assert.equal(siteJobOf({ ...row, card: { url: "https://shop.vn/" } }), null);
    assert.deepEqual(waitingJobsOf([row as never]), []);
  });
  it("chooses the next step from the state and a pending button", () => {
    const now = new Date("2026-11-22T12:00:00Z");
    const w = (d: string, at = "2026-11-22T11:59:00Z") => ({ do: d as never, at });
    assert.equal(nextAction({ state: "queued" }, null, now), "map");
    assert.equal(nextAction({ state: "reading" }, null, now), "read");
    assert.equal(nextAction({ state: "reading" }, w("pause"), now), "pause");
    assert.equal(nextAction({ state: "reading", want_seen: "2026-11-22T11:59:00Z" }, w("pause"), now), "read"); // already acted on
    assert.equal(nextAction({ state: "paused" }, w("resume"), now), "resume");
    assert.equal(nextAction({ state: "paused", resume_at: "2026-11-22T11:00:00Z" }, null, now), "resume");
    assert.equal(nextAction({ state: "paused", resume_at: "2026-11-23T00:00:00Z" }, null, now), "wait");
    assert.equal(nextAction({ state: "mapped" }, w("start"), now), "start");
    assert.equal(nextAction({ state: "mapped" }, null, now), "wait");
    assert.equal(nextAction({ state: "reading" }, w("cancel"), now), "cancel");
    assert.equal(nextAction({ state: "done" }, w("cancel"), now), "wait");
  });
  it("the index note round-trips", () => {
    const plan = { run: 1, urls: ["https://shop.vn/a", "https://shop.vn/b", "https://shop.vn/c"], done: new Map([["https://shop.vn/a", "LK-9"], ["https://shop.vn/b", "!"]]) };
    const md = siteIndexMarkdown("https://shop.vn/", plan, { state: "reading", found: 5, dropped: { junk: 1, dup: 1, over_limit: 0, robots: 0, external: 0 } }, "22/11/2026 19:00");
    assert.match(md, /- \[x\] https:\/\/shop\.vn\/a · LK-9/);
    const back = parseSiteIndex(md, 1);
    assert.deepEqual(back.urls, plan.urls);
    assert.deepEqual([...back.done.entries()], [...plan.done.entries()]);
    assert.equal(sitePath("shop.vn"), "/link/shop.vn/_site.md");
  });
  it("builds the page card by code: title, first words, path + heading keywords", () => {
    const m = pageMetaOf({ url: "https://shop.vn/san-pham/may-mai-goc-makita-9553b-258x118x97-710.html", title: "Máy mài góc Makita", text: "# Máy mài góc Makita\n\nCông suất 710W, đá 100 mm." }, new Date("2026-11-22T12:00:00Z"));
    assert.equal(m.title, "Máy mài góc Makita");
    assert.match(String(m.about), /Công suất 710W/);
    assert.ok((m.keywords as string[]).includes("san pham"));
    assert.ok((m.keywords as string[]).some((k) => k.startsWith("may mai goc makita")));
    assert.equal(m.status, "done");
  });
});

describe("site-crawl (one job on a fake site)", () => {
  beforeEach(() => resetSiteCrawlForTest());
  const N = 23;
  const urls = Array.from({ length: N }, (_, i) => `https://shop.vn/san-pham/p${String(i).padStart(2, "0")}`);
  const files: Record<string, string> = { "https://shop.vn/sitemap.xml": `<urlset>${urls.map((u) => `<url><loc>${u}</loc></url>`).join("")}</urlset>` };

  function fakeSite() {
    let id = 600;
    const notes = new Map<string, string>(); // path ⇒ markdown
    const meta: Record<string, unknown>[] = [];
    const call = async (_s: unknown, name: string, args: Record<string, unknown>): Promise<HubMcpResult> => {
      if (name === "vault.write") {
        const path = String(args.path ?? `/link/shop.vn/${String((args.link as { url: string }).url).slice(-3)}.md`);
        notes.set(path, String(args.markdown));
        return ok({ id: `lib:${path}`, source_ref: `LK-${++id}@v1`, entry_id: id });
      }
      if (name === "vault.get") {
        const md = notes.get(String(args.id).slice(4)) ?? "";
        return md ? ok({ ref: "LK-512", markdown: md, next_offset: null }) : { ok: false, kind: "tool_error", status: 404, code: "vault_not_found", message: "x" } as unknown as HubMcpResult;
      }
      if (name === "journal.meta.set") meta.push(args);
      return ok({ entry_id: args.entry_id });
    };
    return { notes, meta, call };
  }
  const read = async (list: readonly string[]): Promise<Page[]> => list.filter((u) => !u.endsWith("p07")).map((u) => ({ url: u, title: `Trang ${u.slice(-3)}`, text: `# Trang ${u.slice(-3)}\n\n${"chữ ".repeat(80)}`, links: [], via: "tavily_extract" as const }));
  const deps = (call: (...a: never[]) => Promise<HubMcpResult>, now = () => new Date("2026-11-22T12:00:00Z")) => ({ call: call as never, read, map: { get: async (u: string) => files[u] ?? "", tavilyMap: async () => ({ results: [] }) }, tavilyAllowed: async () => true, now });
  const scope = { keyId: 0, accountId: "a1", principalHash: "h", turnId: "t" };
  const who = { accountId: "a1", ownerKey: "0|7" };
  const lastCrawl = (meta: Record<string, unknown>[]): Crawl => ((meta.filter((m) => (m.meta as Record<string, unknown>).crawl).at(-1)!.meta as Record<string, unknown>).crawl) as Crawl;
  const job = (crawl: Crawl, want: unknown = null) => siteJobOf({ entry_id: 512, ref_code: "LK-512", card: { url: "https://shop.vn/", web_kind: "site" }, meta: { status: "pending", folder: "60", crawl, crawl_want: want } })!;

  it("maps, reads in batches of 10, marks a failed page, and finishes", async () => {
    const s = fakeSite();
    const d = deps(s.call);
    let c: Crawl = { state: "queued", limit: 200, run: 1, scope: { host: "shop.vn" } };
    assert.equal(await stepSiteCrawl(job(c), scope, who, d), "reading");
    c = lastCrawl(s.meta);
    assert.equal(c.kept, N);
    assert.equal(c.queued, N);
    assert.ok(s.notes.has("/link/shop.vn/_site.md"));
    let state: string = c.state;
    for (let i = 0; i < 5 && state !== "done"; i++) {
      state = await stepSiteCrawl(job(c), scope, who, d);
      c = lastCrawl(s.meta);
    }
    assert.equal(state, "done");
    assert.equal(c.stored, N - 1);
    assert.equal(c.failed, 1);
    assert.equal(c.queued, 0);
    assert.equal(c.last!.length, 5);
    assert.match(s.notes.get("/link/shop.vn/_site.md")!, /- \[!\] https:\/\/shop\.vn\/san-pham\/p07 · lỗi/);
    const statuses = s.meta.map((m) => (m.meta as Record<string, unknown>).status).filter(Boolean);
    assert.equal(statuses.at(-1), "done");
    const pageMeta = s.meta.find((m) => (m.meta as Record<string, unknown>).by);
    assert.equal(((pageMeta!.meta as Record<string, unknown>).by as { op: string }).op, "site.read");
    assert.ok(SITE_BATCH === 10);
  });

  it("pause, resume and cancel follow the person's button and acknowledge it", async () => {
    const s = fakeSite();
    const d = deps(s.call);
    await stepSiteCrawl(job({ state: "queued", limit: 200, run: 1, scope: { host: "shop.vn" } }), scope, who, d);
    let c = lastCrawl(s.meta);
    assert.equal(await stepSiteCrawl(job(c, { do: "pause", at: "2026-11-22T12:00:30Z" }), scope, who, d), "paused");
    c = lastCrawl(s.meta);
    assert.equal(c.want_seen, "2026-11-22T12:00:30Z");
    assert.equal(await stepSiteCrawl(job(c, { do: "pause", at: "2026-11-22T12:00:30Z" }), scope, who, d), "paused"); // nothing new
    assert.equal(await stepSiteCrawl(job(c, { do: "resume", at: "2026-11-22T12:01:00Z" }), scope, who, d), "reading");
    c = lastCrawl(s.meta);
    assert.equal(await stepSiteCrawl(job(c, { do: "cancel", at: "2026-11-22T12:02:00Z" }), scope, who, d), "cancelled");
    assert.equal((s.meta.at(-1)!.meta as Record<string, unknown>).status, "skipped");
  });

  it("a restart reads the index back and loses at most the batches since the last index rewrite", async () => {
    const s = fakeSite();
    const d = deps(s.call);
    await stepSiteCrawl(job({ state: "queued", limit: 200, run: 1, scope: { host: "shop.vn" } }), scope, who, d);
    let c = lastCrawl(s.meta);
    await stepSiteCrawl(job(c), scope, who, d); // batch 1 (in memory, index not rewritten yet)
    c = lastCrawl(s.meta);
    // the index note is rewritten with what is known so far, then the process "restarts"
    const plan = parseSiteIndex(s.notes.get("/link/shop.vn/_site.md")!, 1);
    assert.equal(plan.done.size, 0); // written after mapping only
    resetSiteCrawlForTest();
    const readAgain: string[] = [];
    const d2 = { ...d, read: async (list: readonly string[]) => { readAgain.push(...list); return read(list); } };
    await stepSiteCrawl(job(c), scope, who, d2);
    assert.equal(readAgain.length, SITE_BATCH); // the index had no done marks ⇒ the first batch is read again — at most one batch lost
  });

  it("a site that answers nothing fails with an honest code", async () => {
    const s = fakeSite();
    const d = { ...deps(s.call), map: { get: async () => "", tavilyMap: async () => ({ results: [] }) } };
    assert.equal(await stepSiteCrawl(job({ state: "queued", limit: 200, run: 1, scope: { host: "shop.vn" } }), scope, who, d), "failed");
    assert.deepEqual(lastCrawl(s.meta).error, { code: "site_unreachable" });
  });

  it("robots.txt that blocks everything stops before any page", async () => {
    const s = fakeSite();
    const d = { ...deps(s.call), map: { get: async (u: string) => (u.endsWith("robots.txt") ? "User-agent: *\nDisallow: /\n" : ""), tavilyMap: async () => ({ results: [] }) } };
    assert.equal(await stepSiteCrawl(job({ state: "queued", limit: 200, run: 1, scope: { host: "shop.vn" } }), scope, who, d), "failed");
    assert.deepEqual(lastCrawl(s.meta).error, { code: "site_robots_blocked" });
  });
});
