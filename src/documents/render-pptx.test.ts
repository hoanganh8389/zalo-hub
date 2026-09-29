import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderPptx } from "./render-pptx.js";
import { readZipEntryText } from "../shared/read-zip-entry.js";
import type { PresentationSlide } from "./document-content-schema.js";

describe("renderPptx", () => {
  it("dựng file .pptx hợp lệ (zip PK) với đúng số slide", async () => {
    const slides: PresentationSlide[] = [
      { type: "title", title: "Báo cáo quý 3", subtitle: "Phòng Kinh doanh" },
      { type: "bullets", heading: "Kết quả", items: ["Doanh thu **tăng 20%**", "Chi phí giảm"] },
      { type: "table", heading: "Số liệu", headers: ["Tháng", "Doanh thu"], rows: [["7", "100tr"]] },
      {
        type: "two_content",
        heading: "So sánh",
        leftTitle: "Trước",
        left: ["Chậm"],
        rightTitle: "Sau",
        right: ["Nhanh"],
      },
    ];

    const data = await renderPptx(slides);
    assert.equal(data.subarray(0, 2).toString(), "PK");

    const presXml = readZipEntryText(data, "ppt/presentation.xml");
    // 4 slide -> 4 tham chiếu sldId trong presentation.xml. Regex có dấu cách
    // sau "sldId" để KHÔNG khớp luôn thẻ bao "<p:sldIdLst>" (chứa cùng tiền tố).
    assert.equal((presXml.match(/<p:sldId /g) ?? []).length, 4, "phải có đúng 4 slide");
  });

  it("title slide: chữ (kể cả dấu tiếng Việt) vào đúng slide1.xml", async () => {
    const data = await renderPptx([{ type: "title", title: "Xin chào", subtitle: "Phụ đề" }]);
    const xml = readZipEntryText(data, "ppt/slides/slide1.xml");
    assert.ok(xml.includes("Xin chào") && xml.includes("Phụ đề"), "phải chứa nội dung title + subtitle");
  });

  it("bullets slide: marker **đậm** tách thành run riêng có b=\"1\", không lộ dấu **", async () => {
    const data = await renderPptx([
      { type: "bullets", heading: "Đầu mục", items: ["Bình thường **In đậm** còn lại"] },
    ]);
    const xml = readZipEntryText(data, "ppt/slides/slide1.xml");
    assert.ok(!xml.includes("**"), "dấu ** không được lộ ra file thật");
    // pptxgenjs ghi đậm bằng thuộc tính b="1" trên <a:rPr>, KHÔNG phải thẻ <a:b>
    assert.match(xml, /b="1"[^>]*>[\s\S]*?<a:t>In đậm<\/a:t>/, "run \"In đậm\" phải có thuộc tính b=\"1\"");
  });

  it("table slide: header + dữ liệu vào đúng ppt/slides", async () => {
    const data = await renderPptx([
      { type: "table", heading: "Bảng test", headers: ["Cột A", "Cột B"], rows: [["1", "2"]] },
    ]);
    const xml = readZipEntryText(data, "ppt/slides/slide1.xml");
    assert.ok(xml.includes("Cột A") && xml.includes("Cột B"));
  });

  it("two_content slide: cả 2 cột đều có mặt", async () => {
    const data = await renderPptx([
      {
        type: "two_content",
        heading: "So sánh",
        left: ["Nhược điểm A"],
        right: ["Ưu điểm B"],
      },
    ]);
    const xml = readZipEntryText(data, "ppt/slides/slide1.xml");
    assert.ok(xml.includes("Nhược điểm A") && xml.includes("Ưu điểm B"));
  });

  it("theme khác nhau ra màu banner khác nhau (hex KHÔNG có dấu #)", async () => {
    const slide: PresentationSlide = { type: "bullets", heading: "H", items: ["x"] };
    const navy = await renderPptx([slide], { theme: "navy" });
    const burgundy = await renderPptx([slide], { theme: "burgundy" });
    const navyXml = readZipEntryText(navy, "ppt/slides/slide1.xml");
    const burgundyXml = readZipEntryText(burgundy, "ppt/slides/slide1.xml");
    assert.ok(navyXml.includes("1F3864"), "navy phải dùng đúng mã màu, không có dấu #");
    assert.ok(burgundyXml.includes("8B2635"));
    assert.ok(!navyXml.includes("#1F3864"), "pptxgenjs không nhận dấu # trong hex");
  });
});
