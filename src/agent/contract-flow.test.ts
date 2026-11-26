import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CONTRACT_FIELDS, NEW_CUSTOMER_VALUES, buildContractDocx } from "../contract-templates/contract-docx-test-helper.js";
import type { TemplateField } from "../contract-templates/compose.js";
import { sha256 } from "../contract-templates/generated-meta.js";
import { safeFileName } from "../documents/document-limits.js";
import { renderDocx } from "../documents/render-docx.js";
import { extractDocxText } from "../documents/extract-document-text.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createVersionStore } from "../file-versions/version-store.js";
import { defaultContractStores, isBareOk, isContractRequest, isNoNotes, isPlainSave, isSaveTemplate, resetJournalCacheForTest, runContractFlow, templateNameOf, type ContractDeps } from "./contract-flow.js";

// [2026-10-18 14:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 — luồng soạn hợp đồng từ file mẫu, đầu-cuối với hợp đồng .docx THẬT (docx lib) và model giả
const NOW = new Date("2026-10-18T07:00:00Z"); // 14:00 ngày 18/10 giờ VN
const TZ = "Asia/Ho_Chi_Minh";

type Doc = { relPath: string; fileName: string; savedAt: number; data: Buffer };
type TemplateRec = { id: string; name: string; fileName: string; savedAt: string; fields: TemplateField[]; data: Buffer };

type Scenario = {
  /** trả JSON trường; mặc định = CONTRACT_FIELDS */
  fields?: () => string;
  /** nhận phần "LỜI CHỦ" (các câu đánh số) ⇒ JSON giá trị */
  values: (answers: string) => Record<string, unknown>;
};

async function setup(o: { docs?: { fileName: string; agoMs: number }[]; templates?: { id: string; name: string; fileName: string }[]; scenario?: Scenario; noLlm?: boolean } = {}) {
  const buf = await buildContractDocx();
  const docs: Doc[] = (o.docs ?? []).map((d, i) => ({ relPath: `media/a/t/doc-${i}`, fileName: d.fileName, savedAt: NOW.getTime() - d.agoMs, data: buf }));
  const templates: TemplateRec[] = (o.templates ?? []).map((t) => ({ ...t, savedAt: "2026-10-10T00:00:00Z", fields: CONTRACT_FIELDS, data: buf }));
  const persisted: { fileName: string; data: Buffer }[] = [];
  const delivered: { fileName: string; caption: string }[] = [];
  const metas: { sha: string; meta: unknown }[] = [];
  const saved: { name: string; fileName: string; fields: TemplateField[]; replace: boolean }[] = [];
  const llmCalls = { fields: 0, values: 0 };
  const sc = o.scenario;
  const llm = async (system: string, user: string): Promise<string> => {
    if (system.includes("liệt kê các đoạn chữ THAY ĐỔI")) {
      llmCalls.fields++;
      return sc?.fields ? sc.fields() : JSON.stringify({ fields: CONTRACT_FIELDS });
    }
    llmCalls.values++;
    const answers = /LỜI CHỦ \(theo thứ tự\):\n([\s\S]*)$/.exec(user)?.[1] ?? "";
    return JSON.stringify(sc!.values(answers));
  };
  const deps: ContractDeps = {
    now: NOW,
    tz: TZ,
    ownerKey: "a:t",
    chatDocs: () => docs.map(({ relPath, fileName, savedAt }) => ({ relPath, fileName, savedAt })),
    loadDoc: (rel) => docs.find((d) => d.relPath === rel)?.data ?? null,
    templates: () => templates.map(({ data: _d, ...t }) => t),
    readTemplate: (id) => templates.find((t) => t.id === id)?.data ?? null,
    extractText: (data) => extractDocxText(data, 400_000),
    ...(o.noLlm ? {} : { llm }),
    persist: (fileName, data) => void persisted.push({ fileName, data }),
    saveMeta: (s, meta) => void metas.push({ sha: s, meta }),
    sha: sha256,
    deliver: async (fileName, _data, caption) => (delivered.push({ fileName, caption }), "ok"),
    saveTemplate: (input, replace) => (saved.push({ name: input.name, fileName: input.fileName, fields: input.fields, replace }), { ok: true, name: input.name }),
    rate: () => ({ ok: true }),
    safeName: (raw) => safeFileName(raw, "docx"),
    render: (blocks, meta) => renderDocx(blocks, meta),
    stores: defaultContractStores(),
  };
  return { deps, persisted, delivered, metas, saved, llmCalls };
}

/** giá trị của khách mới, theo ĐÚNG lời chủ nói (giả lập model trích) */
const ALL: Record<string, string> = { ...NEW_CUSTOMER_VALUES, don_gia: "2.500.000", tong: "45 x 2.500.000" };
/** mẫu có đánh dấu bên B (role party) như khi chủ lưu mẫu thật */
const FIELDS_PARTY = CONTRACT_FIELDS.map((f) => (f.key === "ben_b" ? { ...f, role: "party" as const } : f));

describe("PHASE-0.120 contract-flow — detection", () => {
  it("D1 the request / save / no-notes sentences", () => {
    for (const t of ["soạn hợp đồng cho công ty ABC", "Làm một hợp đồng dịch vụ du lịch", "lập bản hợp đồng thuê nhà", "tạo hợp đồng mới cho khách"]) assert.equal(isContractRequest(t), true, t);
    for (const t of ["tạo lịch 20h thông báo", "lưu làm hợp đồng mẫu", "hợp đồng này bao giờ hết hạn", "gửi hợp đồng cho chị Lan", ""]) assert.equal(isContractRequest(t), false, t);
    // [2026-10-24 06:07 PM Johnny Chu - Chu Hoàng Anh] R-DIRECT-FIRST — the owner's own sentence (17:4x) went to the planner: polite fillers between the verb and "hợp đồng"
    for (const t of ["soạn cho anh cái hợp đồng thuê nhà", "làm giúp em một cái hợp đồng mua bán", "soạn giúp anh cái hợp đồng", "viết cho chị một bản hợp đồng dịch vụ"]) assert.equal(isContractRequest(t), true, t);
    for (const t of ["tạo lịch nhắc ký hợp đồng ngày mai", "làm báo cáo doanh thu theo hợp đồng"]) assert.equal(isContractRequest(t), false, t);
    for (const t of ["lưu làm mẫu", "lưu file này làm hợp đồng mẫu", "lưu làm hợp đồng mẫu tên Thuê nhà"]) assert.equal(isSaveTemplate(t), true, t);
    for (const t of ["không", "Không có", "soạn đi", "ok", "được rồi"]) assert.equal(isNoNotes(t), true, t);
    assert.equal(isNoNotes("phạt 8% mỗi ngày"), false);
    assert.equal(templateNameOf("lưu làm mẫu tên Hợp đồng thuê nhà"), "Hợp đồng thuê nhà");
    assert.equal(templateNameOf("lưu làm mẫu"), "");
  });
});

describe("PHASE-0.120 contract-flow — luồng 1 (không có mẫu) và luồng 2 (có mẫu)", () => {
  // [2026-10-24 06:07 PM Johnny Chu - Chu Hoàng Anh] R-DIRECT-FIRST (owner 18:0x) — was "chưa có hợp đồng mẫu … tự soạn mẫu nhé?": a question before any output
  it("N1 (R-DIRECT-FIRST) no sample anywhere ⇒ a standard draft is made AT ONCE, no question: the Word is delivered, blanks for what was not said, ONE suggestion at the end", async () => {
    const s = await setup({ scenario: { values: () => ({}) } });
    s.deps.llm = async (system) => (system.includes("NHÁP hợp đồng") ? DRAFT_JSON : "{}");
    const r = await runContractFlow("soạn cho anh cái hợp đồng thiết kế website cho công ty ABC", s.deps);
    assert.match(r!.reply, /^Trong sổ chưa có hợp đồng mẫu nào khớp, nên em soạn ngay một bản chuẩn/);
    assert.doesNotMatch(r!.reply, /Em chưa có hợp đồng mẫu|tự soạn một mẫu mới nhé/);
    assert.match(r!.reply, /Em soạn xong bản nháp «Hợp đồng dịch vụ thiết kế website 20261018\.docx»/);
    assert.match(r!.reply, /👉 Em đề xuất: Boss nhắn “sửa: bên A …, bên B …, giá …, thời hạn …”/);
    assert.equal(s.delivered.length, 1);
    assert.deepEqual(s.llmCalls, { fields: 0, values: 0 });
  });

  it("N2 not a contract sentence ⇒ untouched; no LLM provider ⇒ untouched", async () => {
    const s = await setup({ scenario: { values: () => ({}) } });
    assert.equal(await runContractFlow("hôm nay doanh số thế nào", s.deps), undefined);
    const n = await setup({ docs: [{ fileName: "Mau.docx", agoMs: 60_000 }], noLlm: true });
    assert.equal(await runContractFlow("soạn hợp đồng theo file này", n.deps), undefined);
  });

  // [2026-10-18 05:10 PM Johnny Chu - Chu Hoàng Anh] doc 82 §11: mẫu khớp RÕ tên ⇒ dùng luôn; chỉ hỏi xác nhận khi lời lệnh không nói loại hợp đồng nào
  it("N3 one registered template that clearly matches ⇒ used directly with NO fields call; no keyword at all ⇒ asks to confirm; 'không' ⇒ asks for another file (T120-62)", async () => {
    const s = await setup({ templates: [{ id: "hd-du-lich", name: "Hợp đồng dịch vụ du lịch", fileName: "hd-du-lich.docx" }], scenario: { values: () => ({}) } });
    const go = await runContractFlow("soạn hợp đồng dịch vụ du lịch cho công ty ABC", s.deps);
    assert.match(go!.reply, /^Em soạn theo file «Hợp đồng dịch vụ du lịch» \(mẫu đã lưu/);
    assert.match(go!.reply, /còn cần/);
    assert.equal(s.llmCalls.fields, 0);
    assert.equal(s.llmCalls.values, 1);
    await runContractFlow("huỷ", s.deps);
    const r = await runContractFlow("soạn hợp đồng cho khách Phương Nam", s.deps);
    assert.match(r!.reply, /Em tìm thấy file mẫu hợp đồng «Hợp đồng dịch vụ du lịch» \(mẫu đã lưu/);
    assert.match((await runContractFlow("không", s.deps))!.reply, /gửi file mẫu khác/);
  });

  it("N4 two templates ⇒ a numbered list; '2' picks the second; a non-choice leaves the state alone", async () => {
    const s = await setup({
      templates: [{ id: "hd-du-lich", name: "Hợp đồng dịch vụ du lịch", fileName: "a.docx" }, { id: "hd-du-lich-2", name: "Hợp đồng du lịch nước ngoài", fileName: "b.docx" }],
      scenario: { values: () => ({}) },
    });
    const r = await runContractFlow("soạn hợp đồng du lịch cho khách", s.deps);
    assert.match(r!.reply, /2 file mẫu hợp đồng:\n1\. .*\n2\. /);
    assert.equal(await runContractFlow("hôm nay trời đẹp quá", s.deps), undefined);
    const go = await runContractFlow("2", s.deps);
    assert.match(go!.reply, /còn cần/);
  });
});

describe("PHASE-0.120 contract-flow — soạn từ file chủ vừa gửi (T120-60)", () => {
  it("C1 'theo file này' with a fresh .docx: fields by LLM ①, values by LLM ②, ONE question for what is missing, then the file is built, saved, delivered and the old customer is gone", async () => {
    const part = { ben_b: ALL.ben_b, mst: ALL.mst };
    const s = await setup({
      docs: [{ fileName: "Hop-dong-Phuong-Nam.docx", agoMs: 3 * 60_000 }],
      scenario: { fields: () => JSON.stringify({ fields: FIELDS_PARTY }), values: (a) => (a.includes("2.") ? { values: ALL, missing: [] } : { values: part, missing: ["Số hợp đồng"] }) },
    });
    const q = await runContractFlow("soạn hợp đồng theo file này cho công ty Sao Mai, MST 0401987654", s.deps);
    assert.equal(s.llmCalls.fields, 1);
    assert.match(q!.reply, /Để soạn hợp đồng cho Công ty CP Lữ hành Sao Mai, em còn cần: .*Số hợp đồng/);
    assert.match(q!.reply, /lưu ý gì thêm/);
    assert.equal(s.persisted.length, 0);

    const done = await runContractFlow("số HĐ 17/2026/HĐDV-PN, ký 05/11/2026, tour 20/11/2026 địa chỉ 45 Trần Phú Đà Nẵng, đại diện Bà Lê Thị C, tour Đà Nẵng - Hội An 4N3Đ, 45 khách x 2.500.000", s.deps);
    assert.equal(s.persisted.length, 1);
    assert.equal(s.delivered.length, 1);
    assert.match(s.delivered[0]!.caption, /Bản nháp hợp đồng theo mẫu/);
    assert.match(done!.reply, /Em soạn xong «Hợp đồng Công ty CP Lữ hành Sao Mai 20261018\.docx»/);
    assert.match(done!.reply, /Đã thay:\n/);
    assert.match(done!.reply, /- Tên bên B: «Công ty TNHH Biển Xanh» → «Công ty CP Lữ hành Sao Mai» \(2 chỗ\)/);
    assert.match(done!.reply, /Tổng giá trị: «36\.000\.000» → «112\.500\.000»/);
    assert.match(done!.reply, /Điều khoản pháp lý Boss hoặc luật sư xem lại/);
    assert.match(done!.reply, /“lưu làm mẫu”/);
    const text = await extractDocxText(s.persisted[0]!.data, 400_000);
    assert.match(text, /Công ty CP Lữ hành Sao Mai/);
    assert.match(text, /Một trăm mười hai triệu năm trăm nghìn đồng chẵn/);
    assert.doesNotMatch(text, /Biển Xanh/);
    assert.equal(s.metas.length, 1);
    assert.equal((s.metas[0]!.meta as { party: string }).party, "Công ty CP Lữ hành Sao Mai");
  });

  it("C2 everything in the first message, no notes ⇒ ONE notes question; 'không' builds; the money EXPRESSION is multiplied by code", async () => {
    const s = await setup({ docs: [{ fileName: "Mau.docx", agoMs: 60_000 }], scenario: { values: () => ({ values: ALL, missing: [] }) } });
    const q = await runContractFlow("soạn hợp đồng theo file này cho công ty Sao Mai", s.deps);
    assert.match(q!.reply, /đã đủ thông tin để soạn\. Boss cần lưu ý gì thêm cho hợp đồng không/);
    assert.equal(s.persisted.length, 0);
    const done = await runContractFlow("không", s.deps);
    assert.equal(s.persisted.length, 1);
    assert.match(done!.reply, /Đơn giá\/khách: «1\.200\.000» → «2\.500\.000»/);
    assert.match(await extractDocxText(s.persisted[0]!.data, 400_000), /112\.500\.000/);
  });

  it("C3 an owner note becomes a NEW clause, placed after the paragraph the model named, shown in the reply (T120-64)", async () => {
    const s = await setup({
      docs: [{ fileName: "Mau.docx", agoMs: 60_000 }],
      scenario: {
        values: (a) => (a.includes("phạt") ? { values: ALL, extra_clauses: [{ after: "Điều 2: Hai bên thanh toán theo tiến độ", text: "Phạt trễ hạn thanh toán 8% mỗi ngày trên số tiền chậm trả." }], missing: [] } : { values: ALL, missing: [] }),
      },
    });
    await runContractFlow("soạn hợp đồng theo file này cho công ty Sao Mai", s.deps);
    const done = await runContractFlow("phạt trễ hạn thanh toán 8% mỗi ngày", s.deps);
    assert.match(done!.reply, /Đã thêm \(tô vàng trong file\):\n- Phạt trễ hạn thanh toán 8% mỗi ngày/);
    const text = await extractDocxText(s.persisted[0]!.data, 400_000);
    assert.ok(text.indexOf("Điều 2:") < text.indexOf("Phạt trễ hạn") && text.indexOf("Phạt trễ hạn") < text.indexOf("ĐẠI DIỆN BÊN B"));
  });

  it("C4 a clause whose 'after' is not in the file is placed before the signature and SAYS so", async () => {
    const s = await setup({
      docs: [{ fileName: "Mau.docx", agoMs: 60_000 }],
      scenario: { values: (a) => ({ values: ALL, extra_clauses: a.includes("bảo hành") ? [{ after: "đoạn không có", text: "Bảo hành 12 tháng." }] : [], missing: [] }) },
    });
    await runContractFlow("soạn hợp đồng theo file này cho công ty Sao Mai", s.deps);
    const done = await runContractFlow("bảo hành 12 tháng", s.deps);
    assert.match(done!.reply, /Bảo hành 12 tháng\. \(em đặt trước phần chữ ký/);
  });
});

describe("PHASE-0.120 contract-flow — an toàn", () => {
  it("S1 the model proposes fields that are NOT in the file twice ⇒ honest 'chưa nhận ra', nothing built, session cleared (T120-65)", async () => {
    const bad = JSON.stringify({ fields: [{ key: "ben_b", label: "Bên B", sample: "Công ty không tồn tại", kind: "text", required: true }] });
    const s = await setup({ docs: [{ fileName: "Mau.docx", agoMs: 60_000 }], scenario: { fields: () => bad, values: () => ({}) } });
    const r = await runContractFlow("soạn hợp đồng theo file này", s.deps);
    assert.match(r!.reply, /chưa nhận ra được các chỗ thay đổi theo từng khách/);
    assert.equal(s.llmCalls.fields, 2);
    assert.equal(s.persisted.length, 0);
    assert.equal(await runContractFlow("không", s.deps), undefined);
  });

  it("S2 the model answers garbage for the values ⇒ asks the owner again, keeps the state; a money value the code cannot read is a question, not a guess", async () => {
    let calls = 0;
    const s = await setup({ docs: [{ fileName: "Mau.docx", agoMs: 60_000 }], scenario: { values: () => ({}) } });
    s.deps.llm = async (system) => {
      calls++;
      if (system.includes("liệt kê các đoạn chữ THAY ĐỔI")) return JSON.stringify({ fields: CONTRACT_FIELDS });
      return calls === 2 ? "xin lỗi tôi không hiểu" : JSON.stringify({ values: { tong: "khoảng ba mươi x một triệu" } });
    };
    const a = await runContractFlow("soạn hợp đồng theo file này", s.deps);
    assert.match(a!.reply, /chưa đọc được thông tin/);
    const b = await runContractFlow("công ty ABC tổng ba mươi triệu", s.deps);
    assert.match(b!.reply, /Có thông tin em chưa hiểu đúng/);
    assert.equal(s.persisted.length, 0);
  });

  it("S3 a template file lost from disk, a scan with no text, a rate-limit refusal: each is said plainly", async () => {
    const lost = await setup({ templates: [{ id: "t", name: "Mẫu mất", fileName: "x.docx" }], scenario: { values: () => ({}) } });
    lost.deps.readTemplate = () => null;
    assert.match((await runContractFlow("soạn hợp đồng cho khách", lost.deps))!.reply, /Em tìm thấy/);
    assert.match((await runContractFlow("ok", lost.deps))!.reply, /không mở được file mẫu «Mẫu mất»/);
    const scan = await setup({ docs: [{ fileName: "scan.docx", agoMs: 60_000 }], scenario: { values: () => ({}) } });
    scan.deps.extractText = async () => "   ";
    assert.match((await runContractFlow("soạn hợp đồng theo file này", scan.deps))!.reply, /không có chữ đọc được/);
    const limited = await setup({ docs: [{ fileName: "m.docx", agoMs: 60_000 }], scenario: { values: () => ({}) } });
    limited.deps.rate = () => ({ ok: false, reason: "Bạn soạn quá nhanh, thử lại sau 1 phút." });
    assert.match((await runContractFlow("soạn hợp đồng theo file này", limited.deps))!.reply, /quá nhanh/);
  });

  it("S4 cancel at any stage; another sentence at 'values' counts as an answer", async () => {
    const s = await setup({ docs: [{ fileName: "m.docx", agoMs: 60_000 }], scenario: { values: () => ({ values: { ben_b: "ABC" }, missing: ["Số hợp đồng"] }) } });
    await runContractFlow("soạn hợp đồng theo file này", s.deps);
    assert.match((await runContractFlow("thôi", s.deps))!.reply, /dừng việc soạn hợp đồng/);
    assert.equal(await runContractFlow("không", s.deps), undefined);
  });
});

describe("PHASE-0.120 contract-flow — sau khi dựng: lưu làm mẫu / sửa (K7)", () => {
  async function built() {
    const s = await setup({ docs: [{ fileName: "Hop-dong-Phuong-Nam.docx", agoMs: 60_000 }], scenario: { values: (a) => ({ values: a.includes("40 khách") ? { ...ALL, so_khach: "40", tong: "40 x 2.500.000" } : ALL, missing: [] }) } });
    await runContractFlow("soạn hợp đồng theo file này cho công ty Sao Mai", s.deps);
    await runContractFlow("không", s.deps);
    return s;
  }

  it("K1 'lưu làm mẫu tên …' saves the SAMPLE file with the fields the flow used; a second time says it is not pending any more", async () => {
    const s = await built();
    const r = await runContractFlow("lưu làm mẫu tên Hợp đồng du lịch Phương Nam", s.deps);
    assert.equal(s.saved.length, 1);
    assert.equal(s.saved[0]!.name, "Hợp đồng du lịch Phương Nam");
    assert.equal(s.saved[0]!.fileName, "Hop-dong-Phuong-Nam.docx");
    assert.equal(s.saved[0]!.fields.length, CONTRACT_FIELDS.length);
    assert.match(r!.reply, /Em đã lưu hợp đồng mẫu «Hợp đồng du lịch Phương Nam» với 13 chỗ thay đổi/);
  });

  it("K2 'sửa: …' rebuilds with the owner's new words on top of the old values (and only one extra file is delivered each time)", async () => {
    const s = await built();
    const r = await runContractFlow("sửa: 40 khách", s.deps);
    assert.equal(s.persisted.length, 2);
    assert.match(r!.reply, /Em soạn xong/);
    assert.match(await extractDocxText(s.persisted[1]!.data, 400_000), /100\.000\.000/);
  });

  it("K3 'lưu làm mẫu' with a fresh .docx and nothing composed: LLM ① + code check + save; with no file at all ⇒ asks for one; a registered template is not re-saved", async () => {
    const s = await setup({ docs: [{ fileName: "Mau-moi.docx", agoMs: 5 * 60_000 }], scenario: { values: () => ({}) } });
    const r = await runContractFlow("lưu làm mẫu", s.deps);
    assert.equal(s.saved.length, 1);
    assert.equal(s.saved[0]!.name, "Mau-moi");
    assert.match(r!.reply, /Em đã lưu hợp đồng mẫu «Mau-moi»/);
    const none = await setup({ scenario: { values: () => ({}) } });
    assert.match((await runContractFlow("lưu làm mẫu", none.deps))!.reply, /gửi file vào đây/);
    const reg = await setup({ templates: [{ id: "hd", name: "Mẫu có sẵn", fileName: "hd.docx" }], scenario: { values: () => ({ values: ALL, missing: [] }) } });
    await runContractFlow("soạn hợp đồng cho khách", reg.deps);
    await runContractFlow("ok", reg.deps);
    await runContractFlow("không", reg.deps);
    assert.match((await runContractFlow("lưu làm mẫu", reg.deps))!.reply, /đã được lưu từ trước/);
  });
});

// ───────────── K8: tự soạn một bản hợp đồng khi chưa có mẫu ─────────────
const DRAFT_JSON = JSON.stringify({
  title: "Hợp đồng dịch vụ thiết kế website",
  blocks: [
    { type: "paragraph", text: "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM", align: "center" },
    { type: "heading", text: "HỢP ĐỒNG DỊCH VỤ THIẾT KẾ WEBSITE", level: 1 },
    { type: "paragraph", text: "Số: ………  Ngày ………" },
    { type: "paragraph", text: "BÊN A: ………  Mã số thuế: ………  Địa chỉ: ………" },
    { type: "paragraph", text: "BÊN B: Công ty ABC  Mã số thuế: ………" },
    { type: "heading", text: "Điều 1. Nội dung dịch vụ", level: 2 },
    { type: "paragraph", text: "Bên B thiết kế website cho Bên A." },
    { type: "heading", text: "Điều 2. Giá trị và thanh toán", level: 2 },
    { type: "paragraph", text: "Tổng giá trị hợp đồng là 30.000.000 đồng, thanh toán 2 đợt." },
    { type: "two_columns", left: ["ĐẠI DIỆN BÊN A"], right: ["ĐẠI DIỆN BÊN B"] },
  ],
});

describe("PHASE-0.120 contract-flow — K8 tự soạn", () => {
  it("W1 (R-DIRECT-FIRST) no sample ⇒ the FIRST message makes the .docx (real renderer) with blanks, delivered to the owner; nothing saved as a template yet", async () => {
    const s = await setup({ scenario: { values: () => ({}) } });
    s.deps.llm = async (system) => (system.includes("NHÁP hợp đồng") ? DRAFT_JSON : "{}");
    const done = await runContractFlow("soạn hợp đồng thiết kế website cho công ty ABC, 30 triệu, thanh toán 2 đợt", s.deps);
    assert.equal(s.persisted.length, 1);
    assert.equal(s.delivered.length, 1);
    assert.match(s.delivered[0]!.caption, /Bản nháp Hợp đồng dịch vụ thiết kế website do trợ lý soạn/);
    assert.match(done!.reply, /Em soạn xong bản nháp «Hợp đồng dịch vụ thiết kế website 20261018\.docx»/);
    assert.match(done!.reply, /luật sư xem lại kỹ/);
    assert.match(done!.reply, /“lưu làm mẫu”/);
    const text = await extractDocxText(s.persisted[0]!.data, 400_000);
    assert.match(text, /HỢP ĐỒNG DỊCH VỤ THIẾT KẾ WEBSITE/);
    assert.match(text, /Số: ………/);
    assert.match(text, /30\.000\.000 đồng/);
    assert.equal(s.saved.length, 0);
  });

  it("W2 an invalid answer from the model is retried once with the error; still invalid ⇒ honest failure, session cleared", async () => {
    const s = await setup({ scenario: { values: () => ({}) } });
    let n = 0;
    s.deps.llm = async (system) => {
      if (!system.includes("NHÁP hợp đồng")) return "{}";
      n++;
      return n === 1 ? "không phải JSON" : JSON.stringify({ title: "x", blocks: [{ type: "paragraph", text: "chỉ một khối" }] });
    };
    const r = await runContractFlow("soạn hợp đồng thuê nhà 5 triệu một tháng", s.deps);
    assert.equal(n, 2);
    assert.match(r!.reply, /chưa soạn được bản hợp đồng/);
    assert.equal(s.persisted.length, 0);
    assert.equal(await runContractFlow("không", s.deps), undefined);
  });

  // [2026-10-27 12:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 fix — owner 27/10 00:15: after a drafted contract "ok" made the model ask "lưu làm hợp đồng mẫu không?" and "lưu đi em" got a false "chưa đọc được file"
  /** like the real deliverFile: what the cell delivers lands in the chat store as gen<ts>--<name> (so "lưu" / resend can find it) */
  function chatStoreFollowsDeliver(deps: ContractDeps): void {
    const store: { relPath: string; fileName: string; savedAt: number; data: Buffer }[] = [];
    deps.persist = (fileName, data) => void store.push({ relPath: `media/a/t/gen${store.length}--${fileName}`, fileName, savedAt: deps.now.getTime() - 30_000, data });
    deps.chatDocs = () => store.map(({ data: _d, ...x }) => x);
    deps.loadDoc = (rel) => store.find((x) => x.relPath === rel)?.data ?? null;
  }

  it("W4 plain words after a draft: \"ok\" is only acknowledged (no new question, no model call); \"lưu đi em\" runs the real save-as-template on the delivered file", async () => {
    const s = await setup({ scenario: { values: () => ({}) } });
    chatStoreFollowsDeliver(s.deps);
    let drafts = 0;
    s.deps.llm = async (system) => {
      if (system.includes("NHÁP hợp đồng")) {
        drafts++;
        return DRAFT_JSON;
      }
      // LLM ① proposes fields that exist VERBATIM in the drafted file (the code verifies them) — the draft above has these two
      return JSON.stringify({ fields: [{ key: "ben_b", label: "Tên bên B", sample: "Công ty ABC", kind: "text", required: true }, { key: "tong", label: "Tổng giá trị", sample: "30.000.000", kind: "money", required: true }] });
    };
    await runContractFlow("soạn hợp đồng thuê nhà", s.deps);
    assert.equal(drafts, 1);
    const ok = await runContractFlow("ok", s.deps);
    assert.match(ok!.reply, /nhắn “lưu”/);
    assert.equal(ok!.reply.includes("?"), false, "no second question");
    assert.equal(s.saved.length, 0, "ok alone never saves a template");
    for (const plain of ["lưu đi em", "Lưu", "ok lưu đi"]) {
      const fresh = await setup({ scenario: { values: () => ({}) } });
      chatStoreFollowsDeliver(fresh.deps);
      fresh.deps.llm = s.deps.llm;
      await runContractFlow("soạn hợp đồng thuê nhà", fresh.deps);
      const r = await runContractFlow(plain, fresh.deps);
      assert.equal(fresh.saved.length, 1, plain + " => " + String(r?.reply));
      assert.match(r!.reply, /Em đã lưu hợp đồng mẫu/, plain);
    }
  });

  it("W5 plain-save / ok words do NOTHING when no contract was just built (they belong to the normal chat)", async () => {
    const s = await setup({ scenario: { values: () => ({}) } });
    assert.equal(await runContractFlow("ok", s.deps), undefined);
    assert.equal(await runContractFlow("lưu đi em", s.deps), undefined);
    assert.equal(isPlainSave("lưu lại cuộc họp ngày mai"), false);
    assert.equal(isPlainSave("lưu đi em"), true);
    assert.equal(isBareOk("ok em"), true);
    assert.equal(isBareOk("ok soạn thêm điều khoản"), false);
  });

  it("W3 'sửa …' after a draft re-drafts with the old words + the new ones; 'lưu làm mẫu' then proposes the fields on the delivered file", async () => {
    const s = await setup({ scenario: { values: () => ({}) } });
    const seen: string[] = [];
    s.deps.llm = async (system, user) => {
      if (system.includes("NHÁP hợp đồng")) {
        seen.push(user);
        return DRAFT_JSON;
      }
      return JSON.stringify({ fields: CONTRACT_FIELDS });
    };
    await runContractFlow("soạn hợp đồng thiết kế website 30 triệu", s.deps);
    const r = await runContractFlow("sửa: thanh toán 3 đợt", s.deps);
    assert.match(r!.reply, /Em soạn xong bản nháp/);
    assert.equal(s.persisted.length, 2);
    assert.match(seen[1]!, /hợp đồng thiết kế website 30 triệu[\s\S]*thanh toán 3 đợt/);
  });
});

// [2026-10-18 Johnny Chu - Chu Hoàng Anh] PHASE-0.120 K2 — mẫu từ sổ tài liệu (journal)
describe("PHASE-0.120 contract-flow — K2 mẫu trong sổ tài liệu", () => {
  const JDOC = { code: "TL-77", title: "Hợp đồng dịch vụ du lịch mẫu", kind: "biz.contract", state: "ready", docDate: "2026-09-01" };
  // [2026-10-18 05:10 PM Johnny Chu - Chu Hoàng Anh] doc 82 §11: một mẫu trong sổ khớp rõ tên ⇒ dùng luôn (không hỏi xác nhận), vẫn nói rõ đã dùng file nào
  // [2026-10-24 06:07 PM Johnny Chu - Chu Hoàng Anh] R-DIRECT-FIRST (owner 18:0x: "tìm mẫu trong journal → gửi file mẫu cho chủ xem → LLM đọc tham chiếu → nội dung hợp đồng → tạo Word")
  it("J1 (R-DIRECT-FIRST) a contract in the register ⇒ the SAMPLE goes to the owner first, the model drafts from its text (old parties not copied), the Word is delivered; fetched once, no field / value round", async () => {
    resetJournalCacheForTest();
    const s = await setup({ scenario: { values: () => ({}) } });
    const buf = await buildContractDocx();
    const fetched: string[] = [];
    let user = "";
    s.deps.llm = async (system, u) => (system.includes("NHÁP hợp đồng") ? ((user = u), DRAFT_JSON) : "{}");
    s.deps.journalDocs = async () => [JDOC];
    s.deps.fetchJournalFile = async (code) => (fetched.push(code), { data: buf, fileName: "tai-lieu" });
    const r = await runContractFlow("soạn cho anh cái hợp đồng dịch vụ du lịch cho công ty ABC", s.deps);
    assert.deepEqual(fetched, ["TL-77"]);
    assert.equal(s.delivered.length, 2, "the sample, then the draft");
    assert.equal(s.delivered[0]!.fileName, "Hợp đồng dịch vụ du lịch mẫu.docx");
    assert.match(s.delivered[0]!.caption, /^📎 Mẫu «Hợp đồng dịch vụ du lịch mẫu» \(trong sổ tài liệu/);
    assert.match(s.delivered[1]!.caption, /^Bản nháp .* do trợ lý soạn/);
    assert.match(r!.reply, /^📎 Em tìm thấy mẫu «Hợp đồng dịch vụ du lịch mẫu» trong sổ tài liệu.*, đã gửi Boss xem ở trên; bản mới em soạn theo cấu trúc và điều khoản của mẫu đó/);
    assert.match(r!.reply, /Em soạn xong bản nháp/);
    assert.match(user, /MẪU THAM KHẢO «Hợp đồng dịch vụ du lịch mẫu» \(TL-77\)/);
    assert.match(user, /KHÔNG chép tên, mã số thuế, địa chỉ/);
    assert.match(user, /\n1\. soạn cho anh cái hợp đồng dịch vụ du lịch cho công ty ABC\n2\. MẪU THAM KHẢO/);
    assert.deepEqual(s.llmCalls, { fields: 0, values: 0 }, "the sample is the reference: no field / value round, no question");
  });
  it("J2 (R-DIRECT-FIRST) the site cannot give the file / it is not Word ⇒ a standard draft is still made at once and the reason is said — never a dead end", async () => {
    resetJournalCacheForTest();
    const s = await setup({ scenario: { values: () => ({}) } });
    s.deps.llm = async (system) => (system.includes("NHÁP hợp đồng") ? DRAFT_JSON : "{}");
    s.deps.journalDocs = async () => [JDOC];
    s.deps.fetchJournalFile = async () => ({ error: "unavailable" });
    const r1 = await runContractFlow("soạn hợp đồng dịch vụ du lịch cho công ty ABC", s.deps);
    assert.match(r1!.reply, /^Em thấy «Hợp đồng dịch vụ du lịch mẫu» trong sổ nhưng chưa lấy được file gốc về/);
    assert.match(r1!.reply, /Em soạn xong bản nháp/);
    assert.equal(s.delivered.length, 1, "only the draft — no sample to show");
    resetJournalCacheForTest();
    s.deps.fetchJournalFile = async () => ({ error: "not_docx" });
    const r2 = await runContractFlow("soạn hợp đồng dịch vụ du lịch cho công ty ABC", s.deps);
    assert.match(r2!.reply, /chưa lấy được file gốc về \(website chưa cho tải hoặc file không phải Word\)/);
    assert.equal(s.delivered.length, 2);
    assert.equal(s.llmCalls.fields, 0);
  });
});

// [2026-10-18 05:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §11 — giám đốc: "soạn lại hợp đồng … sang đặt cọc 30% rồi gửi anh Truyền" (ca thật 18/10 16:01)
describe("PHASE-0.120 contract-flow — §11 giám đốc soạn lại", () => {
  const MIN = 60_000;
  const OLD_PAY = "Hai bên thanh toán theo tiến độ, không phát sinh phụ phí ngoài hợp đồng.";
  const NEW_PAY = "Bên B đặt cọc trước 30% tổng giá trị hợp đồng khi ký; phần còn lại thanh toán theo tiến độ, không phát sinh phụ phí ngoài hợp đồng.";

  it("G1 the file just sent whose name matches is used WITHOUT asking; only the payment sentence changes; the rest is kept; the recipient is not given to the model", async () => {
    let seen = "";
    const s = await setup({
      docs: [{ fileName: "hop-dong-thanh-toan-tour-phuong-nam.docx", agoMs: 5 * MIN }, { fileName: "template-kich-ban-xay-kenh-tiktok_1.docx", agoMs: 3 * MIN }],
      scenario: { values: (a) => ((seen = a), { values: {}, edits: [{ from: "Hai bên thanh toán theo tiến độ, không phát sinh phụ phí ngoài hợp đồng.", to: NEW_PAY }] }) },
    });
    const r = await runContractFlow("soạn lại hợp đồng thanh toán tour Phương Nam sang đặt cọc trước 30% rồi gửi anh Truyền", s.deps);
    assert.doesNotMatch(r!.reply, /muốn soạn theo mẫu nào/);
    assert.match(r!.reply, /^Em soạn lại xong «.+» từ «hop-dong-thanh-toan-tour-phuong-nam\.docx» .* phần Boss không nhắc giữ nguyên/);
    assert.match(r!.reply, /Đã sửa điều khoản:/);
    assert.doesNotMatch(r!.reply, /còn cần|lưu ý gì thêm/);
    assert.doesNotMatch(seen, /Truyền/);
    assert.equal(s.delivered.length, 1);
    assert.match(s.delivered[0]!.fileName, /^hop-dong-thanh-toan-tour-phuong-nam - v2 sửa 20261018-1400\.docx$/); // doc 82 §13 FV-2
    const text = await extractDocxText(s.persisted[0]!.data, 400_000);
    assert.ok(text.includes("đặt cọc trước 30%"));
    assert.ok(!text.includes(OLD_PAY));
    assert.ok(text.includes(CONTRACT_FIELDS.find((f) => f.key === "ben_b")!.sample), "bên B cũ giữ nguyên");
  });

  it("G2 'soạn lại' where the model's sentence is not in the file ⇒ asks what to change; no identical file is delivered", async () => {
    const s = await setup({
      docs: [{ fileName: "hop-dong-tour.docx", agoMs: 2 * MIN }],
      scenario: { values: () => ({ values: {}, edits: [{ from: "Câu này không hề có trong hợp đồng", to: "abc xyz" }] }) },
    });
    const r = await runContractFlow("soạn lại hợp đồng tour này giúp anh", s.deps);
    assert.match(r!.reply, /chưa rõ Boss muốn sửa chỗ nào/);
    assert.equal(s.delivered.length, 0);
  });

  it("G3 a NEW party in a 'soạn lại' request ⇒ not a silent copy of the old customer: the missing customer data is asked", async () => {
    const s = await setup({ docs: [{ fileName: "hop-dong-tour.docx", agoMs: 2 * MIN }], scenario: { values: () => ({ values: { ben_b: "Công ty XYZ" } }) } });
    const r = await runContractFlow("soạn lại hợp đồng tour sang bên B là Công ty XYZ", s.deps);
    assert.match(r!.reply, /còn cần/);
    assert.equal(s.delivered.length, 0);
  });

  it("G4 no Word sample but a PDF/Excel just sent ⇒ drafts a new contract FROM it without asking 'chưa có mẫu'", async () => {
    const s = await setup({ scenario: { values: () => ({}) } });
    let user = "";
    s.deps.llm = async (system, u) => (system.includes("NHÁP hợp đồng") ? ((user = u), DRAFT_JSON) : "{}");
    s.deps.recentContext = async () => [{ name: "bao-gia-tour.pdf", text: "Báo giá tour Phương Nam: 8 khách, 19.000.390 đồng/khách" }];
    const r = await runContractFlow("soạn hợp đồng cho khách tour Phương Nam", s.deps);
    assert.match(r!.reply, /^Chưa có file Word mẫu nên em soạn bản mới dựa trên «bao-gia-tour\.pdf»/);
    assert.doesNotMatch(r!.reply, /Em chưa có hợp đồng mẫu/);
    assert.match(user, /TÀI LIỆU THAM KHẢO «bao-gia-tour\.pdf»/);
    assert.equal(s.delivered.length, 1);
  });
});

// [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §12 — vòng soạn → chủ xem file → gửi (ca thật 16:02–16:06)
describe("PHASE-0.120 contract-flow — §12 cell giữ trọn vòng", () => {
  it("A2 'soạn như vậy nhé, xong gửi anh bản nháp' at the notes question builds the file", async () => {
    const s = await setup({ docs: [{ fileName: "Mau.docx", agoMs: 60_000 }], scenario: { values: () => ({ values: ALL, missing: [] }) } });
    await runContractFlow("soạn hợp đồng theo file này cho công ty Sao Mai", s.deps);
    const done = await runContractFlow("soạn như vậy nhé, xong gửi anh bản nháp", s.deps);
    assert.equal(s.persisted.length, 1);
    assert.match(done!.reply, /Em soạn xong/);
  });

  it("B1 'gửi file word cho anh' ⇒ the file the CELL made is delivered again; nothing made ⇒ said plainly; a named recipient is NOT a resend", async () => {
    const s = await setup({ scenario: { values: () => ({}) } });
    const buf = await buildContractDocx();
    s.deps.chatDocs = () => [
      { relPath: "media/a/t/doc-12345--hop-dong-chu-gui.docx", fileName: "hop-dong-chu-gui.docx", savedAt: NOW.getTime() - 60_000 },
      { relPath: "media/a/t/doc-gen1729--hop-dong - sửa 20261018.docx", fileName: "hop-dong - sửa 20261018.docx", savedAt: NOW.getTime() - 3 * 60_000 },
    ];
    s.deps.loadDoc = () => buf;
    const r = await runContractFlow("gửi file word cho anh", s.deps);
    assert.match(r!.reply, /Em đã gửi lại file «hop-dong - sửa 20261018\.docx»/);
    assert.equal(s.delivered[0]!.fileName, "hop-dong - sửa 20261018.docx");
    assert.doesNotMatch(r!.reply, /lỗi hệ thống/);

    const none = await setup({ scenario: { values: () => ({}) } });
    // [2026-11-14 07:04 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 / AF-12 — nothing of the contract flow to resend ⇒ the turn goes to the model (was the fixed "chưa soạn file nào")
    assert.equal(await runContractFlow("gửi lại file cho anh xem", none.deps), undefined);
    assert.equal(await runContractFlow("gửi anh file đó", none.deps), undefined, "ca thật 14/11: a file just FOUND in the Vault is the model's job (send_document)");
    assert.equal(await runContractFlow("gửi file cho anh Truyền", none.deps), undefined);
  });

  it("B2 right after the cell built a file, 'file đâu' re-delivers THAT file (by the session's file name)", async () => {
    const s = await setup({ docs: [{ fileName: "Mau.docx", agoMs: 60_000 }], scenario: { values: () => ({ values: ALL, missing: [] }) } });
    await runContractFlow("soạn hợp đồng theo file này cho công ty Sao Mai", s.deps);
    await runContractFlow("không", s.deps);
    const made = s.delivered[0]!.fileName;
    const real = s.deps.chatDocs;
    s.deps.chatDocs = () => [...real(), { relPath: "media/a/t/doc-gen9--x", fileName: made, savedAt: NOW.getTime() }];
    s.deps.loadDoc = () => s.persisted[0]!.data;
    const r = await runContractFlow("file đâu em", s.deps);
    assert.equal(s.delivered.length, 2);
    assert.equal(s.delivered[1]!.fileName, made);
    assert.match(r!.reply, /gửi lại file/);
  });

  it("A5 'soạn lại' + pasted wanted text right after the owner sent the contract ⇒ the cell revises THAT file (ca 16:23), never the model", async () => {
    const s = await setup({
      docs: [{ fileName: "hop-dong-thanh-toan-tour-phuong-nam.docx", agoMs: 2 * 60_000 }, { fileName: "template-kich-ban-xay-kenh-tiktok_1.docx", agoMs: 30 * 60_000 }],
      scenario: { values: () => ({ values: {}, edits: [{ from: "Hai bên thanh toán theo tiến độ, không phát sinh phụ phí ngoài hợp đồng.", to: "Bên B đã đặt cọc 30% tổng giá trị hợp đồng; phần còn lại thanh toán theo tiến độ." }] }) },
    });
    const text = "soạn lại\nĐiều 2.4: Bên B đã đặt cọc 30% tổng giá trị hợp đồng: 45.600.936đ\n\nLưu ý:\n- Các điều khoản khác giữ nguyên như bản gốc.";
    const r = await runContractFlow(text, s.deps);
    assert.match(r!.reply, /^Em soạn lại xong «hop-dong-thanh-toan-tour-phuong-nam - v2 sửa 20261018-1400\.docx»/);
    assert.equal(s.delivered.length, 1);
    // không có việc hợp đồng nào đang mở và không có file vừa gửi ⇒ không phải việc của luồng này
    const none = await setup({ scenario: { values: () => ({}) } });
    assert.equal(await runContractFlow(text, none.deps), undefined);
  });

  it("C4 the saved card lists EVERY party of the file (bên B new value + kept sides) so sending to a party is not a mismatch", async () => {
    const s = await setup({ docs: [{ fileName: "Mau.docx", agoMs: 60_000 }], scenario: { values: () => ({ values: ALL, missing: [] }) } });
    await runContractFlow("soạn hợp đồng theo file này cho công ty Sao Mai", s.deps);
    await runContractFlow("không", s.deps);
    const m = s.metas[0]!.meta as { parties?: string[] };
    assert.ok(m.parties?.includes(NEW_CUSTOMER_VALUES.ben_b!), JSON.stringify(m.parties));
  });
});

// [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §13 — R-FILE-VERSION v1 trong luồng hợp đồng
describe("PHASE-0.120 contract-flow — §13 phiên bản", () => {
  const PAY = "Hai bên thanh toán theo tiến độ, không phát sinh phụ phí ngoài hợp đồng.";
  it("V1 owner's file = v1 (bản chủ gửi), revise = v2, 'sửa …' = v3 of the SAME family; each version records request / changed / kept; the model sees the whole chain + keep rule", async () => {
    const users: string[] = [];
    let round = 0;
    const s = await setup({
      docs: [{ fileName: "hop-dong-tour.docx", agoMs: 2 * 60_000 }],
      scenario: {
        values: () =>
          ++round === 1
            ? { values: {}, edits: [{ from: PAY, to: "Bên B đặt cọc trước 30% khi ký; phần còn lại thanh toán theo tiến độ." }] }
            : { values: {}, edits: [{ from: PAY, to: "Bên B đặt cọc trước 30% khi ký; phần còn lại thanh toán trước ngày 16/11/2026." }] },
      },
    });
    const llm0 = s.deps.llm!;
    s.deps.llm = async (sys, user, o) => (users.push(user), llm0(sys, user, o));
    s.deps.versions = { store: createVersionStore(fs.mkdtempSync(path.join(os.tmpdir(), "fvc-"))), thread: "a:t" };

    const r1 = await runContractFlow("soạn lại hợp đồng tour sang đặt cọc trước 30%", s.deps);
    assert.match(r1!.reply, /^Bản v2 \(sửa từ v1\) · 18\/10 14:00/);
    assert.equal(s.delivered[0]!.fileName, "hop-dong-tour - v2 sửa 20261018-1400.docx");
    const fam = s.deps.versions.store.latestInThread("a:t", NOW.getTime())!;
    assert.deepEqual(fam.versions.map((v) => [v.v, v.origin]), [[1, "owner_upload"], [2, "cell_flow"]]);
    assert.match(fam.versions[1]!.request, /đặt cọc trước 30%/);
    assert.equal(fam.versions[1]!.changed[0]!.label, "Điều khoản");
    assert.match(fam.versions[1]!.kept, /giữ nguyên .* trường/);

    const r2 = await runContractFlow("sửa: phần còn lại thanh toán trước ngày 16/11/2026", s.deps);
    assert.match(r2!.reply, /^Bản v3 \(sửa từ v2\)/);
    const fam2 = s.deps.versions.store.read(fam.family)!;
    assert.equal(fam2.versions.length, 3);
    assert.equal(fam2.versions[2]!.file_name, "hop-dong-tour - v3 sửa 20261018-1400.docx");
    assert.match(users.at(-1)!, /LỊCH SỬ SỬA «hop-dong-tour» \(2 bản/);
    assert.match(users.at(-1)!, /KHÔNG được làm mất/);
  });

  // [2026-10-18 06:16 PM Johnny Chu - Chu Hoàng Anh] v1.1 FV-11 — chủ sửa tay bản v2 trong Word, gửi lại rồi nhắn "soạn lại …"
  it("V3 a hand-edited file with the same root name continues the family: its bytes become v(n+1) 'owner_edit', the new draft v(n+2)", async () => {
    const s = await setup({ docs: [{ fileName: "hop-dong-tour.docx", agoMs: 60_000 }], scenario: { values: () => ({ values: {}, edits: [{ from: PAY, to: "Bên B đặt cọc trước 30% khi ký." }] }) } });
    const store = createVersionStore(fs.mkdtempSync(path.join(os.tmpdir(), "fvc-")));
    const fam = store.start({ root: "hop-dong-tour", ext: "docx", thread: "a:t", first: { parent_v: null, file_name: "hop-dong-tour - v2 sửa 20261018-1300.docx", sha: "old", at: NOW.toISOString(), origin: "cell_flow", request: "lần trước", changed: [], added: [], removed: [], kept: "", notes: [] } })!;
    s.deps.versions = { store, thread: "a:t" };
    const r = await runContractFlow("soạn lại hợp đồng tour sang đặt cọc trước 30%", s.deps);
    assert.match(r!.reply, /^Bản v3 \(sửa từ v2\)/);
    assert.deepEqual(store.read(fam.family)!.versions.map((v) => [v.v, v.origin]), [[1, "cell_flow"], [2, "owner_edit"], [3, "cell_flow"]]);
    assert.equal(s.delivered[0]!.fileName, "hop-dong-tour - v3 sửa 20261018-1400.docx");
  });

  // [2026-10-18 06:48 PM Johnny Chu - Chu Hoàng Anh] ca thật 18/10 18:37 — trường "Tổng giá trị" nằm trong câu điều khoản model cũng sửa ⇒ trước đây "không thay được …" và dừng
  it("V4 a field inside a clause the model also rewrote counts as replaced by that clause; a value the clause does not carry is a warning, never a stop", async () => {
    const s = await setup({
      docs: [{ fileName: "hop-dong-tour.docx", agoMs: 60_000 }],
      scenario: { values: () => ({ values: { tong: "45.600.936" }, edits: [{ from: "Tổng giá trị hợp đồng: 36.000.000 đồng (Bằng chữ: Ba mươi sáu triệu đồng chẵn).", to: "Tổng giá trị hợp đồng: 45.600.936 đồng; Bên B đặt cọc trước 30%." }] }) },
    });
    const r = await runContractFlow("sửa lại tổng giá trị 45.600.936 và đặt cọc 30%", s.deps);
    assert.doesNotMatch(r!.reply, /Em chưa dựng được file/);
    assert.match(r!.reply, /Em soạn lại xong/);
    assert.equal(s.delivered.length, 1);
    const text = await extractDocxText(s.persisted[0]!.data, 400_000);
    assert.match(text, /45\.600\.936 đồng; Bên B đặt cọc trước 30%/);
    assert.doesNotMatch(text, /36\.000\.000/);
    assert.match(r!.reply, /kiểm lại số\/chữ trong câu đó/, "bằng chữ của trường không có trong câu sửa ⇒ nhắc kiểm");
  });

  it("V2 a contract for a NEW customer from a template starts its own family at v1 (no version tail in the name)", async () => {
    const s = await setup({ docs: [{ fileName: "Mau.docx", agoMs: 60_000 }], scenario: { values: () => ({ values: ALL, missing: [] }) } });
    s.deps.versions = { store: createVersionStore(fs.mkdtempSync(path.join(os.tmpdir(), "fvc-"))), thread: "a:t" };
    await runContractFlow("soạn hợp đồng theo file này cho công ty Sao Mai", s.deps);
    const done = await runContractFlow("không", s.deps);
    assert.match(done!.reply, /^Bản v1 · 18\/10 14:00/);
    assert.doesNotMatch(s.delivered[0]!.fileName, / v\d+ sửa /);
    assert.equal(s.deps.versions.store.latestInThread("a:t", NOW.getTime())!.versions.length, 1);
  });
});

// [2026-10-18 07:20 PM Johnny Chu - Chu Hoàng Anh] ca thật 19:11 — anh Truyền là BÊN A
describe("partyNamesInDoc", () => {
  it("P1 names of both sides come from the file text", async () => {
    const { partyNamesInDoc } = await import("./contract-flow.js");
    const names = partyNamesInDoc(["BÊN A: Ông LÊ ĐÌNH TRUYỀN (Bên cung cấp dịch vụ)", "BÊN B: Bà NGUYỄN PHƯƠNG NAM", "Đại diện: Ông Trần Văn B", "Điều 1: Bên A cam kết"]);
    assert.ok(names.some((n) => /LÊ ĐÌNH TRUYỀN/.test(n)), JSON.stringify(names));
    assert.ok(names.some((n) => /NGUYỄN PHƯƠNG NAM/.test(n)));
    assert.ok(names.includes("Trần Văn B"));
  });
});
