// @axis twin-agent-axis@1 tool read_file
// [2026-10-17 12:12 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.119 S119-B3 — read_file: chọn file theo tên không dấu, phân trang, bộ nhớ đệm, mọi nhánh lỗi, role, đầu-cuối với file thật.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../../shared/test-env-setup.js";
import type { StoredDocument } from "../../../conversation/media-store.js";

let dataDir = "";
let rf: typeof import("./read-file-tool.js");
let store: typeof import("../../../conversation/media-store.js");
let database: typeof import("../../../conversation/database.js");
let renderDocx: typeof import("../../../documents/render-docx.js");

before(async () => {
  dataDir = setupTestEnv();
  rf = await import("./read-file-tool.js");
  store = await import("../../../conversation/media-store.js");
  database = await import("../../../conversation/database.js");
  renderDocx = await import("../../../documents/render-docx.js");
});
after(() => {
  database.closeDatabase();
  cleanupTestEnv(dataDir);
});
beforeEach(() => rf.resetReadFileCacheForTest());

const doc = (fileName: string, msgId: string, savedAt = 1_000): StoredDocument => ({ relPath: `media/a/t/doc-${msgId}--${fileName}`, fileName, msgId, bytes: 10, savedAt });
const OWNER = { accountId: "a", threadId: "t" };
const text = (v: unknown): string => (typeof v === "string" ? v : JSON.stringify(v));

type FakeOpts = { docs?: StoredDocument[]; data?: Buffer | null; body?: string; throws?: string };
const fakeDeps = (o: FakeOpts = {}) => {
  const calls = { extract: 0, load: 0 };
  let clock = 1_000_000;
  const deps = {
    list: () => o.docs ?? [],
    load: () => { calls.load++; return o.data === undefined ? Buffer.from("x") : o.data; },
    extract: (async () => { calls.extract++; if (o.throws) throw new Error(o.throws); return o.body ?? "nội dung"; }) as never,
    now: () => clock,
  };
  return { deps, calls, tick: (ms: number) => { clock += ms; } };
};

describe("compactName / pickDocument", () => {
  it("bỏ dấu, hạ chữ, bỏ ký tự phân cách; chữ đ → d", () => {
    assert.equal(rf.compactName("Hợp đồng_Phương-Nam.docx"), "hopdongphuongnamdocx");
    assert.equal(rf.compactName("ĐƠN HÀNG"), "donhang");
  });

  it("tên gõ có dấu / không dấu / chữ hoa đều khớp tên lưu; cần ĐỦ mọi từ", () => {
    const docs = [doc("hop-dong-thanh-toan-tour-phuong-nam.docx", "m3"), doc("bao-gia-thang-10.xlsx", "m2")];
    for (const q of ["phương nam", "PHUONG NAM", "hợp đồng phương nam", "hop dong"]) assert.equal(rf.pickDocument(docs, { file_name: q }).chosen?.msgId, "m3", q);
    assert.equal(rf.pickDocument(docs, { file_name: "báo giá" }).chosen?.msgId, "m2");
    assert.equal(rf.pickDocument(docs, { file_name: "phương nam báo giá" }).reason, "no_match", "thiếu một từ ⇒ không khớp");
  });

  it("không có tên: file MỚI NHẤT (đầu danh sách), các file khác liệt kê; có msg_id: đúng tin đó", () => {
    const docs = [doc("moi.docx", "m9"), doc("cu.docx", "m1")];
    const p = rf.pickDocument(docs, {});
    assert.equal(p.chosen?.msgId, "m9");
    assert.deepEqual(p.others.map((d) => d.msgId), ["m1"]);
    assert.equal(rf.pickDocument(docs, { msg_id: "m1" }).chosen?.fileName, "cu.docx");
    assert.equal(rf.pickDocument(docs, { msg_id: "khong-co" }).reason, "no_match");
  });

  it("danh sách rỗng → none_stored", () => {
    assert.equal(rf.pickDocument([], { file_name: "x" }).reason, "none_stored");
  });
});

describe("readStoredFile", () => {
  it("ai ở trong cuộc trò chuyện cũng đọc được file CỦA cuộc trò chuyện đó, KHÔNG đọc chéo sang thread khác (kho tra theo đúng account + thread)", async () => {
    // [2026-10-17 10:48 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.119: trong NHÓM chủ cũng chỉ là vai customer - bản cũ (chỉ chủ/nhân sự) làm tool biến mất đúng ở ca đã hỏng
    const asked: string[] = [];
    const f = fakeDeps({ body: "nội dung nhóm" });
    f.deps.list = ((accountId: string, threadId: string) => { asked.push(`${accountId}|${threadId}`); return threadId === "nhom-1" ? [doc("hop-dong.docx", "m1")] : []; }) as never;
    const mine = (await rf.readStoredFile({ accountId: "a", threadId: "nhom-1" }, {}, f.deps)) as { text: string };
    assert.equal(mine.text, "nội dung nhóm");
    const other = text(await rf.readStoredFile({ accountId: "a", threadId: "nhom-2" }, {}, f.deps));
    assert.match(other, /chưa có file nào được lưu/);
    assert.deepEqual(asked, ["a|nhom-1", "a|nhom-2"], "chỉ tra đúng thread của người hỏi");
  });

  it("chưa có file nào → nói đúng lý do và nhờ gửi lại, không bịa", async () => {
    const r = text(await rf.readStoredFile(OWNER, {}, fakeDeps().deps));
    assert.match(r, /chưa có file nào được lưu/);
    assert.match(r, /gửi lại/);
  });

  it("không khớp tên → liệt kê file đang có để hỏi lại", async () => {
    const f = fakeDeps({ docs: [doc("bao-gia.xlsx", "m2"), doc("hop-dong.docx", "m1")] });
    const r = text(await rf.readStoredFile(OWNER, { file_name: "sổ đỏ" }, f.deps));
    assert.match(r, /Không có file nào khớp/);
    assert.match(r, /bao-gia\.xlsx/);
    assert.match(r, /hop-dong\.docx/);
    assert.equal(f.calls.extract, 0);
  });

  it("trả đúng tên file, tổng ký tự, ghi other_files khi có nhiều file mà không chọn tên", async () => {
    const f = fakeDeps({ docs: [doc("moi.docx", "m9"), doc("cu.docx", "m1")], body: "Điều 1: ..." });
    const r = (await rf.readStoredFile(OWNER, {}, f.deps)) as Record<string, unknown>;
    assert.equal(r.file, "moi.docx");
    assert.equal(r.total_chars, "Điều 1: ...".length);
    assert.equal(r.next_offset, null);
    assert.deepEqual(r.other_files, ["cu.docx"]);
    const named = (await rf.readStoredFile(OWNER, { file_name: "moi" }, f.deps)) as Record<string, unknown>;
    assert.equal(named.other_files, undefined);
  });

  it("phân trang: mặc định 12 000 ký tự/đoạn, next_offset nối tiếp, đoạn cuối không còn note; offset quá cuối → rỗng", async () => {
    const body = "a".repeat(30_000);
    const f = fakeDeps({ docs: [doc("dai.txt", "m1")], body });
    const p1 = (await rf.readStoredFile(OWNER, {}, f.deps)) as Record<string, any>;
    assert.equal(p1.returned_chars, 12_000);
    assert.equal(p1.next_offset, 12_000);
    assert.match(p1.note, /offset=12000/);
    const p2 = (await rf.readStoredFile(OWNER, { offset: 12_000 }, f.deps)) as Record<string, any>;
    assert.equal(p2.offset, 12_000);
    assert.equal(p2.next_offset, 24_000);
    const p3 = (await rf.readStoredFile(OWNER, { offset: 24_000 }, f.deps)) as Record<string, any>;
    assert.equal(p3.returned_chars, 6_000);
    assert.equal(p3.next_offset, null);
    assert.equal(p3.note, undefined);
    const beyond = (await rf.readStoredFile(OWNER, { offset: 99_999 }, f.deps)) as Record<string, any>;
    assert.equal(beyond.text, "");
    assert.equal(beyond.next_offset, null);
  });

  it("max_chars được tôn trọng", async () => {
    const f = fakeDeps({ docs: [doc("a.txt", "m1")], body: "b".repeat(5000) });
    const r = (await rf.readStoredFile(OWNER, { max_chars: 1000 }, f.deps)) as Record<string, any>;
    assert.equal(r.returned_chars, 1000);
    assert.equal(r.next_offset, 1000);
  });

  it("giải mã MỘT lần cho cả chuỗi các đoạn (bộ nhớ đệm), hết hạn thì giải mã lại", async () => {
    const f = fakeDeps({ docs: [doc("a.txt", "m1")], body: "c".repeat(30_000) });
    await rf.readStoredFile(OWNER, {}, f.deps);
    await rf.readStoredFile(OWNER, { offset: 12_000 }, f.deps);
    await rf.readStoredFile(OWNER, { offset: 24_000 }, f.deps);
    assert.equal(f.calls.extract, 1);
    assert.equal(f.calls.load, 1);
    f.tick(11 * 60_000);
    await rf.readStoredFile(OWNER, {}, f.deps);
    assert.equal(f.calls.extract, 2);
  });

  it("trích lỗi → nói lý do (hỏng / mật khẩu), không ném; không giữ kết quả lỗi trong đệm", async () => {
    const f = fakeDeps({ docs: [doc("a.docx", "m1")], throws: "end of central directory" });
    const r = text(await rf.readStoredFile(OWNER, {}, f.deps));
    assert.match(r, /Không đọc được nội dung file a\.docx/);
    assert.match(r, /hỏng hoặc đặt mật khẩu/);
    await rf.readStoredFile(OWNER, {}, f.deps);
    assert.equal(f.calls.extract, 2, "lỗi không được cache");
  });

  it("rỗng → báo không có chữ; PDF gợi ý document_ocr", async () => {
    assert.match(text(await rf.readStoredFile(OWNER, {}, fakeDeps({ docs: [doc("a.docx", "m1")], body: "  " }).deps)), /không có nội dung chữ/);
    assert.match(text(await rf.readStoredFile(OWNER, {}, fakeDeps({ docs: [doc("scan.pdf", "m1")], body: "" }).deps)), /document_ocr/);
  });

  it("bản lưu đã mất → nhờ gửi lại; Office đời cũ / đuôi lạ → nói đúng lý do", async () => {
    assert.match(text(await rf.readStoredFile(OWNER, {}, fakeDeps({ docs: [doc("a.docx", "m1")], data: null }).deps)), /Không mở được bản lưu/);
    assert.match(text(await rf.readStoredFile(OWNER, {}, fakeDeps({ docs: [doc("cu.doc", "m1")] }).deps)), /Word đời cũ \(\.doc\).*\.docx/);
    assert.match(text(await rf.readStoredFile(OWNER, {}, fakeDeps({ docs: [doc("x.exe", "m1")] }).deps)), /định dạng \.exe chưa hỗ trợ/);
  });

  it("schema: offset ≥ 0, max_chars 1000–20 000", () => {
    assert.ok(rf.readFileSchema.safeParse({ file_name: "x", offset: 0, max_chars: 1000 }).success);
    assert.ok(!rf.readFileSchema.safeParse({ offset: -1 }).success);
    assert.ok(!rf.readFileSchema.safeParse({ max_chars: 999 }).success);
    assert.ok(!rf.readFileSchema.safeParse({ max_chars: 20_001 }).success);
  });
});

describe("đầu-cuối với FILE THẬT: nhận file → lưu bản gốc → lượt sau 'tóm tắt hợp đồng phương nam' đọc lại được", () => {
  it("docx có bảng: lưu qua readBatchDocuments, đọc lại qua read_file bằng một phần tên không dấu", async () => {
    const docx = await renderDocx.renderDocx([
      { type: "heading", text: "HỢP ĐỒNG DỊCH VỤ DU LỊCH VÀ THANH TOÁN", level: 1 },
      { type: "paragraph", text: "Số: 16/2026/HĐDV-PN. V/v: Tổ chức tour ngày 23/10/2026" },
      { type: "table", headers: ["Hạng mục", "Số lượng", "Thành tiền"], rows: [["Tour Phương Nam 3N2Đ", "10", "12.000.000"]] },
    ]);
    // lượt 1 (23:35): file đến, không ai gắn thẻ bot - đường "ghi passive" đọc chữ và giữ bản gốc
    const msg = { documentUrl: "https://z.vn/f", documentFileName: "hop-dong-thanh-toan-tour-phuong-nam.docx", text: "", threadId: "nhom-3-nguoi", msgId: "m-2335" };
    await store.readBatchDocuments([msg], async () => ({ data: docx, fileName: "f" }), undefined, { tenantId: 0 }, { accountId: "bot1" });
    assert.ok(msg.text.includes("Tour Phương Nam 3N2Đ | 10 | 12.000.000"), msg.text);
    // lượt 2 (23:38): "tóm tắt hợp đồng phương nam" - lượt MỚI, không còn msg nào mang file; model gọi read_file
    const r = (await rf.readStoredFile({ accountId: "bot1", threadId: "nhom-3-nguoi" }, { file_name: "hợp đồng phương nam" })) as Record<string, any>;
    assert.equal(r.file, "hop-dong-thanh-toan-tour-phuong-nam.docx");
    assert.ok(String(r.text).includes("HỢP ĐỒNG DỊCH VỤ DU LỊCH VÀ THANH TOÁN"), r.text);
    assert.ok(String(r.text).includes("Hạng mục | Số lượng | Thành tiền"));
    assert.ok(String(r.text).includes("Tour Phương Nam 3N2Đ | 10 | 12.000.000"));
    assert.equal(r.next_offset, null);
    // nhóm khác không đọc được file của nhóm này
    const other = text(await rf.readStoredFile({ accountId: "bot1", threadId: "nhom-khac" }, { file_name: "phương nam" }));
    assert.match(other, /chưa có file nào được lưu/);
  });

  it("lần đọc nền lỗi tạm thời (file hỏng giữa chừng) nhưng bản gốc còn → read_file vẫn đọc được sau đó", async () => {
    const good = await renderDocx.renderDocx([{ type: "paragraph", text: "Nội dung đủ ba mươi ký tự để kiểm tra đọc lại sau lỗi" }]);
    const msg = { documentUrl: "u", documentFileName: "bao-cao.docx", text: "", threadId: "t-loi", msgId: "m1" };
    await store.readBatchDocuments([msg], async () => ({ data: good, fileName: "f" }), async () => { throw new Error("lỗi tạm thời"); }, { tenantId: 0 }, { accountId: "bot2" });
    assert.match(msg.text, /lỗi đọc nội dung/);
    const r = (await rf.readStoredFile({ accountId: "bot2", threadId: "t-loi" }, {})) as Record<string, any>;
    assert.ok(String(r.text).includes("Nội dung đủ ba mươi ký tự"), JSON.stringify(r));
  });

  it("tool đăng ký: gate chỉ group read (không mode), mọi vai, không theo lịch, có hàng audience + executor", async () => {
    const cat = await import("../tool-catalog.js");
    const aud = await import("../../../channel-hook/channel-audience.js");
    const def = (cat.TOOL_DEFINITIONS as unknown as { key: string; mode?: string; group: string; runsInScheduledTurn?: boolean; ownerOnly?: boolean }[]).find((d) => d.key === "read_file");
    assert.ok(def, "read_file có trong danh mục");
    assert.deepEqual([def!.mode, def!.group, def!.runsInScheduledTurn, def!.ownerOnly], [undefined, "read", false, undefined], "không có mode: dùng được ở mọi vai (như read_image)");
    assert.deepEqual([...aud.TOOL_AUDIENCE.read_file!.audience].sort(), ["customer", "owner", "staff"]);
    assert.ok(!aud.bizcityAudienceToolsOff({ speaker: "customer", platform: "messenger" }).map((o) => o.key).includes("read_file"), "khách đọc lại file của chính cuộc trò chuyện của họ");
  });
});

// [2026-10-25 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B4 / B20 — a scan / an old Office file goes through the read ladder instead of "chụp lại từng trang"
describe("read ladder (PHASE-0.140)", () => {
  it("scanned PDF (no text) ⇒ ladder OCR text, with a note of unclear pages; the tenant is passed", async () => {
    const f = fakeDeps({ docs: [doc("hop-dong-scan.pdf", "m1")], body: "" });
    let seen: { ext: string; tenant: number } | null = null;
    const deps = { ...f.deps, ladder: async (file: { ext: string }, tenant: number) => ((seen = { ext: file.ext, tenant }), { text: "=== Trang 1/2 ===\nBên A thuê kho", pending: 0, failed: [2], reason: null }) };
    const r = (await rf.readStoredFile({ ...OWNER, tenantId: 7 }, {}, deps)) as Record<string, any>;
    assert.deepEqual(seen, { ext: "pdf", tenant: 7 });
    assert.match(String(r.text), /Bên A thuê kho/);
    assert.match(String(r.text), /trang 2 chưa đọc rõ/);
  });

  it("old .doc ⇒ converted through the ladder (extractor never called); conversion failed ⇒ the plain ask to resave", async () => {
    const f = fakeDeps({ docs: [doc("bien-ban.doc", "m1")] });
    const ok = (await rf.readStoredFile(OWNER, {}, { ...f.deps, ladder: async () => ({ text: "Biên bản họp", pending: 0, failed: [], reason: null }) })) as Record<string, any>;
    assert.equal(ok.text, "Biên bản họp");
    assert.equal(f.calls.extract, 0);
    rf.resetReadFileCacheForTest();
    const bad = text(await rf.readStoredFile(OWNER, {}, { ...f.deps, ladder: async () => ({ text: "", pending: 0, failed: [], reason: "legacy_office_unconverted" }) }));
    assert.match(bad, /chưa đổi được sang định dạng mới/);
  });

  it("no ladder (old callers) ⇒ old behaviour kept", async () => {
    const f = fakeDeps({ docs: [doc("scan.pdf", "m1")], body: "" });
    assert.match(text(await rf.readStoredFile(OWNER, {}, f.deps)), /bản scan/);
  });
});
