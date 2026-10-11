import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import { ketQuaThanhCong, loiCuaTool } from "./tool-failure-result-test-helper.js";

/**
 * 6 tool nghiên cứu mới (arXiv, Scholar, GitHub, StackExchange, Hacker News,
 * Wikipedia) - đúng nếp `web-tools-failure-marking.test.ts`: kiểm CẢ HAI CHIỀU,
 * hỏng phải đánh dấu `ketQuaLoi`, thành công phải là chuỗi trần có bọc
 * `wrapUntrustedContent`. Không chạm mạng thật - thay `globalThis.fetch`.
 */

let dataDir: string;
let database: typeof import("../../conversation/database.js");
let arxivTool: typeof import("./search-arxiv-tool.js");
let scholarTool: typeof import("./search-scholar-tool.js");
let githubTool: typeof import("./search-github-tool.js");
let stackTool: typeof import("./search-stackexchange-tool.js");
let hnTool: typeof import("./search-hackernews-tool.js");
let wikiTool: typeof import("./search-wikipedia-tool.js");

const fetchThat = globalThis.fetch;

before(async () => {
  dataDir = setupTestEnv();
  database = await import("../../conversation/database.js");
  arxivTool = await import("./search-arxiv-tool.js");
  scholarTool = await import("./search-scholar-tool.js");
  githubTool = await import("./search-github-tool.js");
  stackTool = await import("./search-stackexchange-tool.js");
  hnTool = await import("./search-hackernews-tool.js");
  wikiTool = await import("./search-wikipedia-tool.js");
});

after(async () => {
  globalThis.fetch = fetchThat;
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

/* eslint-disable @typescript-eslint/no-explicit-any */
const chay = (tool: unknown, input: unknown): Promise<unknown> => (tool as any).execute(input, {});

/** ctx tối thiểu - 6 tool này không gửi tin, chỉ cần account/message để ghi usage (Z4.6) */
const ctx = { account: { id: "acc-research", tenantId: 0, disabledTools: [] }, message: { threadId: "t-research" } } as never;

const datFetch = (body: unknown, ok = true, status = ok ? 200 : 500) => {
  globalThis.fetch = (async () =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    })) as unknown as typeof fetch;
};

const ARXIV_XML_RONG = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"></feed>`;
const ARXIV_XML_CO_1 = `<?xml version="1.0"?><feed>
  <entry>
    <title>Attention Is All You Need</title>
    <summary>We propose a new architecture.</summary>
    <published>2017-06-12T00:00:00Z</published>
    <link href="http://arxiv.org/abs/1706.03762" />
  </entry>
</feed>`;

describe("search_arxiv - đánh dấu đúng cả hai chiều", () => {
  it("feed rỗng -> nhánh HỎNG có đánh dấu", async () => {
    datFetch(ARXIV_XML_RONG);
    const ra = await chay(arxivTool.createSearchArxivTool(ctx), { query: "chu de la" });
    assert.match(loiCuaTool(ra), /Không tìm thấy bài báo/);
  });

  it("HTTP lỗi -> nhánh HỎNG có đánh dấu, KHÔNG ném", async () => {
    datFetch("", false);
    const ra = await chay(arxivTool.createSearchArxivTool(ctx), { query: "chu de la" });
    assert.ok(loiCuaTool(ra).length > 0);
  });

  it("có kết quả -> chuỗi trần, có bọc chống prompt injection", async () => {
    datFetch(ARXIV_XML_CO_1);
    const ra = await chay(arxivTool.createSearchArxivTool(ctx), { query: "attention" });
    const text = ketQuaThanhCong(ra);
    assert.match(text, /Attention Is All You Need/);
    assert.match(text, /noi_dung_ngoai/);
  });
});

describe("search_scholar - đánh dấu đúng cả hai chiều", () => {
  it("cả 3 nguồn đều rỗng -> nhánh HỎNG có đánh dấu", async () => {
    datFetch({ data: [] });
    const ra = await chay(scholarTool.createSearchScholarTool(ctx), { query: "chu de la" });
    assert.match(loiCuaTool(ra), /Không tìm thấy bài báo học thuật/);
  });

  it("Semantic Scholar có kết quả -> chuỗi trần", async () => {
    datFetch({ data: [{ title: "Deep Learning", url: "https://x.test/p", year: 2020, authors: [{ name: "A" }] }] });
    const ra = await chay(scholarTool.createSearchScholarTool(ctx), { query: "deep learning" });
    const text = ketQuaThanhCong(ra);
    assert.match(text, /Deep Learning/);
  });
});

describe("search_github - đánh dấu đúng cả hai chiều", () => {
  it("không có item -> nhánh HỎNG có đánh dấu", async () => {
    datFetch({ items: [] });
    const ra = await chay(githubTool.createSearchGithubTool(ctx), { query: "khong-ton-tai" });
    assert.match(loiCuaTool(ra), /Không tìm thấy repository/);
  });

  it("HTTP lỗi -> nhánh HỎNG có đánh dấu", async () => {
    datFetch("", false);
    const ra = await chay(githubTool.createSearchGithubTool(ctx), { query: "zca-js" });
    assert.ok(loiCuaTool(ra).length > 0);
  });

  it("có repo -> chuỗi trần", async () => {
    datFetch({ items: [{ full_name: "zca/js", html_url: "https://github.com/zca/js", stargazers_count: 5 }] });
    const ra = await chay(githubTool.createSearchGithubTool(ctx), { query: "zca-js" });
    assert.match(ketQuaThanhCong(ra), /zca\/js/);
  });
});

describe("search_stackexchange - đánh dấu đúng cả hai chiều", () => {
  it("không có item -> nhánh HỎNG có đánh dấu", async () => {
    datFetch({ items: [] });
    const ra = await chay(stackTool.createSearchStackExchangeTool(ctx), { query: "loi la" });
    assert.match(loiCuaTool(ra), /Không tìm thấy câu hỏi/);
  });

  it("có câu hỏi -> chuỗi trần", async () => {
    datFetch({ items: [{ title: "Fix TypeError", link: "https://so.test/q/1", is_answered: true, score: 10, answer_count: 2 }] });
    const ra = await chay(stackTool.createSearchStackExchangeTool(ctx), { query: "TypeError" });
    assert.match(ketQuaThanhCong(ra), /Fix TypeError/);
  });
});

describe("search_hackernews - đánh dấu đúng cả hai chiều", () => {
  it("không có hit -> nhánh HỎNG có đánh dấu", async () => {
    datFetch({ hits: [] });
    const ra = await chay(hnTool.createSearchHackerNewsTool(ctx), { query: "khong-ai-noi" });
    assert.match(loiCuaTool(ra), /Không tìm thấy thảo luận/);
  });

  it("có hit -> chuỗi trần", async () => {
    datFetch({ hits: [{ title: "Show HN: X", objectID: "1", points: 42, num_comments: 3 }] });
    const ra = await chay(hnTool.createSearchHackerNewsTool(ctx), { query: "Show HN" });
    assert.match(ketQuaThanhCong(ra), /Show HN: X/);
  });
});

describe("search_wikipedia - đánh dấu đúng cả hai chiều", () => {
  it("không có kết quả ở cả tiếng Việt lẫn tiếng Anh -> nhánh HỎNG có đánh dấu", async () => {
    datFetch({ query: { search: [] } });
    const ra = await chay(wikiTool.createSearchWikipediaTool(ctx), { query: "khong-ton-tai-xyz" });
    assert.match(loiCuaTool(ra), /Không tìm thấy bài viết/);
  });

  it("có kết quả -> chuỗi trần", async () => {
    datFetch({ query: { search: [{ title: "Hà Nội", snippet: "Thủ đô Việt Nam" }] } });
    const ra = await chay(wikiTool.createSearchWikipediaTool(ctx), { query: "Ha Noi", lang: "vi" });
    assert.match(ketQuaThanhCong(ra), /Hà Nội/);
  });
});
