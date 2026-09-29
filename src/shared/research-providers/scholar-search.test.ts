import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { searchScholar } from "./scholar-search.js";

const jsonResponse = (body: unknown, ok = true) =>
  new Response(JSON.stringify(body), { status: ok ? 200 : 500, headers: { "content-type": "application/json" } });

describe("searchScholar - chuỗi failover Semantic Scholar -> Crossref -> PubMed", () => {
  it("Semantic Scholar có kết quả thì dùng luôn, không thử tiếp", async () => {
    const calls: string[] = [];
    const fetchFn = (async (url: Parameters<typeof fetch>[0]) => {
      calls.push(String(url));
      return jsonResponse({ data: [{ title: "Bài A", url: "https://x/a", year: 2021, authors: [] }] });
    }) as unknown as typeof fetch;

    const r = await searchScholar("deep learning", { count: 5, fetchFn });
    assert.equal(r.length, 1);
    assert.equal(r[0]!.source, "semantic-scholar");
    assert.equal(calls.length, 1, "không được gọi thêm Crossref/PubMed khi nguồn đầu đã có kết quả");
  });

  it("Semantic Scholar rỗng thì rơi xuống Crossref", async () => {
    let lanGoi = 0;
    const fetchFn = (async () => {
      lanGoi += 1;
      if (lanGoi === 1) return jsonResponse({ data: [] });
      return jsonResponse({
        message: { items: [{ title: ["Bài B"], URL: "https://x/b", author: [{ family: "Nguyen" }] }] },
      });
    }) as unknown as typeof fetch;

    const r = await searchScholar("chu de", { count: 5, fetchFn });
    assert.equal(r.length, 1);
    assert.equal(r[0]!.source, "crossref");
    assert.equal(lanGoi, 2);
  });

  it("cả 3 nguồn đều rỗng/lỗi thì trả mảng rỗng, không throw", async () => {
    const fetchFn = (async () => jsonResponse({}, false)) as unknown as typeof fetch;
    const r = await searchScholar("khong ton tai", { count: 5, fetchFn });
    assert.deepEqual(r, []);
  });
});
