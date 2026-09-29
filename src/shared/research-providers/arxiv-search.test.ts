import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseArxivFeed } from "./arxiv-search.js";

const FEED = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <title>Attention Is All You Need</title>
    <summary>  We propose a new simple network architecture, the Transformer.  </summary>
    <published>2017-06-12T17:57:34Z</published>
    <link href="http://arxiv.org/abs/1706.03762v7" rel="alternate" type="text/html"/>
  </entry>
  <entry>
    <title>Second Paper</title>
    <summary>Another abstract</summary>
    <published>2020-01-01T00:00:00Z</published>
    <link href="http://arxiv.org/abs/2001.00001v1"/>
  </entry>
</feed>`;

describe("parseArxivFeed", () => {
  it("bóc title/url/date/snippet đúng thứ tự entry", () => {
    const r = parseArxivFeed(FEED, 5);
    assert.equal(r.length, 2);
    assert.equal(r[0]!.title, "Attention Is All You Need");
    assert.equal(r[0]!.url, "http://arxiv.org/abs/1706.03762v7");
    assert.equal(r[0]!.date, "2017-06-12");
    assert.match(r[0]!.snippet, /Transformer/);
    assert.equal(r[0]!.source, "arxiv");
  });

  it("tôn trọng count", () => {
    assert.equal(parseArxivFeed(FEED, 1).length, 1);
  });

  it("feed rỗng trả mảng rỗng, không throw", () => {
    assert.deepEqual(parseArxivFeed(`<feed></feed>`, 5), []);
  });

  it("entry thiếu title thì bỏ qua, không tạo dòng trống", () => {
    const feedThieuTitle = `<feed><entry><summary>x</summary></entry></feed>`;
    assert.deepEqual(parseArxivFeed(feedThieuTitle, 5), []);
  });
});
