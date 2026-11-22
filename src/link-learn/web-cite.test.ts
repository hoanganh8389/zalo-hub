/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-11-22 08:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-L4 — tests of the source line: only a READ web page is cited, by code, ≤ 3, no URL twice.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addWebSource, webSourceLines, webSourceOf, WEB_CITE_MAX } from "./web-cite.js";

const page = (url: string, extra: Record<string, unknown> = {}) => ({
  ref: "LK-590", title: "Máy mài góc Makita 9553B",
  frontmatter: { source: "web", source_ref: "LK-590@v1", web: { url, host: "super-mro.com", fetched_at: "2026-11-22T12:40:00Z", title: "Máy mài góc Makita 9553B", ...extra } },
});

describe("web-cite (S153-L4)", () => {
  it("cites a web page vault.get READ; not a note, not the website index, not another tool", () => {
    const s = webSourceOf("vault.get", page("https://super-mro.com/san-pham/may-mai-goc.html"));
    assert.deepEqual(s, { url: "https://super-mro.com/san-pham/may-mai-goc.html", title: "Máy mài góc Makita 9553B", at: "2026-11-22T12:40:00Z", ref: "LK-590" });
    assert.equal(webSourceOf("journal.find", page("https://super-mro.com/a")), null); // found ≠ read
    assert.equal(webSourceOf("vault.get", { frontmatter: { source: "editor" } }), null);
    assert.equal(webSourceOf("vault.get", page("https://super-mro.com/", { kind: "site" })), null);
    assert.equal(webSourceOf("vault.get", page("javascript:alert(1)")), null);
  });
  it("builds the line by code in the bot's day, one per URL, ≤ 3, and skips a URL the answer already names", () => {
    const list = [];
    for (let i = 0; i < 5; i++) addWebSource(list, webSourceOf("vault.get", page(`https://super-mro.com/p${i}`)));
    addWebSource(list, webSourceOf("vault.get", page("https://super-mro.com/p0")));
    assert.equal(list.length, WEB_CITE_MAX);
    const out = webSourceLines(list, "Giá ở https://super-mro.com/p1 là 1,2 triệu.");
    assert.equal(out.split("\n").length, 2);
    assert.equal(out.split("\n")[0], "Nguồn: Máy mài góc Makita 9553B — https://super-mro.com/p0 (đọc ngày 22/11/2026, mã LK-590)");
    assert.equal(webSourceLines([], "x"), "");
    // 23:30 UTC is the next day in Việt Nam
    assert.match(webSourceLines([{ url: "https://a.vn/", title: "A", at: "2026-11-22T23:30:00Z", ref: "" }], ""), /đọc ngày 23\/11\/2026\)$/);
  });
});
