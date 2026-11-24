// [2026-10-17 12:12 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.119 S119-B1 — đọc docx/xlsx/chữ thuần bằng FILE THẬT: bảng docx giữ hàng, ô công thức/ngày/liên kết của xlsx, trần ký tự truyền được.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import ExcelJS from "exceljs";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let extract: typeof import("./extract-document-text.js");
let database: typeof import("../conversation/database.js");
let renderDocxModule: typeof import("./render-docx.js");

before(async () => {
  dataDir = setupTestEnv();
  extract = await import("./extract-document-text.js");
  database = await import("../conversation/database.js");
  renderDocxModule = await import("./render-docx.js");
});
after(() => {
  database.closeDatabase();
  cleanupTestEnv(dataDir);
});

const xlsxBuffer = async (fill: (wb: ExcelJS.Workbook) => void): Promise<Buffer> => {
  const wb = new ExcelJS.Workbook();
  fill(wb);
  return Buffer.from(await wb.xlsx.writeBuffer());
};

describe("extractXlsxText - ô không phải chữ thường", () => {
  it("công thức → kết quả đã tính; ngày → yyyy-mm-dd; chữ định dạng nối lại; liên kết có địa chỉ; sheet ẩn được ghi chú; KHÔNG có [object Object]", async () => {
    const buf = await xlsxBuffer((wb) => {
      const s = wb.addWorksheet("Báo giá");
      s.addRow(["Hạng mục", "Số tiền", "Ngày"]);
      s.addRow(["Tour A", 1000000, new Date(Date.UTC(2026, 9, 23))]);
      s.addRow(["Tour B", 2000000, new Date(Date.UTC(2026, 9, 24))]);
      s.addRow(["Tổng", { formula: "SUM(B2:B3)", result: 3000000 }, ""]);
      s.getCell("D1").value = { richText: [{ text: "Ghi " }, { text: "chú", font: { bold: true } }] };
      s.getCell("D2").value = { text: "Website", hyperlink: "https://phuongnam.vn" };
      wb.addWorksheet("Nháp", { state: "hidden" }).addRow(["bí mật"]);
    });
    const text = await extract.extractXlsxText(buf);
    assert.ok(text.includes('Sheet "Báo giá":'), text);
    assert.ok(text.includes("Tổng\t3000000"), "công thức phải ra KẾT QUẢ: " + text);
    assert.ok(text.includes("Tour A\t1000000\t2026-10-23"), text);
    assert.ok(text.includes("Ghi chú"), "chữ định dạng phải được nối lại");
    assert.ok(text.includes("Website (https://phuongnam.vn)"), text);
    assert.ok(text.includes('Sheet "Nháp" (sheet ẩn):'), text);
    assert.ok(!text.includes("[object Object]"), text);
  });

  it("công thức chưa có kết quả (file sinh bằng thư viện, chưa mở trong Excel) → in =công thức, không để ô trống", async () => {
    const buf = await xlsxBuffer((wb) => {
      wb.addWorksheet("S").addRow([{ formula: "1+1" }]);
    });
    const text = await extract.extractXlsxText(buf);
    assert.ok(text.includes("=1+1"), text);
  });

  it("bảng rất dài: dừng dựng chuỗi khi đã đủ trần và nói đã cắt, không nạp hết 5 000 dòng", async () => {
    const buf = await xlsxBuffer((wb) => {
      const s = wb.addWorksheet("Dài");
      for (let i = 1; i <= 5000; i++) s.addRow([`dòng ${i}`, i, `ghi chú số ${i}`]);
    });
    const text = await extract.extractXlsxText(buf, 2000);
    assert.ok(text.includes("dòng 1\t1"), "đầu bảng còn");
    assert.ok(text.includes("đã cắt bớt"), "phải nói đã cắt");
    assert.ok(!text.includes("dòng 5000"), "cuối bảng không được nạp");
    assert.ok(text.length < 2400, `chuỗi trả về quá dài: ${text.length}`);
  });
});

describe("extractDocxText - bảng", () => {
  it("bảng trong hợp đồng giữ cấu trúc hàng: ô nối bằng ' | ', mỗi hàng một dòng", async () => {
    const docx = await renderDocxModule.renderDocx([
      { type: "heading", text: "HỢP ĐỒNG DỊCH VỤ DU LỊCH", level: 1 },
      { type: "paragraph", text: "Số: 16/2026/HĐDV-PN" },
      { type: "table", headers: ["Hạng mục", "Số lượng", "Thành tiền"], rows: [["Tour Phương Nam 3N2Đ", "10", "12.000.000"], ["Phí hướng dẫn viên", "1", "1.500.000"]] },
      { type: "paragraph", text: "Hai bên cam kết thực hiện đúng hợp đồng." },
    ]);
    const text = await extract.extractDocxText(docx);
    assert.ok(text.includes("HỢP ĐỒNG DỊCH VỤ DU LỊCH"), text);
    assert.ok(text.includes("Hạng mục | Số lượng | Thành tiền"), "hàng tiêu đề phải thành MỘT dòng: " + text);
    assert.ok(text.includes("Tour Phương Nam 3N2Đ | 10 | 12.000.000"), text);
    assert.ok(text.includes("Phí hướng dẫn viên | 1 | 1.500.000"), text);
    assert.ok(text.includes("Hai bên cam kết thực hiện đúng hợp đồng."), text);
  });

  it("file không phải docx hợp lệ → ném lỗi (caller báo 'lỗi đọc nội dung'), không trả rác", async () => {
    await assert.rejects(() => extract.extractDocxText(Buffer.from("không phải zip")));
  });
});

describe("extractDocumentText - định dạng chữ thuần", () => {
  const dec = (s: string): Buffer => Buffer.from(s, "utf8");

  it("txt/md/csv/tsv/json/xml: UTF-8 giữ dấu, bỏ BOM", async () => {
    for (const ext of ["txt", "md", "csv", "tsv", "json", "xml"]) {
      const out = await extract.extractDocumentText(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), dec("Tên,Số tiền\nNguyễn Văn A,1000000\n")]), ext);
      assert.equal(out, "Tên,Số tiền\nNguyễn Văn A,1000000", ext);
    }
  });

  it("html/htm: bỏ thẻ + script, giữ bảng", async () => {
    const out = await extract.extractDocumentText(dec("<html><body><script>x()</script><h1>Giá</h1><table><tr><td>A</td><td>1</td></tr></table></body></html>"), "html");
    assert.equal(out, "Giá\n\nA | 1");
    assert.equal(await extract.extractDocumentText(dec("<p>x</p>"), "htm"), "x");
  });

  it("không phải UTF-8 (CSV xuất từ Excel Windows) → vẫn đọc được, không ném", async () => {
    const out = await extract.extractDocumentText(Buffer.from([0x63, 0x61, 0x66, 0xe9]), "csv"); // "café" ở bảng mã Windows
    assert.equal(out, "café");
  });

  it("đuôi lạ vẫn ném; Office đời cũ được nhận diện riêng", async () => {
    await assert.rejects(() => extract.extractDocumentText(Buffer.from("x"), "exe"));
    await assert.rejects(() => extract.extractDocumentText(Buffer.from("x"), "doc"));
    assert.equal(extract.isLegacyOfficeExtension("doc"), true);
    assert.equal(extract.isLegacyOfficeExtension("xls"), true);
    assert.equal(extract.isLegacyOfficeExtension("ppt"), true);
    assert.equal(extract.isLegacyOfficeExtension("docx"), false);
    assert.equal(extract.isLegacyOfficeExtension("pdf"), false);
  });

  it("danh sách hỗ trợ: có 12 đuôi, Office cũ KHÔNG nằm trong đó", () => {
    for (const e of ["pdf", "docx", "xlsx", "pptx", "csv", "tsv", "txt", "md", "json", "xml", "html", "htm"]) assert.equal(extract.isSupportedDocumentExtension(e), true, e);
    for (const e of ["doc", "xls", "ppt", "exe", "zip", ""]) assert.equal(extract.isSupportedDocumentExtension(e), false, e || "(rỗng)");
  });
});

describe("trần ký tự", () => {
  it("mặc định 20 000 (đọc nền) nhưng truyền được trần lớn để đọc CẢ file", async () => {
    const long = "Điều khoản số một hai ba. ".repeat(1500); // ~39 000 ký tự
    const dflt = await extract.extractDocumentText(Buffer.from(long), "txt");
    assert.ok(dflt.includes("đã cắt bớt"));
    assert.ok(dflt.length < 20_100);
    const full = await extract.extractDocumentText(Buffer.from(long), "txt", undefined, true, extract.MAX_FULL_READ_CHARS);
    assert.ok(!full.includes("đã cắt bớt"));
    assert.equal(full.length, long.trim().length);
  });

  it("trần nhỏ cũng áp cho docx", async () => {
    const docx = await renderDocxModule.renderDocx([{ type: "paragraph", text: "x".repeat(3000) }]);
    const out = await extract.extractDocxText(docx, 1000);
    assert.ok(out.length < 1100);
    assert.ok(out.includes("đã cắt bớt"));
  });
});
