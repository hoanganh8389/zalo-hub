// [2026-10-17 11:17 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT2 — vá zip + thay chữ trong .docx GỐC: run bị tách, đầu trang, bảng, dấu tab, không cascade, định dạng giữ nguyên.
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { describe, it } from "node:test";
import { AlignmentType, Document, Packer, Paragraph, TextRun } from "docx";
import mammoth from "mammoth";
import { buildContractDocx } from "../contract-templates/contract-docx-test-helper.js";
import { listZipEntries, readZipEntry, readZipEntryText } from "../shared/read-zip-entry.js";
import { fillDocx } from "./docx-fill.js";
import { crc32, patchZip, readZipEntries } from "./zip-patch.js";

const rawText = async (b: Buffer): Promise<string> => (await mammoth.extractRawText({ buffer: b })).value;
const boldRuns = (b: Buffer): number => (readZipEntryText(b, "word/document.xml").match(/<w:b\b/g) ?? []).length;

describe("patchZip", () => {
  it("không sửa gì ⇒ file mới vẫn mở được, mọi entry giữ nguyên nội dung", async () => {
    const src = await buildContractDocx();
    const out = patchZip(src, () => false, (_n, raw) => raw);
    assert.deepEqual(out.changed, []);
    assert.deepEqual(listZipEntries(out.data), listZipEntries(src));
    for (const name of listZipEntries(src)) assert.ok(readZipEntry(src, name)!.equals(readZipEntry(out.data, name)!), name);
    assert.equal(await rawText(out.data), await rawText(src));
  });

  it("chỉ entry được chọn đổi; entry khác chép NGUYÊN byte đã nén; hàm trả y hệt thì không tính là đổi", async () => {
    const src = await buildContractDocx();
    const out = patchZip(src, (n) => n === "word/document.xml", (_n, raw) => Buffer.from(raw.toString("utf8").replace("Hà Nội", "Đà Nẵng")));
    assert.deepEqual(out.changed, ["word/document.xml"]);
    const a = new Map(readZipEntries(src).map((e) => [e.name, e]));
    for (const e of readZipEntries(out.data)) {
      if (e.name === "word/document.xml") continue;
      assert.ok(e.data.equals(a.get(e.name)!.data), `${e.name}: byte nén phải y nguyên`);
      assert.equal(e.crc, a.get(e.name)!.crc);
    }
    assert.ok((await rawText(out.data)).includes("Đà Nẵng"));
    const same = patchZip(src, (n) => n === "word/document.xml", (_n, raw) => raw);
    assert.deepEqual(same.changed, []);
  });

  it("CRC và kích thước ghi đúng (người đọc zip kiểm được)", async () => {
    const src = await buildContractDocx();
    const out = patchZip(src, (n) => n === "word/document.xml", (_n, raw) => Buffer.from(raw.toString("utf8").replace("Hà Nội", "Huế")));
    const e = readZipEntries(out.data).find((x) => x.name === "word/document.xml")!;
    const inflated = readZipEntry(out.data, "word/document.xml")!;
    assert.equal(e.crc, crc32(inflated));
    assert.equal(e.size, inflated.length);
  });

  it("kích thước NÉN ghi trong zip là kích thước nén thật (không phải kích thước gốc)", async () => {
    const src = await buildContractDocx();
    const out = patchZip(src, (n) => n === "word/document.xml", (_n, raw) => Buffer.from(raw.toString("utf8").replace("Hà Nội", "Huế")));
    const e = readZipEntries(out.data).find((x) => x.name === "word/document.xml")!;
    const inflated = readZipEntry(out.data, "word/document.xml")!;
    assert.ok(e.compSize < e.size, "XML nén được nên kích thước nén phải nhỏ hơn kích thước gốc");
    assert.equal(e.compSize, zlib.deflateRawSync(inflated, { level: 6 }).length);
    assert.equal(e.data.length, e.compSize);
  });

  it("không phải zip / zip bị cắt → ném lỗi rõ ràng", () => {
    assert.throws(() => patchZip(Buffer.from("không phải zip"), () => true, (_n, r) => r), /zip/i);
    assert.throws(() => readZipEntries(Buffer.from("PK\x03\x04 hỏng")), /zip/i);
  });
});

describe("fillDocx", () => {
  it("cụm bị Word TÁCH thành nhiều run vẫn được thay; đầu trang cũng thay; đếm đúng số chỗ", async () => {
    const src = await buildContractDocx();
    const r = fillDocx(src, [{ find: "16/2026/HĐDV-PN", replace: "17/2026/HĐDV-PN" }]);
    assert.deepEqual(r.counts, [2], "1 ở đầu trang + 1 ở thân (thân bị tách 3 run)");
    const body = await rawText(r.data);
    assert.ok(body.includes("Số: 17/2026/HĐDV-PN"), body);
    assert.ok(!body.includes("16/2026"), "không còn số cũ ở thân");
    assert.ok(readZipEntryText(r.data, "word/header1.xml").includes("17/2026/HĐDV-PN"));
    assert.ok(!readZipEntryText(r.data, "word/header1.xml").includes("16/2026"));
  });

  it("tên khách xuất hiện ở thân VÀ chữ ký: thay cả hai, định dạng đậm giữ nguyên", async () => {
    const src = await buildContractDocx();
    const r = fillDocx(src, [{ find: "Công ty TNHH Biển Xanh", replace: "Công ty CP Lữ hành Sao Mai" }]);
    assert.deepEqual(r.counts, [2]);
    const body = await rawText(r.data);
    assert.ok(!body.includes("Biển Xanh"), body);
    assert.equal((body.match(/Công ty CP Lữ hành Sao Mai/g) ?? []).length, 2);
    assert.equal(boldRuns(r.data), boldRuns(src), "số run đậm không đổi - định dạng nguyên vẹn");
  });

  it("chỗ khớp bắc qua nhiều run: chữ mới nằm ở run của KÝ TỰ ĐẦU (kế thừa định dạng run đó), không phải run cuối", async () => {
    const src = await buildContractDocx(); // "Số: " + "16/2026/" (thường) + "HĐDV-PN" (ĐẬM)
    const r = fillDocx(src, [{ find: "16/2026/HĐDV-PN", replace: "17/2026/HĐDV-PN" }]);
    const xml = readZipEntryText(r.data, "word/document.xml");
    const run = /<w:r>(?:(?!<\/w:r>)[\s\S])*?17\/2026\/HĐDV-PN(?:(?!<\/w:r>)[\s\S])*?<\/w:r>/.exec(xml);
    assert.ok(run, "phải có run chứa số mới");
    assert.ok(!/<w:b\b/.test(run![0]), "số mới phải ở run THƯỜNG (run đầu của chỗ khớp), không bị ĐẬM theo run cuối: " + run![0]);
  });

  it("ô bảng + câu tổng cùng được thay; chữ cố định giữ nguyên chữ", async () => {
    const src = await buildContractDocx();
    const before = await rawText(src);
    const r = fillDocx(src, [{ find: "36.000.000", replace: "112.500.000" }]);
    assert.deepEqual(r.counts, [2]);
    const after = await rawText(r.data);
    assert.equal(after, before.split("36.000.000").join("112.500.000"), "chỉ đổi đúng chỗ khớp, mọi chữ khác y nguyên");
    assert.ok(after.includes("Điều 1: Bên A cam kết cung cấp dịch vụ đúng chương trình đã thoả thuận."));
  });

  it("dấu tab chặn khớp: chữ hai bên tab không dính thành một cụm", async () => {
    const src = await buildContractDocx();
    assert.deepEqual(fillDocx(src, [{ find: "Điện thoại0912345678", replace: "X" }]).counts, [0]);
    assert.deepEqual(fillDocx(src, [{ find: "0912345678", replace: "0987654321" }]).counts, [1]);
  });

  it("MỘT lượt, không cascade: giá trị mới không bị thay lần hai bởi cặp khác", async () => {
    const src = await buildContractDocx();
    // "ZZ" không có trong file gốc; nếu bị thay LẦN HAI thì "30" sẽ thành "99" thay vì "ZZ"
    const r = fillDocx(src, [{ find: "30", replace: "ZZ" }, { find: "ZZ", replace: "99" }]);
    assert.deepEqual(r.counts, [1, 0]);
    const t = await rawText(r.data);
    assert.ok(t.includes("ZZ") && !t.includes("99"), t);
  });

  it("khớp chồng lấn: cặp dài thắng, cặp ngắn nằm trong nó không đếm", async () => {
    const src = await buildContractDocx();
    const r = fillDocx(src, [{ find: "Công ty TNHH Biển Xanh", replace: "A" }, { find: "Biển Xanh", replace: "B" }]);
    assert.deepEqual(r.counts, [2, 0]);
    // thứ tự khai báo KHÔNG được quyết định bên thắng: cặp ngắn đứng trước, cặp dài đứng sau vẫn thắng
    const swapped = fillDocx(src, [{ find: "Biển Xanh", replace: "B" }, { find: "Công ty TNHH Biển Xanh", replace: "A" }]);
    assert.deepEqual(swapped.counts, [0, 2]);
    assert.equal(await rawText(swapped.data), await rawText(r.data));
  });

  it("ký tự đặc biệt XML được thoát; file vẫn mở được và chữ đọc lại đúng", async () => {
    const src = await buildContractDocx();
    const r = fillDocx(src, [{ find: "Ông Trần Văn B", replace: "Ông A&B <Test> \"q\"" }]);
    assert.ok(readZipEntryText(r.data, "word/document.xml").includes("Ông A&amp;B &lt;Test&gt;"));
    assert.ok((await rawText(r.data)).includes('Ông A&B <Test> "q"'));
  });

  it("khoảng trắng đầu/cuối của giá trị mới được giữ (xml:space)", async () => {
    const src = await buildContractDocx();
    const r = fillDocx(src, [{ find: "Mã số thuế:", replace: "MST:  " }]);
    assert.ok((await rawText(r.data)).includes("MST:   0101234567"), "hai dấu cách cuối của giá trị mới + một dấu cách có sẵn");
  });

  it("nút <w:t> gốc KHÔNG có xml:space: nút bị sửa được gắn xml:space=\"preserve\" (Word cắt khoảng trắng đầu/cuối nếu thiếu)", async () => {
    const src = await buildContractDocx();
    const stripped = patchZip(src, (n) => n === "word/document.xml", (_n, raw) => Buffer.from(raw.toString("utf8").replace(/ xml:space="preserve"/g, ""))).data;
    assert.ok(!readZipEntryText(stripped, "word/document.xml").includes('xml:space="preserve"'), "tiền đề: file không còn thuộc tính");
    const r = fillDocx(stripped, [{ find: "Ông Trần Văn B", replace: " Bà Lê Thị C " }]);
    const xml = readZipEntryText(r.data, "word/document.xml");
    assert.match(xml, /<w:t xml:space="preserve">[^<]*Bà Lê Thị C <\/w:t>/);
    assert.deepEqual(r.counts, [1]);
  });

  it("dấu cách kép / dấu cách không ngắt trong file vẫn khớp đoạn mẫu có dấu cách đơn", async () => {
    const doc = new Document({ sections: [{ children: [new Paragraph({ children: [new TextRun("Công  ty ABC bán hàng")], alignment: AlignmentType.LEFT })] }] });
    const buf = Buffer.from(await Packer.toBuffer(doc));
    const r = fillDocx(buf, [{ find: "Công ty ABC", replace: "Công ty XYZ" }]);
    assert.deepEqual(r.counts, [1]);
    assert.ok((await rawText(r.data)).includes("Công ty XYZ bán hàng"));
  });

  it("không tìm thấy ⇒ đếm 0, nội dung không đổi", async () => {
    const src = await buildContractDocx();
    const r = fillDocx(src, [{ find: "không có trong file", replace: "x" }]);
    assert.deepEqual(r.counts, [0]);
    assert.equal(await rawText(r.data), await rawText(src));
  });

  it("ký tự điều khiển bị bỏ, xuống dòng trong giá trị thành dấu cách (không phá cấu trúc đoạn)", async () => {
    const src = await buildContractDocx();
    const r = fillDocx(src, [{ find: "Ông Trần Văn B", replace: "Ông\u0000 Nguyễn\r\nVăn D\u0007" }]);
    const t = await rawText(r.data);
    assert.ok(t.includes("Ông Nguyễn Văn D"), t);
    assert.ok(!/[\u0000-\u0008]/.test(readZipEntryText(r.data, "word/document.xml")));
  });

  it("nhiều chỗ khớp trong CÙNG một đoạn và nhiều cặp cùng lúc", async () => {
    const doc = new Document({ sections: [{ children: [new Paragraph({ children: [new TextRun("A"), new TextRun("BC và AB"), new TextRun("D, ABC")] })] }] });
    const buf = Buffer.from(await Packer.toBuffer(doc));
    const r = fillDocx(buf, [{ find: "ABC", replace: "X" }, { find: "AB", replace: "Y" }]);
    assert.equal((await rawText(r.data)).trim(), "X và YD, X", "ABC thắng AB khi chồng lấn; AB đứng riêng vẫn được thay");
    assert.deepEqual(r.counts, [2, 1]);
    // CÙNG vị trí bắt đầu (ABC và AB): cặp DÀI thắng dù được khai báo SAU - thứ tự khai báo không quyết định
    const swapped = fillDocx(buf, [{ find: "AB", replace: "Y" }, { find: "ABC", replace: "X" }]);
    assert.equal((await rawText(swapped.data)).trim(), "X và YD, X");
    assert.deepEqual(swapped.counts, [1, 2]);
  });

  it("chữ GỐC có sẵn & < > (tên công ty kiểu \"Tom & Jerry <TNHH>\") được đọc đúng khi tìm, ghi lại đúng khi thay", async () => {
    const doc = new Document({ sections: [{ children: [new Paragraph({ children: [new TextRun("Bên B: Công ty Tom & Jerry <TNHH> & Con"), new TextRun(" đại diện")] })] }] });
    const buf = Buffer.from(await Packer.toBuffer(doc));
    assert.ok(readZipEntryText(buf, "word/document.xml").includes("Tom &amp; Jerry &lt;TNHH&gt;"), "đúng là file có thực thể XML");
    const r = fillDocx(buf, [{ find: "Tom & Jerry <TNHH>", replace: "A & B" }]);
    assert.deepEqual(r.counts, [1]);
    assert.ok((await rawText(r.data)).includes("Công ty A & B & Con đại diện"));
    assert.ok(readZipEntryText(r.data, "word/document.xml").includes("A &amp; B &amp; Con"));
  });

  it("file không phải docx → ném lỗi", () => {
    assert.throws(() => fillDocx(Buffer.from("xin chào"), [{ find: "a", replace: "b" }]));
  });
});
