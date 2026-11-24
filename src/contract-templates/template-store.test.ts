// [2026-10-17 11:17 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT1 — kho hợp đồng mẫu: lưu / tìm / thay / giới hạn / cách ly theo số / chống thoát thư mục.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { TemplateField } from "./compose.js";

let dataDir = "";
let st: typeof import("./template-store.js");
let database: typeof import("../conversation/database.js");
let docx: Buffer;
let helper: typeof import("./contract-docx-test-helper.js");

before(async () => {
  dataDir = setupTestEnv();
  st = await import("./template-store.js");
  database = await import("../conversation/database.js");
  helper = await import("./contract-docx-test-helper.js");
  docx = await helper.buildContractDocx();
});
after(() => {
  database.closeDatabase();
  cleanupTestEnv(dataDir);
});

const F: TemplateField[] = [{ key: "ben_b", label: "Bên B", sample: "Công ty TNHH Biển Xanh", kind: "text", required: true }];
const save = (acc: string, name: string, over: Partial<{ data: Buffer; replace: boolean; at: string }> = {}) =>
  st.saveTemplate(acc, { name, fileName: "hop-dong.docx", data: over.data ?? docx, fields: F }, { replace: over.replace, now: () => new Date(over.at ?? "2026-10-17T03:00:00Z") });

describe("slugify", () => {
  it("không dấu, gạch ngang, ≤ 40, không để trống", () => {
    assert.equal(st.slugify("Hợp đồng Phương Nam (tour)"), "hop-dong-phuong-nam-tour");
    assert.equal(st.slugify("ĐƠN HÀNG   #1"), "don-hang-1");
    assert.equal(st.slugify("???"), "mau");
    assert.ok(st.slugify("a".repeat(200)).length <= 40);
    assert.ok(!st.slugify(`${"a".repeat(39)} bbb`).endsWith("-"));
  });
});

describe("saveTemplate / listTemplates / readTemplateFile", () => {
  it("lưu → liệt kê → đọc lại ĐÚNG byte file gốc; bản ghi có tên, file, trường, sha256", () => {
    const r = save("acc1", "Hợp đồng Phương Nam");
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.equal(r.record.id, "hop-dong-phuong-nam");
    assert.equal(r.replaced, false);
    assert.equal(r.record.savedAt, "2026-10-17T03:00:00.000Z");
    assert.equal(r.record.fileSha256.length, 64);
    const list = st.listTemplates("acc1");
    assert.equal(list.length, 1);
    assert.deepEqual(list[0]!.fields, F);
    assert.ok(st.readTemplateFile("acc1", "hop-dong-phuong-nam")!.equals(docx));
  });

  it("cùng tên đã có ⇒ từ chối trừ khi replace; thay xong vẫn MỘT mẫu, ngày lưu mới", () => {
    save("acc2", "Mẫu A", { at: "2026-10-01T00:00:00Z" });
    const dup = save("acc2", "Mẫu A");
    assert.ok(!dup.ok && dup.reason === "exists");
    const rep = save("acc2", "Mẫu A", { replace: true, at: "2026-10-17T00:00:00Z" });
    assert.ok(rep.ok && rep.replaced);
    const list = st.listTemplates("acc2");
    assert.equal(list.length, 1);
    assert.equal(list[0]!.savedAt, "2026-10-17T00:00:00.000Z");
  });

  it("MỚI lưu nhất trước; mẫu của số khác không lẫn vào", () => {
    save("acc3", "Cũ", { at: "2026-10-01T00:00:00Z" });
    save("acc3", "Mới", { at: "2026-10-16T00:00:00Z" });
    save("acc-khac", "Của số khác");
    assert.deepEqual(st.listTemplates("acc3").map((t) => t.id), ["moi", "cu"]);
    assert.deepEqual(st.listTemplates("acc-khac").map((t) => t.id), ["cua-so-khac"]);
    assert.deepEqual(st.listTemplates("khong-co"), []);
    assert.equal(st.readTemplateFile("acc3", "cua-so-khac"), null, "không đọc chéo sang mẫu của số khác");
  });

  it("từ chối: không phải docx, quá lớn, quá 20 mẫu", () => {
    const bad = save("acc4", "Không phải docx", { data: Buffer.from("xin chào, không phải zip") });
    assert.ok(!bad.ok && bad.reason === "not_docx");
    const big = save("acc4", "Lớn", { data: Buffer.concat([Buffer.from("PK"), Buffer.alloc(st.MAX_TEMPLATE_BYTES)]) });
    assert.ok(!big.ok && big.reason === "too_big");
    for (let i = 0; i < st.MAX_TEMPLATES_PER_ACCOUNT; i++) assert.ok(save("acc-full", `Mẫu ${i}`).ok);
    const over = save("acc-full", "Mẫu thứ 21");
    assert.ok(!over.ok && over.reason === "limit");
    assert.ok(save("acc-full", "Mẫu 3", { replace: true }).ok, "thay mẫu có sẵn không tính vào giới hạn");
  });

  it("tên / số có ../ vẫn bị nhốt trong data/contract-templates", () => {
    const r = save("../../acc", "../../etc/passwd");
    assert.ok(r.ok);
    const abs = path.resolve(dataDir, "contract-templates");
    for (const a of fs.readdirSync(abs)) assert.ok(!a.includes(".."));
    assert.equal(r.record.id, "etc-passwd", "tên mẫu thành mã an toàn, không còn dấu / hay ..");
    assert.ok(st.readTemplateFile("../../acc", r.record.id), "đọc lại đúng mẫu của chính nó");
    assert.equal(st.readTemplateFile("acc1", "../acc2/mau-a"), null, "không thoát sang thư mục khác");
    assert.equal(st.deleteTemplate("acc1", "../acc2/mau-a"), false);
  });

  it("bản ghi hỏng / thư mục lạ bị bỏ qua, không làm sập liệt kê", () => {
    save("acc5", "Tốt");
    const dir = path.join(dataDir, "contract-templates", "acc5");
    fs.mkdirSync(path.join(dir, "hong"), { recursive: true });
    fs.writeFileSync(path.join(dir, "hong", "template.json"), "{không phải json");
    fs.mkdirSync(path.join(dir, "rong"), { recursive: true });
    fs.mkdirSync(path.join(dir, "khac-ten"), { recursive: true });
    fs.writeFileSync(path.join(dir, "khac-ten", "template.json"), JSON.stringify({ id: "ten-khac", fields: [] }));
    assert.deepEqual(st.listTemplates("acc5").map((t) => t.id), ["tot"]);
  });

  it("xoá: mất cả bản ghi lẫn file gốc; xoá lại → false", () => {
    save("acc6", "Xoá tôi");
    assert.equal(st.deleteTemplate("acc6", "xoa-toi"), true);
    assert.deepEqual(st.listTemplates("acc6"), []);
    assert.equal(st.readTemplateFile("acc6", "xoa-toi"), null);
    assert.equal(st.deleteTemplate("acc6", "xoa-toi"), false);
  });
});

describe("findTemplate", () => {
  it("mã đúng; hoặc mọi từ nằm trong tên (không dấu, không phân biệt hoa thường); duy nhất mới trả", () => {
    save("acc7", "Hợp đồng dịch vụ du lịch Phương Nam");
    save("acc7", "Hợp đồng thuê xe");
    const one = (q: string) => st.findTemplate("acc7", q);
    assert.ok(one("hop-dong-thue-xe").kind === "one");
    for (const q of ["phương nam", "PHUONG NAM", "du lịch", "hop dong dich vu"]) {
      const r = one(q);
      assert.ok(r.kind === "one" && r.record.id === "hop-dong-dich-vu-du-lich-phuong-nam", q);
    }
    const amb = one("hợp đồng");
    assert.ok(amb.kind === "ambiguous" && amb.candidates.length === 2, "nhiều mẫu khớp ⇒ phải hỏi chủ, không tự chọn");
    assert.equal(one("sổ đỏ").kind, "none");
    assert.equal(st.findTemplate("acc-rong", "x").kind, "none");
  });

  it("chỉ MỘT mẫu và truy vấn rỗng/không có từ ⇒ chọn mẫu đó; nhiều mẫu ⇒ ambiguous", () => {
    save("acc8", "Duy nhất");
    const r = st.findTemplate("acc8", "  ");
    assert.ok(r.kind === "one");
    save("acc8", "Thứ hai");
    assert.equal(st.findTemplate("acc8", "  ").kind, "ambiguous");
  });
});
