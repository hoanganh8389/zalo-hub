// @axis twin-agent-axis@1 tool save_contract_template
// @axis twin-agent-axis@1 tool compose_contract
// [2026-10-17 11:17 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT1/CT2 — luồng đầu-cuối bằng FILE THẬT: chủ gửi docx → lưu mẫu → soạn cho khách mới → file đúng, đủ, không sót khách cũ.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import mammoth from "mammoth";
import { cleanupTestEnv, setupTestEnv } from "../../../shared/test-env-setup.js";
import { CONTRACT_FIELDS, NEW_CUSTOMER_VALUES, buildContractDocx } from "../../../contract-templates/contract-docx-test-helper.js";
import { readZipEntryText } from "../../../shared/read-zip-entry.js";
import type { ContractDeps } from "./contract-template-tools.js";

let dataDir = "";
let ct: typeof import("./contract-template-tools.js");
let store: typeof import("../../../conversation/media-store.js");
let tpl: typeof import("../../../contract-templates/template-store.js");
let database: typeof import("../../../conversation/database.js");
let docx: Buffer;

before(async () => {
  dataDir = setupTestEnv();
  ct = await import("./contract-template-tools.js");
  store = await import("../../../conversation/media-store.js");
  tpl = await import("../../../contract-templates/template-store.js");
  database = await import("../../../conversation/database.js");
  docx = await buildContractDocx();
});
after(() => {
  database.closeDatabase();
  cleanupTestEnv(dataDir);
});

// kết quả lỗi của tool là {ok:false, loi}: đọc thẳng câu lỗi (JSON.stringify sẽ thoát ngoặc kép làm lệch regex)
const text = (v: unknown): string => (typeof v === "string" ? v : v && typeof v === "object" && "loi" in v ? String((v as { loi: unknown }).loi) : JSON.stringify(v));
const raw = async (b: Buffer): Promise<string> => (await mammoth.extractRawText({ buffer: b })).value;
let n = 0;
const fresh = () => ({ accountId: `acc${++n}`, threadId: `chat${n}` });
const OWNER = (w: { accountId: string; threadId: string }) => ({ ...w, isOwner: true });

type Spy = { delivered: { name: string; data: Buffer; caption: string }[]; notes: { text: string; title: string }[] };
const mkDeps = (over: Partial<ContractDeps> = {}, noteResult: "queued" | "unavailable" | "off" = "queued"): { deps: ContractDeps; spy: Spy } => {
  const spy: Spy = { delivered: [], notes: [] };
  const deps = ct.realDeps({
    deliver: async (name, data, caption) => {
      spy.delivered.push({ name, data, caption });
      return "Đã tạo và GỬI file cho người dùng rồi.";
    },
    remember: async (t, title) => {
      spy.notes.push({ text: t, title });
      return noteResult;
    },
    now: () => new Date("2026-10-17T03:30:00Z"),
    ...over,
  });
  return { deps, spy };
};
/** chủ đã gửi file vào chat riêng (đường đọc nền đã lưu bản gốc) */
const ownerSentDocx = (w: { accountId: string; threadId: string }, name = "hop-dong-thanh-toan-tour-phuong-nam.docx", data: Buffer = docx, msgId = "m1") => store.persistDocumentBytes(w.accountId, w.threadId, msgId, name, data);
const saveIn = (fields = CONTRACT_FIELDS) => ({ name: "Hợp đồng dịch vụ du lịch Phương Nam", fields });
const values = (v: Record<string, string>) => Object.entries(v).map(([key, value]) => ({ key, value }));

describe("save_contract_template", () => {
  let w: { accountId: string; threadId: string };
  beforeEach(() => {
    w = fresh();
  });

  it("chỉ CHỦ ở chat riêng: vai khác bị từ chối, không lưu gì", async () => {
    ownerSentDocx(w);
    const { deps, spy } = mkDeps();
    const r = text(await ct.saveContractTemplate({ ...w, isOwner: false }, saveIn(), deps));
    assert.match(r, /Chỉ CHỦ tài khoản/);
    assert.deepEqual(tpl.listTemplates(w.accountId), []);
    assert.equal(spy.notes.length, 0);
  });

  it("chưa có file .docx trong cuộc trò chuyện (hoặc chỉ có PDF) → hướng dẫn gửi file vào chat riêng", async () => {
    const { deps } = mkDeps();
    assert.match(text(await ct.saveContractTemplate(OWNER(w), saveIn(), deps)), /chưa có file \.docx nào/);
    ownerSentDocx(w, "bao-gia.pdf", Buffer.from("%PDF-1.4"));
    assert.match(text(await ct.saveContractTemplate(OWNER(w), saveIn(), deps)), /chưa có file \.docx nào/);
  });

  it("lưu thành công: mẫu vào kho, KIỂM từng đoạn mẫu, ghi dòng notebook, trả bảng trường có số chỗ xuất hiện", async () => {
    ownerSentDocx(w);
    const { deps, spy } = mkDeps();
    const r = text(await ct.saveContractTemplate(OWNER(w), saveIn(), deps));
    assert.match(r, /Đã LƯU hợp đồng mẫu «Hợp đồng dịch vụ du lịch Phương Nam»/);
    assert.match(r, /13 trường thay đổi theo khách/);
    assert.match(r, /Tên bên B \[text, bắt buộc\] ×2/);
    assert.match(r, /Tổng giá trị \[money, bắt buộc\] ×2/);
    assert.match(r, /Đã ghi một dòng vào sổ ghi chú/);
    assert.match(r, /17\/10\/2026/);
    const list = tpl.listTemplates(w.accountId);
    assert.equal(list.length, 1);
    assert.equal(list[0]!.fileName, "hop-dong-thanh-toan-tour-phuong-nam.docx");
    assert.ok(tpl.readTemplateFile(w.accountId, list[0]!.id)!.equals(docx));
    assert.equal(spy.notes.length, 1);
    assert.match(spy.notes[0]!.text, /Hợp đồng mẫu «Hợp đồng dịch vụ du lịch Phương Nam».*13 trường/);
    assert.ok(!spy.notes[0]!.text.includes("Công ty TNHH Biển Xanh"), "dòng notebook KHÔNG chép dữ liệu của khách cũ");
    assert.ok(!spy.notes[0]!.text.includes("0101234567"));
  });

  it("notebook không ghi được ⇒ mẫu VẪN lưu và nói thật là chưa ghi sổ", async () => {
    ownerSentDocx(w);
    for (const res of ["unavailable", "off"] as const) {
      const acc = fresh();
      ownerSentDocx(acc);
      const r = text(await ct.saveContractTemplate(OWNER(acc), saveIn(), mkDeps({}, res).deps));
      assert.match(r, /Đã LƯU hợp đồng mẫu/);
      assert.match(r, /Chưa ghi được vào sổ ghi chú/);
      assert.equal(tpl.listTemplates(acc.accountId).length, 1);
    }
  });

  it("đề xuất trường có đoạn mẫu KHÔNG có trong file ⇒ từ chối, KHÔNG lưu, nêu rõ trường", async () => {
    ownerSentDocx(w);
    const bad = [...CONTRACT_FIELDS, { key: "bia", label: "Điều khoản bịa", sample: "Phạt vi phạm 500%", kind: "text" as const, required: true }];
    const { deps, spy } = mkDeps();
    const r = text(await ct.saveContractTemplate(OWNER(w), saveIn(bad), deps));
    assert.match(r, /Chưa lưu mẫu/);
    assert.match(r, /trường "bia".*KHÔNG có trong file/);
    assert.deepEqual(tpl.listTemplates(w.accountId), []);
    assert.equal(spy.notes.length, 0);
  });

  it("chọn file theo tên khi có nhiều .docx; sai tên ⇒ liệt kê file đang có", async () => {
    ownerSentDocx(w, "thu-moi.docx", await buildContractDocx(), "m0");
    ownerSentDocx(w, "hop-dong-thanh-toan-tour-phuong-nam.docx", docx, "m1");
    const { deps } = mkDeps();
    const miss = text(await ct.saveContractTemplate(OWNER(w), { ...saveIn(), file_name: "báo giá" }, deps));
    assert.match(miss, /Không có file \.docx nào khớp/);
    assert.match(miss, /thu-moi\.docx/);
    const ok = text(await ct.saveContractTemplate(OWNER(w), { ...saveIn(), file_name: "phương nam" }, deps));
    assert.match(ok, /từ file hop-dong-thanh-toan-tour-phuong-nam\.docx/);
  });

  it("trùng tên mẫu ⇒ từ chối; replace_existing ⇒ thay", async () => {
    ownerSentDocx(w);
    const { deps } = mkDeps();
    assert.match(text(await ct.saveContractTemplate(OWNER(w), saveIn(), deps)), /Đã LƯU/);
    assert.match(text(await ct.saveContractTemplate(OWNER(w), saveIn(), deps)), /Đã có mẫu tên/);
    assert.match(text(await ct.saveContractTemplate(OWNER(w), { ...saveIn(), replace_existing: true }, deps)), /thay bản cũ/);
    assert.equal(tpl.listTemplates(w.accountId).length, 1);
  });

  it("file hỏng / không có chữ ⇒ báo đúng lý do, không lưu", async () => {
    ownerSentDocx(w);
    const boom = mkDeps({ extractText: async () => { throw new Error("end of central directory"); } }).deps;
    assert.match(text(await ct.saveContractTemplate(OWNER(w), saveIn(), boom)), /Không đọc được nội dung.*hỏng hoặc đặt mật khẩu/);
    const empty = mkDeps({ extractText: async () => "  " }).deps;
    assert.match(text(await ct.saveContractTemplate(OWNER(w), saveIn(), empty)), /không có chữ đọc được/);
    assert.deepEqual(tpl.listTemplates(w.accountId), []);
  });
});

describe("list_contract_templates", () => {
  it("chỉ chủ; liệt kê tên, ngày, trường; rỗng thì hướng dẫn", async () => {
    const w = fresh();
    const { deps } = mkDeps();
    assert.match(text(ct.listContractTemplates({ ...w, isOwner: false }, deps)), /Chỉ CHỦ/);
    const empty = ct.listContractTemplates(OWNER(w), deps) as { count: number; note: string };
    assert.equal(empty.count, 0);
    assert.match(empty.note, /lưu làm hợp đồng mẫu/);
    ownerSentDocx(w);
    await ct.saveContractTemplate(OWNER(w), saveIn(), deps);
    const r = ct.listContractTemplates(OWNER(w), deps) as { count: number; templates: { name: string; saved_at: string; fields: { key: string; of?: string }[] }[] };
    assert.equal(r.count, 1);
    assert.equal(r.templates[0]!.name, "Hợp đồng dịch vụ du lịch Phương Nam");
    assert.equal(r.templates[0]!.saved_at, "2026-10-17");
    assert.equal(r.templates[0]!.fields.length, 13);
    assert.equal(r.templates[0]!.fields.find((f) => f.key === "tong_chu")!.of, "tong");
  });
});

describe("compose_contract", () => {
  let w: { accountId: string; threadId: string };
  const setup = async (over: Partial<ContractDeps> = {}) => {
    w = fresh();
    ownerSentDocx(w);
    const m = mkDeps(over);
    await ct.saveContractTemplate(OWNER(w), saveIn(), m.deps);
    return m;
  };
  const input = (v: Record<string, string> = NEW_CUSTOMER_VALUES, extra: object = {}) => ({ template: "phương nam", values: values(v), ...extra });

  it("ĐẦU-CUỐI: soạn cho khách mới ⇒ file đúng khách, đúng tiền + bằng chữ, KHÔNG sót khách cũ, định dạng giữ nguyên, gửi cho chủ xem", async () => {
    const { deps, spy } = await setup();
    const r = text(await ct.composeContract(OWNER(w), input(), deps));
    assert.match(r, /Đã dựng file hop-dong-dich-vu-du-lich-phuong-nam-2026-10-17\.docx/);
    assert.match(r, /CHƯA gửi cho khách/);
    assert.match(r, /Tên bên B: «Công ty TNHH Biển Xanh» → «Công ty CP Lữ hành Sao Mai» \(2 chỗ\)/);
    assert.match(r, /Tổng giá trị: «36\.000\.000» → «112\.500\.000» \(2 chỗ\)/);
    assert.match(r, /Tổng bằng chữ: «Ba mươi sáu triệu đồng chẵn» → «Một trăm mười hai triệu năm trăm nghìn đồng chẵn»/);
    assert.ok(!/CẢNH BÁO/.test(r), r);
    assert.equal(spy.delivered.length, 1, "file gửi cho chủ xem đúng một lần");

    const out = spy.delivered[0]!.data;
    const body = await raw(out);
    for (const old of ["Biển Xanh", "0101234567", "Trần Văn B", "12 Lê Lợi", "Phú Quốc", "16/2026", "36.000.000", "Ba mươi sáu", "0912345678", "23/10/2026", "ngày 16 tháng 10"]) {
      assert.ok(!body.includes(old), `còn sót "${old}" của khách cũ`);
    }
    for (const now of ["Công ty CP Lữ hành Sao Mai", "0401987654", "Bà Lê Thị C", "45 Trần Phú, Đà Nẵng", "Tour Đà Nẵng - Hội An 4N3Đ", "17/2026/HĐDV-PN", "112.500.000", "Một trăm mười hai triệu năm trăm nghìn đồng chẵn", "0987654321", "20/11/2026", "ngày 5 tháng 11 năm 2026"]) {
      assert.ok(body.includes(now), `thiếu "${now}"`);
    }
    // điều khoản cố định KHÔNG bị đụng
    assert.ok(body.includes("Điều 1: Bên A cam kết cung cấp dịch vụ đúng chương trình đã thoả thuận."));
    assert.ok(body.includes("Điều 2: Hai bên thanh toán theo tiến độ, không phát sinh phụ phí ngoài hợp đồng."));
    assert.ok(body.includes("BÊN A: Công ty Du lịch Phương Nam"), "bên A (cố định) giữ nguyên");
    // đầu trang đổi số hợp đồng; định dạng: số run đậm không đổi
    assert.ok(readZipEntryText(out, "word/header1.xml").includes("17/2026/HĐDV-PN"));
    assert.equal((readZipEntryText(out, "word/document.xml").match(/<w:b\b/g) ?? []).length, (readZipEntryText(docx, "word/document.xml").match(/<w:b\b/g) ?? []).length);
    // bản đã soạn được giữ trong kho file chat để cổng gửi (0.120) đính kèm lại
    const kept = store.listStoredDocuments(w.accountId, w.threadId).find((d) => d.msgId.startsWith("gen-"));
    assert.ok(kept, "bản gen-… phải nằm trong kho file của chat");
    assert.ok(store.loadStoredDocument(kept!.relPath)!.equals(out));
    // mẫu gốc KHÔNG bị đổi
    assert.ok(tpl.readTemplateFile(w.accountId, tpl.listTemplates(w.accountId)[0]!.id)!.equals(docx));
  });

  it("THIẾU thông tin bắt buộc ⇒ KHÔNG dựng file, KHÔNG gửi, KHÔNG lưu bản gen; yêu cầu hỏi MỘT câu gộp", async () => {
    const { deps, spy } = await setup();
    const v = { ...NEW_CUSTOMER_VALUES };
    delete v.mst;
    delete v.dai_dien;
    const r = text(await ct.composeContract(OWNER(w), input(v), deps));
    assert.match(r, /CHƯA dựng file/);
    assert.match(r, /Còn thiếu \(bắt buộc\): Mã số thuế bên B, Người đại diện bên B/);
    assert.match(r, /MỘT câu gộp/);
    assert.match(r, /không tự điền hay đoán/);
    assert.equal(spy.delivered.length, 0);
    assert.ok(!store.listStoredDocuments(w.accountId, w.threadId).some((d) => d.msgId.startsWith("gen-")));
  });

  it("giá trị sai kiểu (tiền thập phân, ngày không có thật) ⇒ không dựng, nói đúng trường", async () => {
    const { deps, spy } = await setup();
    const r = text(await ct.composeContract(OWNER(w), input({ ...NEW_CUSTOMER_VALUES, tong: "112,5 triệu", ngay_ky: "31/02/2026" }), deps));
    assert.match(r, /Tổng giá trị: "112,5 triệu" không phải số tiền/);
    assert.match(r, /Ngày ký: "31\/02\/2026" không phải ngày hợp lệ/);
    assert.equal(spy.delivered.length, 0);
  });

  it("chỉ CHỦ; mẫu không có / chưa có mẫu / nhiều mẫu khớp ⇒ nói rõ, không tự chọn", async () => {
    const { deps } = await setup();
    assert.match(text(await ct.composeContract({ ...w, isOwner: false }, input(), deps)), /Chỉ CHỦ/);
    assert.match(text(await ct.composeContract(OWNER(w), { ...input(), template: "sổ đỏ" }, deps)), /Không có hợp đồng mẫu nào khớp "sổ đỏ".*Hợp đồng dịch vụ du lịch Phương Nam/);
    assert.match(text(await ct.composeContract(OWNER(fresh()), input(), deps)), /Chưa có hợp đồng mẫu nào/);
    ownerSentDocx(w, "khac.docx", docx, "m2");
    await ct.saveContractTemplate(OWNER(w), { ...saveIn(), name: "Hợp đồng thuê xe", file_name: "khac" }, deps);
    assert.match(text(await ct.composeContract(OWNER(w), { ...input(), template: "hợp đồng" }, deps)), /nhiều mẫu khớp.*Hợp đồng thuê xe.*Hợp đồng dịch vụ du lịch Phương Nam|nhiều mẫu khớp.*Hợp đồng dịch vụ du lịch Phương Nam.*Hợp đồng thuê xe/i);
  });

  it("một trường truyền hai lần ⇒ từ chối (không âm thầm lấy giá trị cuối)", async () => {
    const { deps } = await setup();
    const dup = { template: "phương nam", values: [...values(NEW_CUSTOMER_VALUES), { key: "ben_b", value: "Công ty khác" }] };
    assert.match(text(await ct.composeContract(OWNER(w), dup, deps)), /truyền hai lần/);
  });

  it("chữ cũ của khách còn sót SAU khi thay ⇒ CẢNH BÁO nêu trường + số chỗ (BR-4), vẫn giao file để chủ kiểm", async () => {
    const { deps, spy } = await setup();
    let call = 0;
    const withLeftover: ContractDeps = {
      ...deps,
      extractText: async (data) => {
        const t = await deps.extractText(data);
        return ++call > 1 ? `${t}\nGhi chú cuối: Công ty TNHH Biển Xanh còn ở đây` : t; // lần 2 = đọc lại FILE MỚI
      },
    };
    const r = text(await ct.composeContract(OWNER(w), input(), withLeftover));
    assert.match(r, /CẢNH BÁO/);
    assert.match(r, /Tên bên B: chữ cũ «Công ty TNHH Biển Xanh» vẫn còn 1 chỗ/);
    assert.equal(spy.delivered.length, 1);
  });

  it("không đọc lại được file mới ⇒ cảnh báo chủ tự kiểm", async () => {
    const { deps } = await setup();
    let call = 0;
    const r = text(await ct.composeContract(OWNER(w), input(), { ...deps, extractText: async (d) => (++call > 1 ? "" : deps.extractText(d)) }));
    assert.match(r, /Không kiểm lại được file mới/);
  });

  it("trường bắt buộc KHÔNG thay được trong file (chữ nằm trong khung đặc biệt) ⇒ KHÔNG giao file (tránh sót khách cũ)", async () => {
    const { deps, spy } = await setup();
    // đánh lừa: chữ "ghost" có trong chữ trích được của mẫu nhưng KHÔNG có trong XML của file
    const fields = [...CONTRACT_FIELDS, { key: "ma", label: "Phụ lục ma", sample: "PHU_LUC_MA_123", kind: "text" as const, required: true }];
    const id = tpl.listTemplates(w.accountId)[0]!.id;
    const rec = tpl.listTemplates(w.accountId)[0]!;
    tpl.saveTemplate(w.accountId, { name: rec.name, fileName: rec.fileName, data: docx, fields }, { replace: true });
    const sneaky: ContractDeps = { ...deps, extractText: async (d) => `${await deps.extractText(d)}\nPhụ lục: PHU_LUC_MA_123` };
    const r = text(await ct.composeContract(OWNER(w), input({ ...NEW_CUSTOMER_VALUES, ma: "XYZ" }, { template: id }), sneaky));
    assert.match(r, /CHƯA dựng file - không thay được «Phụ lục ma»/);
    assert.equal(spy.delivered.length, 0);
  });

  it("giới hạn tần suất tạo file từ chối thì nói lý do, không dựng", async () => {
    const { deps, spy } = await setup();
    const r = text(await ct.composeContract(OWNER(w), input(), { ...deps, rate: () => ({ ok: false, reason: "Bạn tạo file quá nhanh, thử lại sau 1 phút." }) }));
    assert.match(r, /quá nhanh/);
    assert.equal(spy.delivered.length, 0);
  });

  it("tên file kết quả do người dùng đặt được làm sạch, luôn có đuôi .docx", async () => {
    const { deps, spy } = await setup();
    await ct.composeContract(OWNER(w), input(NEW_CUSTOMER_VALUES, { output_name: "../../HĐ Sao Mai.exe" }), deps);
    assert.match(spy.delivered[0]!.name, /^[^/\\]+\.docx$/);
    assert.ok(!spy.delivered[0]!.name.includes(".."));
    assert.ok(!/\.exe/.test(spy.delivered[0]!.name));
  });

  it("soạn nhiều lần cho nhiều khách: mỗi lần một file riêng, mẫu không đổi", async () => {
    const { deps, spy } = await setup();
    await ct.composeContract(OWNER(w), input(), deps);
    await ct.composeContract(OWNER(w), input({ ...NEW_CUSTOMER_VALUES, ben_b: "Công ty Thứ Ba", tong: "100.000.000", don_gia: "2.000.000", so_khach: "50" }, { output_name: "hd-thu-ba" }), deps);
    assert.equal(spy.delivered.length, 2);
    assert.ok((await raw(spy.delivered[1]!.data)).includes("Một trăm triệu đồng chẵn"));
    assert.ok(!(await raw(spy.delivered[1]!.data)).includes("Sao Mai"), "khách thứ hai không dính khách thứ nhất");
    assert.equal(tpl.listTemplates(w.accountId).length, 1);
  });

  // [2026-10-21 11:32 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 R120-06 — each composed file is a biz.contract row of the contract's job; one customer = one job
  // (this test template marks no `party` field ⇒ one job per file; same-customer grouping is proven in contract-templates/contract-job.test.ts)
  it("mỗi bản soạn là một dòng biz.contract của một việc (chờ chủ duyệt); mẫu không đánh dấu bên B ⇒ mỗi file một việc", async () => {
    const { deps } = await setup();
    const rows: { kind: string; idempotency_key: string; job: { job_id: string; status: string } }[] = [];
    const rec = { ...deps, record: async (e: (typeof rows)[number]) => (rows.push(e), true) };
    await ct.composeContract(OWNER(w), input(), rec);
    await ct.composeContract(OWNER(w), input({ ...NEW_CUSTOMER_VALUES, tong: "60.000.000" }, { output_name: "hd-sua" }), rec);
    await ct.composeContract(OWNER(w), input({ ...NEW_CUSTOMER_VALUES, ben_b: "Công ty Thứ Ba", tong: "100.000.000", don_gia: "2.000.000", so_khach: "50" }, { output_name: "hd-thu-ba" }), rec);
    assert.equal(rows.length, 3);
    assert.ok(rows.every((r) => r.kind === "biz.contract" && r.job.status === "reviewing"));
    assert.ok(rows.every((r) => /^job_ct[0-9a-f]{16}$/.test(r.job.job_id)));
    assert.notEqual(rows[0]!.idempotency_key, rows[1]!.idempotency_key, "each file is its own row");
    assert.notEqual(rows[0]!.job.job_id, rows[1]!.job.job_id, "no party marked ⇒ the job follows the file");
    const failing = { ...deps, record: async () => { throw new Error("site down"); } };
    assert.match(text(await ct.composeContract(OWNER(w), input(), failing)), /Đã dựng file/, "a failed ledger write never blocks the draft");
  });
});

// [2026-10-17 11:31 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 Q120-9 — số hợp đồng để TRỐNG
// khả năng `blank` - mẫu này bật blank cho số hợp đồng để kiểm khả năng đó (mặc định, số hợp đồng do chủ tự đặt)
const BLANK_FIELDS = CONTRACT_FIELDS.map((f) => (f.key === "so_hd" ? { ...f, required: false, blank: true } : f));
describe("trường blank: chỗ trống cho chủ tự điền (khả năng có sẵn)", () => {
  it("lưu mẫu: bảng trường ghi rõ 'để trống khi soạn'; danh sách mẫu mang blank:true", async () => {
    const w = fresh();
    ownerSentDocx(w);
    const { deps } = mkDeps();
    const r = text(await ct.saveContractTemplate(OWNER(w), saveIn(BLANK_FIELDS), deps));
    assert.match(r, /Số hợp đồng \[text, để trống khi soạn\] ×1/);
    const list = ct.listContractTemplates(OWNER(w), deps) as { templates: { fields: { key: string; blank?: boolean }[] }[] };
    assert.equal(list.templates[0]!.fields.find((f) => f.key === "so_hd")!.blank, true);
    assert.equal(list.templates[0]!.fields.find((f) => f.key === "ben_b")!.blank, undefined);
  });

  it("soạn KHÔNG đưa số hợp đồng: file có chỗ trống ở cả thân lẫn đầu trang, số cũ biến mất, cell nhắc chủ tự điền và không gợi ý số", async () => {
    const w = fresh();
    ownerSentDocx(w);
    const { deps, spy } = mkDeps();
    await ct.saveContractTemplate(OWNER(w), saveIn(BLANK_FIELDS), deps);
    const v = { ...NEW_CUSTOMER_VALUES };
    delete v.so_hd;
    const r = text(await ct.composeContract(OWNER(w), { template: "phương nam", values: values(v) }, deps));
    assert.match(r, /Đã dựng file/);
    assert.match(r, /Để TRỐNG \(………\) cho chủ tự điền trong Word: Số hợp đồng/);
    assert.match(r, /KHÔNG tự đặt hay gợi ý số/);
    const out = spy.delivered[0]!.data;
    const body = await raw(out);
    assert.ok(body.includes("Số: ………"), body);
    assert.ok(readZipEntryText(out, "word/header1.xml").includes("Số: ………"), "đầu trang cũng để trống");
    assert.ok(!body.includes("16/2026") && !readZipEntryText(out, "word/header1.xml").includes("16/2026"), "số cũ của mẫu không được còn lại");
    assert.ok(!body.includes("17/2026"), "cell không tự đặt số");
    assert.ok(!/CẢNH BÁO/.test(r), "để trống có chủ ý, không phải cảnh báo sót");
  });

  it("chủ vẫn đưa số thì dùng số đó (không ép để trống)", async () => {
    const w = fresh();
    ownerSentDocx(w);
    const { deps, spy } = mkDeps();
    await ct.saveContractTemplate(OWNER(w), saveIn(BLANK_FIELDS), deps);
    const r = text(await ct.composeContract(OWNER(w), { template: "phương nam", values: values(NEW_CUSTOMER_VALUES) }, deps));
    assert.ok(!/Để TRỐNG/.test(r));
    assert.ok((await raw(spy.delivered[0]!.data)).includes("Số: 17/2026/HĐDV-PN"));
  });
});
