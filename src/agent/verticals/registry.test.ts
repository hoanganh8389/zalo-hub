// @axis twin-agent-axis@1 mode vertical
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { searchWebResolved, urlInDomains, withSiteTerms, rangeStartDate } from "../../shared/web-search-providers.js";
import { GENERATED_ALLOWLISTS } from "./allowlists.generated.js";
import { VERTICALS, resolveVertical, withDisclaimer } from "./registry.js";
import { listAvailableTools } from "../tools/tool-registry.js";
import type { TurnAxis } from "../turn-axis.js";

/**
 * PHASE-0.89 S89-B1/B2/B3 (brain-vertical@1, doc 41): the recipes are plain data - role gate, tool narrowing, allowlist that holds
 * on EVERY search path (native parameter, site: terms, and a final filter), disclaimer added by the cell.
 */

const mkFetch = (rows: { title: string; url: string; content?: string }[], seen: { url?: string; body?: Record<string, unknown> }) =>
  (async (url: string, init?: RequestInit) => {
    seen.url = String(url);
    seen.body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    return new Response(JSON.stringify({ results: rows }), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;

describe("brain-vertical@1 registry", () => {
  it("13 recipes of doc 41 §2 (+ Brain Chat has none); ids unique; every recipe lists tools", () => {
    const ids = VERTICALS.map((v) => v.id).sort();
    assert.deepEqual(ids, ["astro", "company", "deep", "gov", "law", "med", "nutri", "products", "quick", "scholar", "social", "tax", "woo_bizops"].sort());
    assert.equal(new Set(ids).size, ids.length);
    for (const v of VERTICALS) assert.ok(v.allow.length > 0 && v.instruction.length > 20, v.id);
  });

  it("search verticals carry the generated allowlist of the PHP class (law 15, gov weekly, med 33)", () => {
    const by = (id: string) => VERTICALS.find((v) => v.id === id)!;
    assert.equal(by("law").search!.domains!.length, GENERATED_ALLOWLISTS.law!.domains.length);
    assert.ok(by("law").search!.domains!.includes("thuvienphapluat.vn") && by("law").search!.domains!.includes("vbpl.vn"));
    assert.equal(by("gov").search!.time, "week");
    assert.equal(by("med").search!.domains!.length, 33);
    assert.equal(by("quick").search, undefined, "quick searches the open web");
  });

  it("role gate: a customer never gets an owner vertical; astro is owner only; unknown id refused", () => {
    assert.deepEqual(resolveVertical("woo_bizops", "customer"), { ok: false, code: "vertical_forbidden" });
    assert.deepEqual(resolveVertical("deep", "customer"), { ok: false, code: "vertical_forbidden" });
    assert.deepEqual(resolveVertical("astro", "staff"), { ok: false, code: "vertical_forbidden" });
    assert.equal(resolveVertical("astro", "owner").ok, true);
    assert.equal(resolveVertical("law", "customer").ok, true);
    assert.deepEqual(resolveVertical("zzz", "owner"), { ok: false, code: "vertical_unknown" });
  });

  it("disclaimer: added once by the cell, not when the marker is already there, never on an empty answer", () => {
    const law = resolveVertical("law", "customer");
    assert.ok(law.ok);
    const out = withDisclaimer("Điều 5 quy định…", law.vertical);
    assert.match(out, /📜 \*Thông tin tham khảo/);
    assert.equal(withDisclaimer(out, law.vertical), out, "idempotent");
    assert.equal(withDisclaimer("", law.vertical), "");
    assert.equal(withDisclaimer("x", resolveVertical("quick", "owner").ok ? undefined : undefined), "x");
  });

  it("the tool schema of a turn is exactly the recipe's allow list (site MCP tools are not in it)", () => {
    const law = resolveVertical("law", "customer");
    assert.ok(law.ok);
    const axis = { role: "customer", modes: [], capture: { files: false, remember: false }, vertical: law.vertical } as unknown as TurnAxis;
    const keys = listAvailableTools({ agent: { disabledTools: [] } as never, account: { disabledTools: [] } }, { axis, noZalo: true }).map((t) => t.key).sort();
    assert.deepEqual(keys, ["get_datetime", "web_fetch", "web_search"].sort());
    const woo = resolveVertical("woo_bizops", "owner");
    assert.ok(woo.ok);
    const ownerAxis = { role: "owner", modes: ["sales", "orders", "customers", "stock"], capture: { files: false, remember: false }, vertical: woo.vertical } as unknown as TurnAxis;
    const wooKeys = listAvailableTools({ agent: { disabledTools: [] } as never, account: { disabledTools: [] } }, { axis: ownerAxis, noZalo: true }).map((t) => t.key);
    assert.ok(wooKeys.includes("biz_sales") && !wooKeys.includes("web_search"), "no web in the business-numbers mode");
  });
});

describe("web_search domain allowlist + freshness (S89-B3)", () => {
  it("helpers: subdomain match, www, bad URL, site: terms capped at 6, start date", () => {
    assert.ok(urlInDomains("https://www.vbpl.vn/x", ["vbpl.vn"]));
    assert.ok(urlInDomains("https://tintuc.vbpl.vn/x", ["VBPL.vn"]));
    assert.ok(!urlInDomains("https://evilvbpl.vn/x", ["vbpl.vn"]), "suffix without a dot boundary does not match");
    assert.ok(!urlInDomains("not a url", ["vbpl.vn"]));
    assert.equal(withSiteTerms("q", ["a.vn", "https://b.vn/path"]), "q (site:a.vn OR site:b.vn)");
    assert.equal(withSiteTerms("q", Array.from({ length: 9 }, (_, i) => `d${i}.vn`)).split("site:").length - 1, 6);
    assert.equal(withSiteTerms("q", undefined), "q");
    assert.equal(rangeStartDate("week", new Date("2026-10-10T00:00:00Z")), "2026-10-03");
  });

  it("Tavily receives include_domains + time_range natively; results off the list are dropped anyway", async () => {
    const seen: { url?: string; body?: Record<string, unknown> } = {};
    const rows = [
      { title: "VB", url: "https://vbpl.vn/a", content: "ok" },
      { title: "Blog", url: "https://blog.example.com/b", content: "no" },
    ];
    const r = await searchWebResolved("luật lao động", { maxResults: 5, tavilyApiKey: "k", includeDomains: ["vbpl.vn", "congbao.chinhphu.vn"], timeRange: "year", fetchFn: mkFetch(rows, seen) });
    assert.deepEqual(seen.body!.include_domains, ["vbpl.vn", "congbao.chinhphu.vn"]);
    assert.equal(seen.body!.time_range, "year");
    assert.deepEqual(r.results.map((x) => x.url), ["https://vbpl.vn/a"], "a provider that ignored the parameter is filtered");
  });

  it("Exa and Linkup get their own parameter names; no domains ⇒ nothing added (open web unchanged)", async () => {
    const e: { url?: string; body?: Record<string, unknown> } = {};
    await searchWebResolved("q", { maxResults: 3, exaApiKey: "k", includeDomains: ["a.vn"], timeRange: "month", fetchFn: mkFetch([{ title: "t", url: "https://a.vn/x" }], e) });
    assert.deepEqual(e.body!.includeDomains, ["a.vn"]);
    assert.match(String(e.body!.startPublishedDate), /^\d{4}-\d{2}-\d{2}$/);
    const l: { url?: string; body?: Record<string, unknown> } = {};
    await searchWebResolved("q", { maxResults: 3, linkupApiKey: "k", includeDomains: ["a.vn"], timeRange: "week", fetchFn: mkFetch([{ title: "t", url: "https://a.vn/x" }], l) });
    assert.deepEqual(l.body!.includeDomains, ["a.vn"]);
    assert.match(String(l.body!.fromDate), /^\d{4}-\d{2}-\d{2}$/);
    const open: { url?: string; body?: Record<string, unknown> } = {};
    await searchWebResolved("q", { maxResults: 3, tavilyApiKey: "k", fetchFn: mkFetch([{ title: "t", url: "https://z.com/x" }], open) });
    assert.equal("include_domains" in open.body!, false);
    assert.equal("time_range" in open.body!, false);
  });
});
