import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "./test-env-setup.js";

let dataDir: string;
let providers: typeof import("./web-search-providers.js");

before(async () => {
  dataDir = setupTestEnv();
  providers = await import("./web-search-providers.js");
});

after(() => cleanupTestEnv(dataDir));

// Trích từ HTML thật của html.duckduckgo.com (rút gọn) - đúng selector result__a
const DDG_HTML = `
<div class="result results_links results_links_deep web-result">
  <h2 class="result__title">
    <a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fvnexpress.net%2Ftin-tuc&amp;rut=abc123">Tin tức <b>mới nhất</b></a>
  </h2>
  <a class="result__snippet" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fvnexpress.net%2Ftin-tuc">Báo <b>VnExpress</b> - tin nhanh &amp; nóng</a>
</div>
<div class="result">
  <a rel="nofollow" class="result__a" href="https://tuoitre.vn/">Tuổi Trẻ Online</a>
  <a class="result__snippet" href="https://tuoitre.vn/">Tin tức 24h</a>
</div>`;

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

describe("parseDdgHtml + unwrapDdgRedirect", () => {
  it("bóc title/url/snippet, giải redirect uddg về URL thật", () => {
    const results = providers.parseDdgHtml(DDG_HTML, 5);
    assert.equal(results.length, 2);
    assert.deepEqual(results[0], {
      title: "Tin tức mới nhất",
      url: "https://vnexpress.net/tin-tuc",
      snippet: "Báo VnExpress - tin nhanh & nóng",
    });
    assert.equal(results[1]!.url, "https://tuoitre.vn/");
  });

  it("tôn trọng maxResults", () => {
    assert.equal(providers.parseDdgHtml(DDG_HTML, 1).length, 1);
  });

  it("HTML không có kết quả trả mảng rỗng, không throw", () => {
    assert.deepEqual(providers.parseDdgHtml("<html><body>No results.</body></html>", 5), []);
  });

  it("unwrapDdgRedirect giữ nguyên URL thường", () => {
    assert.equal(providers.unwrapDdgRedirect("https://tuoitre.vn/"), "https://tuoitre.vn/");
  });
});

describe("searchWeb - chuỗi provider", () => {
  it("không có key Brave: đi thẳng DuckDuckGo bằng POST form (GET bị challenge)", async () => {
    const calls: { url: string; method?: string; body?: string }[] = [];
    const fetchFn = (async (url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      calls.push({ url: String(url), method: init?.method, body: String(init?.body ?? "") });
      return new Response(DDG_HTML);
    }) as typeof fetch;

    const results = await providers.searchWeb("tin tức", { maxResults: 5, fetchFn });
    assert.equal(results.length, 2);
    assert.equal(calls.length, 1);
    assert.match(calls[0]!.url, /duckduckgo\.com/);
    assert.equal(calls[0]!.method, "POST", "GET trần bị DDG trả trang challenge");
    assert.match(calls[0]!.body!, /q=tin/);
  });

  it("có key Brave: Brave trước, map đúng kết quả", async () => {
    const urls: string[] = [];
    const fetchFn = (async (url: Parameters<typeof fetch>[0]) => {
      urls.push(String(url));
      return jsonResponse({
        web: { results: [{ title: "Kết quả <b>Brave</b>", url: "https://a.vn", description: "mô tả" }] },
      });
    }) as typeof fetch;

    const results = await providers.searchWeb("q", { maxResults: 5, braveApiKey: "key", fetchFn });
    assert.deepEqual(results, [{ title: "Kết quả Brave", url: "https://a.vn", snippet: "mô tả" }]);
    assert.match(urls[0]!, /api\.search\.brave\.com/);
  });

  it("Brave lỗi (hết quota 429) thì rơi về DuckDuckGo, không throw", async () => {
    const fetchFn = (async (url: Parameters<typeof fetch>[0]) => {
      if (String(url).includes("brave")) return new Response("quota", { status: 429 });
      return new Response(DDG_HTML);
    }) as typeof fetch;

    const results = await providers.searchWeb("q", { maxResults: 5, braveApiKey: "key", fetchFn });
    assert.equal(results.length, 2, "phải có kết quả từ DDG dù Brave chết");
  });

  it("mọi provider chết: trả mảng rỗng để tool tự diễn giải, không ném ra agent", async () => {
    const fetchFn = (async () => new Response("die", { status: 500 })) as typeof fetch;
    const results = await providers.searchWeb("q", { maxResults: 5, braveApiKey: "key", fetchFn });
    assert.deepEqual(results, []);
  });
});

describe("searchWeb - Tavily/Exa ưu tiên TRƯỚC cả Brave", () => {
  it("có key Tavily: gọi Tavily trước, map đúng kết quả, không đụng Brave/DDG", async () => {
    const urls: string[] = [];
    const fetchFn = (async (url: Parameters<typeof fetch>[0]) => {
      urls.push(String(url));
      return jsonResponse({ results: [{ title: "Kết quả <b>Tavily</b>", url: "https://a.vn", content: "mô tả" }] });
    }) as typeof fetch;

    const results = await providers.searchWeb("q", {
      maxResults: 5,
      tavilyApiKey: "key",
      braveApiKey: "key-brave",
      fetchFn,
    });
    assert.deepEqual(results, [{ title: "Kết quả Tavily", url: "https://a.vn", snippet: "mô tả" }]);
    assert.equal(urls.length, 1, "có kết quả từ Tavily rồi thì KHÔNG được đụng tới Brave");
    assert.match(urls[0]!, /api\.tavily\.com/);
  });

  it("có key Exa (không có Tavily): gọi Exa, dùng highlights làm snippet", async () => {
    const fetchFn = (async () =>
      jsonResponse({
        results: [{ title: "Kết quả Exa", url: "https://b.vn", highlights: ["đoạn liên quan nhất"] }],
      })) as typeof fetch;

    const results = await providers.searchWeb("q", { maxResults: 5, exaApiKey: "key", fetchFn });
    assert.deepEqual(results, [{ title: "Kết quả Exa", url: "https://b.vn", snippet: "đoạn liên quan nhất" }]);
  });

  it("có CẢ Tavily lẫn Exa: Tavily thử trước, Exa chỉ thử khi Tavily rỗng/lỗi", async () => {
    const calls: string[] = [];
    const fetchFn = (async (url: Parameters<typeof fetch>[0]) => {
      const u = String(url);
      calls.push(u);
      if (u.includes("tavily")) return jsonResponse({ results: [] }); // rỗng, không phải lỗi
      return jsonResponse({ results: [{ title: "Exa", url: "https://c.vn", highlights: [] }] });
    }) as typeof fetch;

    const results = await providers.searchWeb("q", { maxResults: 5, tavilyApiKey: "k1", exaApiKey: "k2", fetchFn });
    assert.equal(results.length, 1);
    assert.deepEqual(calls.map((u) => (u.includes("tavily") ? "tavily" : "exa")), ["tavily", "exa"]);
  });

  it("Tavily lỗi (hết quota) thì rơi xuống Exa, không rơi thẳng DuckDuckGo khi Exa còn dùng được", async () => {
    const fetchFn = (async (url: Parameters<typeof fetch>[0]) => {
      const u = String(url);
      if (u.includes("tavily")) return new Response("hết quota", { status: 429 });
      if (u.includes("exa")) return jsonResponse({ results: [{ title: "Exa cứu", url: "https://d.vn", highlights: [] }] });
      throw new Error("KHÔNG được gọi tới DDG khi Exa còn sống");
    }) as typeof fetch;

    const results = await providers.searchWeb("q", { maxResults: 5, tavilyApiKey: "k1", exaApiKey: "k2", fetchFn });
    assert.equal(results[0]!.title, "Exa cứu");
  });

  it("có key Linkup (không có Tavily/Exa): gọi Linkup, map đúng field name/content", async () => {
    const urls: string[] = [];
    const fetchFn = (async (url: Parameters<typeof fetch>[0]) => {
      urls.push(String(url));
      return jsonResponse({ results: [{ name: "Kết quả <b>Linkup</b>", url: "https://e.vn", content: "mô tả" }] });
    }) as typeof fetch;

    const results = await providers.searchWeb("q", { maxResults: 5, linkupApiKey: "key", fetchFn });
    assert.deepEqual(results, [{ title: "Kết quả Linkup", url: "https://e.vn", snippet: "mô tả" }]);
    assert.match(urls[0]!, /api\.linkup\.so/);
  });

  it("Tavily VÀ Exa đều lỗi thì rơi xuống Linkup rồi Brave rồi DuckDuckGo như cũ", async () => {
    const fetchFn = (async (url: Parameters<typeof fetch>[0]) => {
      const u = String(url);
      if (u.includes("tavily") || u.includes("api.exa.ai")) return new Response("lỗi", { status: 500 });
      if (u.includes("linkup")) return new Response("lỗi", { status: 500 });
      if (u.includes("brave")) return new Response("lỗi", { status: 500 });
      return new Response(DDG_HTML);
    }) as typeof fetch;

    const results = await providers.searchWeb("q", {
      maxResults: 5,
      tavilyApiKey: "k1",
      exaApiKey: "k2",
      linkupApiKey: "k3",
      braveApiKey: "k4",
      fetchFn,
    });
    assert.equal(results.length, 2, "phải rớt hết xuống DuckDuckGo");
  });

  it("Tavily/Exa lỗi nhưng Linkup còn sống -> dùng Linkup, KHÔNG rơi thẳng Brave/DDG", async () => {
    const fetchFn = (async (url: Parameters<typeof fetch>[0]) => {
      const u = String(url);
      if (u.includes("tavily") || u.includes("api.exa.ai")) return new Response("lỗi", { status: 500 });
      if (u.includes("linkup")) return jsonResponse({ results: [{ name: "Linkup cứu", url: "https://f.vn", content: "" }] });
      throw new Error("KHÔNG được gọi tới Brave/DDG khi Linkup còn sống");
    }) as typeof fetch;

    const results = await providers.searchWeb("q", {
      maxResults: 5,
      tavilyApiKey: "k1",
      exaApiKey: "k2",
      linkupApiKey: "k3",
      braveApiKey: "k4",
      fetchFn,
    });
    assert.equal(results[0]!.title, "Linkup cứu");
  });

  it("sau=true: Tavily gửi search_depth 'advanced', Linkup gửi depth 'deep'", async () => {
    let tavilyBody: Record<string, unknown> = {};
    const fetchFn = (async (url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      tavilyBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return jsonResponse({ results: [] }); // rỗng để chain rơi xuống Linkup
    }) as typeof fetch;

    await providers.searchWeb("q", { maxResults: 5, tavilyApiKey: "k1", fetchFn, sau: true });
    assert.equal(tavilyBody.search_depth, "advanced");

    let linkupBody: Record<string, unknown> = {};
    const fetchFn2 = (async (_u: unknown, init?: Parameters<typeof fetch>[1]) => {
      linkupBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return jsonResponse({ results: [] });
    }) as typeof fetch;
    await providers.searchWeb("q", { maxResults: 5, linkupApiKey: "k1", fetchFn: fetchFn2, sau: true });
    assert.equal(linkupBody.depth, "deep");
  });

  it("sau để trống hoặc false: Tavily gửi 'basic', Linkup gửi 'standard' (mặc định cũ)", async () => {
    let tavilyBody: Record<string, unknown> = {};
    const fetchFn = (async (_u: unknown, init?: Parameters<typeof fetch>[1]) => {
      tavilyBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return jsonResponse({ results: [] });
    }) as typeof fetch;
    await providers.searchWeb("q", { maxResults: 5, tavilyApiKey: "k1", fetchFn });
    assert.equal(tavilyBody.search_depth, "basic");

    let linkupBody: Record<string, unknown> = {};
    const fetchFn2 = (async (_u: unknown, init?: Parameters<typeof fetch>[1]) => {
      linkupBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return jsonResponse({ results: [] });
    }) as typeof fetch;
    await providers.searchWeb("q", { maxResults: 5, linkupApiKey: "k1", fetchFn: fetchFn2, sau: false });
    assert.equal(linkupBody.depth, "standard");
  });

  it("sau=true KHÔNG đổi body của Exa - chưa xác nhận Exa có tham số độ sâu tương đương", async () => {
    let exaBody: Record<string, unknown> = {};
    const fetchFn = (async (_u: unknown, init?: Parameters<typeof fetch>[1]) => {
      exaBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return jsonResponse({ results: [] });
    }) as typeof fetch;
    await providers.searchWeb("q", { maxResults: 5, exaApiKey: "k1", fetchFn, sau: true });
    assert.deepEqual(exaBody.contents, { highlights: true });
  });

  it("nhiều key Tavily (dùng chung ô nhiều dòng) - key đầu 429 hết hạn mức -> tự xoay sang key kế tiếp CỦA ĐÚNG TAVILY, không rơi thẳng xuống Exa", async () => {
    const goiVoiKey: string[] = [];
    const fetchFn = (async (_u: unknown, init?: Parameters<typeof fetch>[1]) => {
      const key = String((init?.headers as Record<string, string>).Authorization).replace("Bearer ", "");
      goiVoiKey.push(key);
      if (key === "key-het-han") return new Response(JSON.stringify({ error: "quota" }), { status: 429 });
      return jsonResponse({ results: [{ title: "OK", url: "https://x.vn", content: "" }] });
    }) as typeof fetch;

    const results = await providers.searchWeb("q", {
      maxResults: 5,
      tavilyApiKey: "key-het-han\nkey-con-song",
      fetchFn,
    });

    assert.deepEqual(goiVoiKey, ["key-het-han", "key-con-song"]);
    assert.equal(results[0]!.title, "OK");
  });

  it("Tavily lỗi 400 (nội dung sai, KHÔNG phải hết hạn mức) -> KHÔNG xoay key, rơi thẳng xuống Exa như trước", async () => {
    let tavilyGoi = 0;
    const fetchFn = (async (url: Parameters<typeof fetch>[0]) => {
      const u = String(url);
      if (u.includes("tavily")) {
        tavilyGoi++;
        return new Response(JSON.stringify({ error: "bad request" }), { status: 400 });
      }
      return jsonResponse({ results: [{ title: "Exa cứu", url: "https://y.vn", highlights: [] }] });
    }) as typeof fetch;

    const results = await providers.searchWeb("q", {
      maxResults: 5,
      tavilyApiKey: "key-1\nkey-2",
      exaApiKey: "key-exa",
      fetchFn,
    });
    assert.equal(tavilyGoi, 1, "400 xảy ra giống hệt mọi key nên không nên thử key-2");
    assert.equal(results[0]!.title, "Exa cứu");
  });

  it("Linkup nhiều key: key đầu 403 -> xoay key kế tiếp, đúng cùng cơ chế Tavily", async () => {
    const goiVoiKey: string[] = [];
    const fetchFn = (async (_u: unknown, init?: Parameters<typeof fetch>[1]) => {
      const key = String((init?.headers as Record<string, string>).Authorization).replace("Bearer ", "");
      goiVoiKey.push(key);
      if (key === "linkup-het-han") return new Response("forbidden", { status: 403 });
      return jsonResponse({ results: [{ name: "Linkup OK", url: "https://z.vn", content: "" }] });
    }) as typeof fetch;

    const results = await providers.searchWeb("q", {
      maxResults: 5,
      linkupApiKey: "linkup-het-han\nlinkup-con-song",
      fetchFn,
    });
    assert.deepEqual(goiVoiKey, ["linkup-het-han", "linkup-con-song"]);
    assert.equal(results[0]!.title, "Linkup OK");
  });

  it("không truyền key Tavily/Exa/Linkup: hành vi cũ giữ nguyên, không gọi 3 provider này", async () => {
    const urls: string[] = [];
    const fetchFn = (async (url: Parameters<typeof fetch>[0]) => {
      urls.push(String(url));
      return new Response(DDG_HTML);
    }) as typeof fetch;

    await providers.searchWeb("q", { maxResults: 5, fetchFn });
    assert.ok(!urls.some((u) => u.includes("tavily") || u.includes("exa") || u.includes("linkup")));
  });
});

describe("searchWeb - 3 tầng dự phòng keyless thêm (ddg-lite/bing-rss/searxng)", () => {
  const DDG_LITE_HTML = `
<table><tr><td>
  <a class="result-link" href="https://vd.test/bai">Bài viết mẫu</a>
</td></tr>
<tr><td class="result-snippet">Mô tả bài viết mẫu</td></tr></table>`;

  const BING_RSS_XML = `<?xml version="1.0"?><rss><channel><title>tin tuc - Bing</title>
  <item><title>Tin Bing</title><link>https://bing-vd.test/bai</link><description>Mô tả Bing</description></item>
  </channel></rss>`;

  const SEARXNG_JSON = { results: [{ title: "Kết quả SearXNG", url: "https://sx.test/bai", content: "Mô tả SearXNG" }] };

  it("html.duckduckgo.com + DDG Lite đều rỗng -> rơi xuống Bing RSS", async () => {
    const fetchFn = (async (url: Parameters<typeof fetch>[0]) => {
      const u = String(url);
      if (u.includes("bing.com")) return new Response(BING_RSS_XML);
      return new Response("<html><body>không có kết quả</body></html>");
    }) as typeof fetch;

    const results = await providers.searchWeb("tin tuc", { maxResults: 5, fetchFn });
    assert.equal(results.length, 1);
    assert.equal(results[0]!.title, "Tin Bing");
  });

  it("Bing trả feed KHÔNG liên quan (bot-check) thì bị coi là lỗi, rơi xuống SearXNG", async () => {
    const bingRac = `<?xml version="1.0"?><rss><channel><title>trang chu Bing</title>
      <item><title>Rác không liên quan</title><link>https://rac.test</link></item></channel></rss>`;
    const fetchFn = (async (url: Parameters<typeof fetch>[0]) => {
      const u = String(url);
      if (u.includes("bing.com")) return new Response(bingRac);
      if (u.includes("searx")) return new Response(JSON.stringify(SEARXNG_JSON), { headers: { "content-type": "application/json" } });
      return new Response("<html><body>không có kết quả</body></html>");
    }) as typeof fetch;

    const results = await providers.searchWeb("cau hoi rieng", { maxResults: 5, fetchFn });
    assert.equal(results.length, 1);
    assert.equal(results[0]!.title, "Kết quả SearXNG");
  });

  it("chỉ DDG Lite có kết quả (html.duckduckgo.com rỗng) -> dùng DDG Lite", async () => {
    const fetchFn = (async (url: Parameters<typeof fetch>[0]) => {
      const u = String(url);
      if (u.includes("lite.duckduckgo.com")) return new Response(DDG_LITE_HTML);
      if (u.includes("html.duckduckgo.com")) return new Response("<html><body>không có kết quả</body></html>");
      return new Response("die", { status: 500 });
    }) as typeof fetch;

    const results = await providers.searchWeb("tin tuc", { maxResults: 5, fetchFn });
    assert.equal(results.length, 1);
    assert.equal(results[0]!.url, "https://vd.test/bai");
  });
});
