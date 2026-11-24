// [2026-10-17 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.119 S119-B1 — htmlToPlainText: bảng giữ hàng/ô, danh sách, thực thể, không chạy script.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decodeEntities, htmlToPlainText } from "./html-to-text.js";

describe("htmlToPlainText", () => {
  it("mỗi đoạn / tiêu đề một dòng, bỏ thẻ", () => {
    assert.equal(htmlToPlainText("<h1>HỢP ĐỒNG</h1><p>Số: 16/2026</p><p>Bên <strong>A</strong> và bên B</p>"), "HỢP ĐỒNG\nSố: 16/2026\nBên A và bên B");
  });

  it("bảng: mỗi hàng một dòng, các ô nối bằng ' | ' (ô chứa nhiều đoạn gộp thành một dòng)", () => {
    const html = "<p>Bảng giá</p><table><tr><td><p>Hạng mục</p></td><td><p>Thành tiền</p></td></tr><tr><td><p>Tour</p><p>Phương Nam</p></td><td><p>12.000.000</p></td></tr></table><p>Hết</p>";
    assert.equal(htmlToPlainText(html), "Bảng giá\n\nHạng mục | Thành tiền\nTour Phương Nam | 12.000.000\nHết");
  });

  it("ô rỗng giữ chỗ để cột không lệch; hàng toàn rỗng bị bỏ", () => {
    const html = "<table><tr><td>A</td><td></td><td>C</td></tr><tr><td></td><td></td><td></td></tr><tr><th>x</th><th>y</th><th>z</th></tr></table>";
    assert.equal(htmlToPlainText(html), "A | | C\nx | y | z");
  });

  it("danh sách → gạch đầu dòng; <br> → xuống dòng", () => {
    assert.equal(htmlToPlainText("<ul><li>Một</li><li>Hai<br/>dòng</li></ul>"), "- Một\n- Hai\ndòng");
  });

  it("giải mã thực thể: tên, thập phân, thập lục; thực thể lạ giữ nguyên; code lạ bị bỏ", () => {
    assert.equal(decodeEntities("a &amp; b &lt;c&gt; &quot;d&quot; &#7871; &#x1EBF; &nbsp;e &unknown; &#0;"), 'a & b <c> "d" ế ế  e &unknown; ');
    assert.equal(htmlToPlainText("<p>Tom &amp; Jerry &mdash; 5&nbsp;triệu</p>"), "Tom & Jerry — 5 triệu");
  });

  it("KHÔNG chạy / giữ script, style, comment, head", () => {
    const out = htmlToPlainText("<html><head><title>T</title><style>p{color:red}</style></head><body><!-- ẩn --><script>alert(1)</script><p>Chữ thật</p></body></html>");
    assert.equal(out, "Chữ thật");
  });

  it("gộp dòng trống thừa và khoảng trắng; chuỗi rỗng → rỗng", () => {
    assert.equal(htmlToPlainText("<p>a</p><p></p><p></p><p></p><p>  b   c  </p>"), "a\n\nb c");
    assert.equal(htmlToPlainText(""), "");
    assert.equal(htmlToPlainText("<p> </p>"), "");
  });
});
