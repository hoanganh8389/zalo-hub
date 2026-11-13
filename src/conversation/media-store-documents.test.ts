// [2026-10-17 12:12 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.119 S119-B2 — giữ bản gốc file đính kèm: lưu/liệt kê/đọc lại, cách ly theo thread, chống thoát thư mục, báo lỗi có lý do.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir = "";
let store: typeof import("./media-store.js");
let database: typeof import("./database.js");

before(async () => {
  dataDir = setupTestEnv();
  store = await import("./media-store.js");
  database = await import("./database.js");
});
after(() => {
  database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("safeDocumentFileName", () => {
  it("giữ chữ Unicode + đuôi, thay ký tự lạ bằng _", () => {
    assert.equal(store.safeDocumentFileName("Hợp đồng thanh toán.docx"), "Hợp_đồng_thanh_toán.docx");
    assert.equal(store.safeDocumentFileName("hop-dong-thanh-toan-tour-phuong-nam.docx"), "hop-dong-thanh-toan-tour-phuong-nam.docx");
  });
  it("không bao giờ chứa dấu / \\ hoặc '..'; tên rỗng/toàn ký tự lạ → tai-lieu", () => {
    for (const bad of ["../../etc/passwd.docx", "a/b\\c.xlsx", "..\\..\\x.pdf", "<>|*?.csv", ".docx", ""]) {
      const n = store.safeDocumentFileName(bad);
      assert.ok(!/[\\/]/.test(n) && !n.includes(".."), `${bad} → ${n}`);
    }
    assert.equal(store.safeDocumentFileName("<>|*?.csv"), "tai-lieu.csv");
    assert.equal(store.safeDocumentFileName(""), "tai-lieu");
  });
  it("tên quá dài bị cắt nhưng GIỮ đuôi (tổng ≤ 80)", () => {
    const n = store.safeDocumentFileName(`${"a".repeat(300)}.xlsx`);
    assert.ok(n.length <= 80, String(n.length));
    assert.ok(n.endsWith(".xlsx"));
  });
});

describe("persistDocumentBytes / listStoredDocuments / loadStoredDocument", () => {
  it("lưu → liệt kê → đọc lại đúng byte; tên + mã tin đọc ngược được", () => {
    const data = Buffer.from("PK nội dung giả của docx");
    const rel = store.persistDocumentBytes("acc1", "grp1", "m100", "Hợp đồng Phương Nam.docx", data);
    assert.ok(rel && rel.startsWith("media/acc1/grp1/doc-m100--"));
    const list = store.listStoredDocuments("acc1", "grp1");
    assert.equal(list.length, 1);
    assert.equal(list[0]!.fileName, "Hợp_đồng_Phương_Nam.docx");
    assert.equal(list[0]!.msgId, "m100");
    assert.equal(list[0]!.bytes, data.length);
    assert.deepEqual(store.loadStoredDocument(list[0]!.relPath), data);
  });

  it("MỚI NHẤT trước; thread khác không lẫn vào; ảnh (không có tiền tố doc-) không bị liệt kê", () => {
    store.persistDocumentBytes("acc2", "t1", "m1", "cu.docx", Buffer.from("1"));
    store.persistDocumentBytes("acc2", "t1", "m2", "moi.xlsx", Buffer.from("2"));
    store.persistDocumentBytes("acc2", "t2", "m3", "thread-khac.pdf", Buffer.from("3"));
    const dir = path.join(dataDir, "media", "acc2", "t1");
    fs.writeFileSync(path.join(dir, "m9-0.jpg"), "anh");
    fs.writeFileSync(path.join(dir, "m--9-0.jpg"), "anh co hai gach"); // tên ảnh có "--" cũng không được coi là tài liệu
    const past = new Date(Date.now() - 3_600_000);
    fs.utimesSync(path.join(dir, fs.readdirSync(dir).find((n) => n.startsWith("doc-m1--"))!), past, past);
    const t1 = store.listStoredDocuments("acc2", "t1").map((d) => d.fileName);
    assert.deepEqual(t1, ["moi.xlsx", "cu.docx"]);
    assert.deepEqual(store.listStoredDocuments("acc2", "t2").map((d) => d.fileName), ["thread-khac.pdf"]);
    assert.deepEqual(store.listStoredDocuments("acc2", "khong-co"), []);
  });

  it("mã tin / thread chứa ../ vẫn bị nhốt trong data/media (không thoát thư mục)", () => {
    const rel = store.persistDocumentBytes("../../acc", "../x", "../../m", "a.docx", Buffer.from("z"));
    assert.ok(rel);
    const abs = path.resolve(dataDir, rel!);
    assert.ok(abs.startsWith(path.join(dataDir, "media") + path.sep), abs);
    assert.equal(store.listStoredDocuments("../../acc", "../x").length, 1);
  });

  it("loadStoredDocument: đường dẫn thoát, tuyệt đối, file không phải doc-, file mất → null", () => {
    store.persistDocumentBytes("acc3", "t", "m1", "a.docx", Buffer.from("ok"));
    fs.writeFileSync(path.join(dataDir, "secret.txt"), "bí mật");
    fs.mkdirSync(path.join(dataDir, "media", "acc3", "t"), { recursive: true });
    fs.writeFileSync(path.join(dataDir, "media", "acc3", "t", "m5-0.jpg"), "anh");
    assert.equal(store.loadStoredDocument("../secret.txt"), null);
    assert.equal(store.loadStoredDocument("media/../secret.txt"), null);
    assert.equal(store.loadStoredDocument(path.join(dataDir, "secret.txt")), null);
    assert.equal(store.loadStoredDocument("media/acc3/t/m5-0.jpg"), null, "ảnh không phải tài liệu");
    assert.equal(store.loadStoredDocument("media/acc3/t/doc-mX--khong-co.docx"), null);
  });
});

describe("readBatchDocuments - giữ bản gốc + báo lỗi có lý do", () => {
  const dl = (data: Buffer) => async () => ({ data, fileName: "f" });

  it("đọc thành công → text = nội dung VÀ bản gốc được lưu (đủ danh tính: account + thread + msgId)", async () => {
    const bytes = Buffer.from("bytes-docx");
    const msg = { documentUrl: "https://z.vn/f", documentFileName: "HopDong.docx", text: "", threadId: "g9", msgId: "m77" };
    await store.readBatchDocuments([msg], dl(bytes), async () => "Điều 1...", { tenantId: 0 }, { accountId: "accA" });
    assert.equal(msg.text, "Điều 1...");
    const list = store.listStoredDocuments("accA", "g9");
    assert.equal(list.length, 1);
    assert.equal(list[0]!.fileName, "HopDong.docx");
    assert.deepEqual(store.loadStoredDocument(list[0]!.relPath), bytes);
  });

  it("thiếu danh tính (account / thread / msgId) → KHÔNG lưu nhưng vẫn đọc chữ bình thường", async () => {
    type Msg = Parameters<typeof store.readBatchDocuments>[0][number];
    const cases: [Msg, { accountId: string } | undefined][] = [
      [{ documentUrl: "u", documentFileName: "a.docx", text: "", threadId: "g1" }, { accountId: "accB" }], // thiếu msgId
      [{ documentUrl: "u", documentFileName: "a.docx", text: "", msgId: "m1" }, { accountId: "accB" }], // thiếu thread
      [{ documentUrl: "u", documentFileName: "a.docx", text: "", threadId: "g1", msgId: "m1" }, undefined], // thiếu account
    ];
    for (const [msg, ident] of cases) {
      await store.readBatchDocuments([msg], dl(Buffer.from("x")), async () => "nội dung", { tenantId: 0 }, ident);
      assert.equal(msg.text, "nội dung");
    }
    assert.deepEqual(store.listStoredDocuments("accB", "g1"), []);
  });

  it("tải lỗi → KHÔNG lưu gì, báo lỗi tải; trích lỗi → bản gốc VẪN được giữ (đọc lại sau được)", async () => {
    const m1 = { documentUrl: "u", documentFileName: "a.docx", text: "", threadId: "g2", msgId: "m1" };
    await store.readBatchDocuments([m1], async () => null, async () => "x", { tenantId: 0 }, { accountId: "accC" });
    assert.equal(m1.text, "[File a.docx - không tải được]");
    assert.deepEqual(store.listStoredDocuments("accC", "g2"), []);

    const m2 = { documentUrl: "u", documentFileName: "b.docx", text: "", threadId: "g2", msgId: "m2" };
    await store.readBatchDocuments([m2], dl(Buffer.from("zip hỏng")), async () => { throw new Error("hỏng"); }, { tenantId: 0 }, { accountId: "accC" });
    assert.equal(m2.text, "[File b.docx - lỗi đọc nội dung, xem log terminal]");
    assert.equal(store.listStoredDocuments("accC", "g2").length, 1, "lần đọc nền lỗi không được làm mất bản gốc: read_file thử lại sau");
  });

  it("Office đời cũ (.doc/.xls/.ppt) → nói ĐÚNG lý do + cách xử lý, không gọi tải", async () => {
    for (const [name, label] of [["Cu.doc", "Word đời cũ (.doc)"], ["Bang.xls", "Excel đời cũ (.xls)"], ["Slide.ppt", "PowerPoint đời cũ (.ppt)"]] as const) {
      let tai = false;
      const msg = { documentUrl: "u", documentFileName: name, text: "" };
      await store.readBatchDocuments([msg], async () => { tai = true; return null; }, async () => "x");
      assert.equal(msg.text, `[File ${name} - ${label} chưa đọc được; nhờ người gửi lưu lại thành .docx / .xlsx / .pptx rồi gửi lại]`);
      assert.equal(tai, false);
    }
  });

  it("đuôi lạ vẫn dùng câu cũ; txt/csv nay ĐƯỢC đọc", async () => {
    const z = { documentUrl: "u", documentFileName: "nen.zip", text: "" };
    await store.readBatchDocuments([z], async () => null, async () => "x");
    assert.equal(z.text, "[File .zip - định dạng chưa hỗ trợ đọc]");
    const t = { documentUrl: "u", documentFileName: "ghi-chu.txt", text: "" };
    await store.readBatchDocuments([t], dl(Buffer.from("xin chào")), async () => "xin chào");
    assert.equal(t.text, "xin chào");
  });
});
