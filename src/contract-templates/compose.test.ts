// [2026-10-17 11:17 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT1/CT2 — validateFieldDefs + planCompose: trường phải khớp chữ THẬT của file; tiền/bằng chữ/ngày theo kiểu mẫu; thiếu thì không dựng.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import mammoth from "mammoth";
import { CONTRACT_FIELDS, NEW_CUSTOMER_VALUES, buildContractDocx } from "./contract-docx-test-helper.js";
import { BLANK_MARK, countOccurrences, planCompose, squash, validateFieldDefs, type TemplateField } from "./compose.js";

let textP: Promise<string> | null = null;
const text = (): Promise<string> => (textP ??= buildContractDocx().then(async (b) => (await mammoth.extractRawText({ buffer: b })).value));
const F = (over: Partial<TemplateField> & { key: string }): TemplateField => ({ label: over.key, sample: "x", kind: "text", required: true, ...over });

describe("validateFieldDefs", () => {
  it("bộ trường của hợp đồng thật hợp lệ; đếm đúng số chỗ xuất hiện", async () => {
    const r = validateFieldDefs(CONTRACT_FIELDS, await text());
    assert.deepEqual(r.errors, []);
    assert.ok(r.ok);
    assert.equal(r.counts.ben_b, 2, "tên bên B ở thân + chữ ký");
    assert.equal(r.counts.tong, 2, "ô bảng + câu tổng");
    assert.equal(r.counts.ngay_ky, 1);
    assert.equal(r.counts.so_hd, 1, "thân (đầu trang không nằm trong chữ thân)");
  });

  it("đoạn mẫu KHÔNG có trong file ⇒ lỗi nói rõ trường nào (model bịa đoạn mẫu bị bắt)", async () => {
    const r = validateFieldDefs([F({ key: "ma", sample: "Công ty Không Có Thật" })], await text());
    assert.ok(!r.ok);
    assert.match(r.errors.join("\n"), /trường "ma".*KHÔNG có trong file/);
  });

  it("khoảng trắng kép / không ngắt trong file không làm hụt đoạn mẫu", () => {
    const r = validateFieldDefs([F({ key: "ten", sample: "Công ty ABC" })], "Bên B:  Công  ty   ABC  bán hàng");
    assert.ok(r.ok, r.errors.join(";"));
    assert.equal(r.counts.ten, 1);
  });

  it("khoá sai / trùng, nhãn rỗng, đoạn mẫu quá ngắn", async () => {
    const t = await text();
    const r = validateFieldDefs([F({ key: "Ben B", sample: "Hà Nội" }), F({ key: "a", sample: "Hà Nội" }), F({ key: "a", sample: "Tour", label: " " }), F({ key: "b", sample: "H" })], t);
    const msg = r.errors.join("\n");
    assert.match(msg, /khoá chỉ gồm/);
    assert.match(msg, /trùng khoá/);
    assert.match(msg, /nhãn 1–60/);
    assert.match(msg, /dài 2–200/);
  });

  it("hai trường cùng đoạn mẫu hoặc đoạn này nằm trong đoạn kia ⇒ lỗi (thay chồng lấn không xác định)", async () => {
    const t = await text();
    const same = validateFieldDefs([F({ key: "a", sample: "Hà Nội" }), F({ key: "b", sample: "Hà Nội" })], t);
    assert.match(same.errors.join("\n"), /cùng một đoạn mẫu/);
    const nested = validateFieldDefs([F({ key: "ten", sample: "Công ty TNHH Biển Xanh" }), F({ key: "rut", sample: "Biển Xanh" })], t);
    assert.match(nested.errors.join("\n"), /nằm trong đoạn kia/);
  });

  it("money_words phải trỏ tới trường money; money cần có chữ số; date cần có ngày; không trường / quá nhiều trường", async () => {
    const t = await text();
    const e1 = validateFieldDefs([F({ key: "chu", sample: "Ba mươi sáu triệu đồng chẵn", kind: "money_words" })], t).errors.join("\n");
    assert.match(e1, /money_words.*of/);
    const e2 = validateFieldDefs([F({ key: "t", sample: "36.000.000", kind: "money" }), F({ key: "chu", sample: "Ba mươi sáu triệu đồng chẵn", kind: "money_words", of: "ben" }), F({ key: "ben", sample: "Công ty TNHH Biển Xanh" })], t).errors.join("\n");
    assert.match(e2, /money_words.*of/, "of trỏ tới trường không phải money");
    assert.match(validateFieldDefs([F({ key: "m", sample: "Hạng mục", kind: "money" })], t).errors.join("\n"), /kiểu money phải là đoạn có chữ số/);
    assert.match(validateFieldDefs([F({ key: "d", sample: "Hạng mục", kind: "date" })], t).errors.join("\n"), /kiểu date cần đoạn mẫu có ngày/);
    assert.match(validateFieldDefs([], t).errors.join("\n"), /ít nhất một trường/);
    const many = Array.from({ length: 41 }, (_, i) => F({ key: `k${i}`, sample: `mẫu ${i}` }));
    assert.match(validateFieldDefs(many, t).errors.join("\n"), /Tối đa 40/);
  });

  it("đoạn mẫu quá chung chung (xuất hiện > 30 lần) bị từ chối", () => {
    const t = Array.from({ length: 31 }, () => "Điều khoản").join(" ");
    assert.match(validateFieldDefs([F({ key: "x", sample: "Điều khoản" })], t).errors.join("\n"), /xuất hiện 31 lần/);
  });
});

describe("planCompose", () => {
  it("khách mới đủ thông tin: mọi trường được thay đúng kiểu của mẫu; bằng chữ do code tính", async () => {
    const p = planCompose(CONTRACT_FIELDS, NEW_CUSTOMER_VALUES, await text());
    assert.deepEqual(p.errors, []);
    assert.deepEqual(p.missing, []);
    assert.ok(p.ok);
    const to = Object.fromEntries(p.changes.map((c) => [c.key, c.to]));
    assert.equal(to.so_hd, "17/2026/HĐDV-PN");
    assert.equal(to.ngay_ky, "ngày 5 tháng 11 năm 2026");
    assert.equal(to.ngay_tour, "20/11/2026");
    assert.equal(to.ben_b, "Công ty CP Lữ hành Sao Mai");
    assert.equal(to.so_khach, "45");
    assert.equal(to.don_gia, "2.500.000");
    assert.equal(to.tong, "112.500.000");
    assert.equal(to.tong_chu, "Một trăm mười hai triệu năm trăm nghìn đồng chẵn");
    assert.equal(p.replacements.length, p.changes.length);
    assert.equal(p.changes.find((c) => c.key === "tong")!.occurrences, 2);
  });

  it("thiếu trường BẮT BUỘC ⇒ không ok, liệt kê nhãn; trường không bắt buộc thiếu thì bỏ qua", async () => {
    const v = { ...NEW_CUSTOMER_VALUES };
    delete v.mst;
    delete v.dien_thoai;
    const p = planCompose(CONTRACT_FIELDS, v, await text());
    assert.ok(!p.ok);
    assert.deepEqual(p.missing, ["Mã số thuế bên B"]);
    assert.ok(!p.changes.some((c) => c.key === "dien_thoai"));
    const blank = planCompose(CONTRACT_FIELDS, { ...NEW_CUSTOMER_VALUES, mst: "   " }, await text());
    assert.deepEqual(blank.missing, ["Mã số thuế bên B"], "chuỗi trắng = chưa có");
  });

  it("thiếu số tiền ⇒ thiếu cả 'bằng chữ' (không đoán chữ từ chỗ trống)", async () => {
    const v = { ...NEW_CUSTOMER_VALUES };
    delete v.tong;
    const p = planCompose(CONTRACT_FIELDS, v, await text());
    assert.deepEqual(p.missing.sort(), ["Tổng bằng chữ", "Tổng giá trị"].sort());
  });

  it("giá trị sai kiểu ⇒ lỗi nói đúng trường: tiền thập phân, ngày không có thật, số không phải số, khoá lạ", async () => {
    const p = planCompose(CONTRACT_FIELDS, { ...NEW_CUSTOMER_VALUES, don_gia: "1,2 triệu", ngay_ky: "30/02/2026", so_khach: "ba mươi", bi_mat: "x" }, await text());
    assert.ok(!p.ok);
    const msg = p.errors.join("\n");
    assert.match(msg, /Đơn giá\/khách: "1,2 triệu" không phải số tiền/);
    assert.match(msg, /Ngày ký: "30\/02\/2026" không phải ngày hợp lệ/);
    assert.match(msg, /Số khách: "ba mươi" không phải số/);
    assert.match(msg, /Không có trường "bi_mat"/);
  });

  it("bằng chữ do cell tính: giá trị người dùng đưa cho money_words bị bỏ qua kèm cảnh báo", async () => {
    const p = planCompose(CONTRACT_FIELDS, { ...NEW_CUSTOMER_VALUES, tong_chu: "Một đồng" }, await text());
    assert.ok(p.ok);
    assert.equal(p.changes.find((c) => c.key === "tong_chu")!.to, "Một trăm mười hai triệu năm trăm nghìn đồng chẵn");
    assert.match(p.warnings.join("\n"), /bằng chữ do cell tự tính/);
  });

  it("giá trị mới GIỐNG mẫu ⇒ cảnh báo (nhiều khả năng quên đổi)", async () => {
    const p = planCompose(CONTRACT_FIELDS, { ...NEW_CUSTOMER_VALUES, ben_b: "Công ty TNHH Biển Xanh" }, await text());
    assert.match(p.warnings.join("\n"), /Tên bên B: giá trị mới GIỐNG mẫu/);
  });

  it("kiểu tiền theo mẫu: dấu phẩy, không dấu, giữ chữ 'đồng' và dấu chấm cuối câu", () => {
    const mk = (sample: string): TemplateField[] => [F({ key: "t", sample, kind: "money" })];
    const run = (sample: string): string => planCompose(mk(sample), { t: "12500000" }, `Tổng ${sample} hết`).changes[0]!.to;
    assert.equal(run("36,000,000"), "12,500,000");
    assert.equal(run("36000000"), "12500000");
    assert.equal(run("36.000.000 đồng"), "12.500.000 đồng");
    assert.equal(run("36.000.000."), "12.500.000.", "dấu chấm cuối KHÔNG bị nuốt");
    assert.equal(run("VND 36.000.000"), "VND 12.500.000");
  });

  it("chữ tự do: xuống dòng/điều khiển thành dấu cách, > 300 ký tự bị từ chối", () => {
    const f = [F({ key: "a", sample: "Hà Nội" })];
    const ok = planCompose(f, { a: "Đà\nNẵng\u0007  Việt" }, "tại Hà Nội");
    assert.equal(ok.changes[0]!.to, "Đà Nẵng Việt");
    assert.match(planCompose(f, { a: "x".repeat(301) }, "tại Hà Nội").errors.join("\n"), /dài quá 300/);
  });

  it("countOccurrences / squash", () => {
    assert.equal(countOccurrences("abcabc", "bc"), 2);
    assert.equal(countOccurrences("abc", ""), 0);
    assert.equal(squash("  a   b\n\nc "), "a b c");
  });
});

describe("role party (BR-9)", () => {
  const TEXT = "Số: 16/2026/HĐDV-PN. Bên B: Công ty TNHH Biển Xanh. Tổng: 36.000.000 đồng";
  const fields: TemplateField[] = [
    { key: "so_hd", label: "Số HĐ", sample: "16/2026/HĐDV-PN", kind: "text", required: true },
    { key: "ben_b", label: "Bên B", sample: "Công ty TNHH Biển Xanh", kind: "text", required: true, role: "party" },
  ];
  it("plan.party = giá trị MỚI của trường party; mẫu không đánh dấu thì rỗng", () => {
    const plan = planCompose(fields, { so_hd: "HD-20261105", ben_b: "Công ty CP Sao Mai" }, TEXT);
    assert.equal(plan.party, "Công ty CP Sao Mai");
    const none = planCompose(fields.map(({ role: _r, ...f }) => f as TemplateField), { so_hd: "HD-20261105", ben_b: "Công ty CP Sao Mai" }, TEXT);
    assert.equal(none.party, "");
  });
});

// [2026-10-17 11:31 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 Q120-9 — chủ chốt "bỏ trống số hợp đồng": trường `blank`
// khả năng `blank` (chỗ trống cho chủ tự điền) - KHÔNG phải mặc định của số hợp đồng (chủ tự đặt số, doc 70 BR-5); bộ trường này bật blank cho số hợp đồng để kiểm khả năng đó
const BLANK_FIELDS = CONTRACT_FIELDS.map((f) => (f.key === "so_hd" ? { ...f, required: false, blank: true } : f));
describe("trường blank (khả năng để trống có chủ ý)", () => {
  it("chỉ text / number để trống được; tiền, bằng chữ, ngày thì không", async () => {
    const t = await text();
    assert.ok(validateFieldDefs([F({ key: "so", sample: "16/2026/HĐDV-PN", blank: true })], t).ok);
    assert.ok(validateFieldDefs([F({ key: "sk", sample: "30", kind: "number", blank: true })], t).ok);
    for (const [kind, sample] of [["money", "36.000.000"], ["date", "23/10/2026"]] as const) {
      const r = validateFieldDefs([F({ key: "x", sample, kind, blank: true })], t);
      assert.match(r.errors.join("\n"), /chỉ trường text \/ number mới để trống được/, kind);
    }
  });

  it("không có giá trị ⇒ thay bằng chỗ TRỐNG (không phải 'thiếu'), số cũ KHÔNG còn lại, liệt kê trong blanks", async () => {
    const v = { ...NEW_CUSTOMER_VALUES };
    delete v.so_hd;
    const p = planCompose(BLANK_FIELDS, v, await text());
    assert.ok(p.ok, JSON.stringify(p.errors) + JSON.stringify(p.missing));
    assert.deepEqual(p.blanks, ["Số hợp đồng"]);
    assert.deepEqual(p.missing, []);
    const c = p.changes.find((x) => x.key === "so_hd")!;
    assert.equal(c.to, BLANK_MARK);
    assert.equal(BLANK_MARK, "………", "chỗ trống là ba chấm Unicode hiện rõ trên văn bản in (không phải chuỗi rỗng)");
    assert.equal(c.from, "16/2026/HĐDV-PN");
    assert.ok(p.replacements.some((r) => r.find === "16/2026/HĐDV-PN" && r.replace === BLANK_MARK));
  });

  it("chuỗi trắng cũng là để trống; có giá trị thật thì DÙNG giá trị, không để trống", async () => {
    const blank = planCompose(BLANK_FIELDS, { ...NEW_CUSTOMER_VALUES, so_hd: "   " }, await text());
    assert.deepEqual(blank.blanks, ["Số hợp đồng"]);
    const given = planCompose(BLANK_FIELDS, { ...NEW_CUSTOMER_VALUES, so_hd: "17/2026/HĐDV-PN" }, await text());
    assert.deepEqual(given.blanks, []);
    assert.equal(given.changes.find((x) => x.key === "so_hd")!.to, "17/2026/HĐDV-PN");
  });

  it("blank thắng required (khai cả hai thì vẫn để trống, không báo thiếu); trường khác thiếu vẫn bị bắt", async () => {
    const fields = BLANK_FIELDS.map((f) => (f.key === "so_hd" ? { ...f, required: true } : f));
    const v = { ...NEW_CUSTOMER_VALUES };
    delete v.so_hd;
    delete v.mst;
    const p = planCompose(fields, v, await text());
    assert.deepEqual(p.missing, ["Mã số thuế bên B"], "chỉ MST thiếu; số hợp đồng để trống chứ không bị coi là thiếu");
    assert.deepEqual(p.blanks, ["Số hợp đồng"]);
    assert.ok(!p.ok);
  });

  it("trường KHÔNG blank mà không bắt buộc và không có giá trị thì bị bỏ qua (giữ nguyên chữ mẫu), không bị để trống", async () => {
    const v = { ...NEW_CUSTOMER_VALUES };
    delete v.dien_thoai;
    const p = planCompose(BLANK_FIELDS, v, await text());
    assert.ok(!p.changes.some((c) => c.key === "dien_thoai"));
    assert.deepEqual(p.blanks, [], "số hợp đồng có giá trị; điện thoại không blank ⇒ không có chỗ trống nào");
  });
});
