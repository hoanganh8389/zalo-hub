// [2026-10-17 11:28 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT3 — soạn hợp đồng (compose_contract) rồi GỬI qua cổng 0.120 (send_to_contact): thẻ hợp đồng, hỏi lại khi bên B ≠ người nhận, file sửa tay thì không còn là "hợp đồng của cell".
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { API } from "zca-js";
import { ThreadType } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { AccountConfig } from "../config/account-store.js";
import type { TemplateField } from "./compose.js";

const ACC = "acc-ct3";
const OWNER = "920000000000000001";
const ABC = "920000000000000002";
const NAM = "920000000000000003";
const COLD = "920000000000000004";

let dataDir: string;
let tools: typeof import("../agent/tools/outreach-tools.js");
let ct: typeof import("../agent/tools/owner-tools/contract-template-tools.js");
let search: typeof import("../outreach/recipient-search.js");
let media: typeof import("../conversation/media-store.js");
let meta: typeof import("./generated-meta.js");
let database: typeof import("../conversation/database.js");
let helper: typeof import("./contract-docx-test-helper.js");

before(async () => {
  dataDir = setupTestEnv({ SCHEDULER_SEND_GAP_MS: "0", OUTREACH_MAX_PER_DAY: "20" });
  tools = await import("../agent/tools/outreach-tools.js");
  ct = await import("../agent/tools/owner-tools/contract-template-tools.js");
  search = await import("../outreach/recipient-search.js");
  media = await import("../conversation/media-store.js");
  meta = await import("./generated-meta.js");
  database = await import("../conversation/database.js");
  helper = await import("./contract-docx-test-helper.js");
  const threads = await import("../conversation/thread-store.js");
  const history = await import("../conversation/history-store.js");
  for (const [id, name] of [[OWNER, "Chủ"], [ABC, "Công ty CP Lữ hành Sao Mai"], [NAM, "Nam Trần"]] as const) {
    await threads.recordThreadActivity({ accountId: ACC, threadId: id, threadType: 0, displayName: name, lastSenderName: name });
    await history.appendMessage(ACC, id, { role: "user", content: "hi", senderId: id });
  }
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

const account = { id: ACC, ownerUserId: OWNER, tenantId: 0 } as unknown as AccountConfig;
const api = {} as unknown as API;
const ctxOf = (turnId: number) =>
  ({
    account,
    agent: { disabledTools: [] },
    message: { accountId: ACC, threadId: OWNER, threadType: ThreadType.User, isGroup: false, senderId: OWNER, senderName: "Chủ", text: "", images: [], msgId: "m", cliMsgId: "c", isSelf: false, mentionsMe: false },
    batch: [],
    port: { surface: "zalo_personal", zalo: api },
    turnId,
  }) as never;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = (t: any, input: unknown) => t.execute(t.inputSchema.parse(input), { toolCallId: "1", messages: [] });
const refOf = async (q: string) => (await search.findRecipients({ accountId: ACC, ownerThreadId: OWNER, query: q }))[0]!.ref;
const text = (v: unknown): string => (v && typeof v === "object" && "loi" in v ? String((v as { loi: unknown }).loi) : JSON.stringify(v));

const FIELDS: TemplateField[] = [
  { key: "so_hd", label: "Số hợp đồng", sample: "16/2026/HĐDV-PN", kind: "text", required: true },
  { key: "ben_b", label: "Tên bên B", sample: "Công ty TNHH Biển Xanh", kind: "text", required: true, role: "party" },
  { key: "tong", label: "Tổng giá trị", sample: "36.000.000", kind: "money", required: true },
];

/** soạn thật bằng compose_contract (file mẫu dựng bằng docx thật) và trả meta của file kết quả */
async function composeFor(party: string, number: string): Promise<{ fileName: string }> {
  const original = await helper.buildContractDocx();
  const store = await import("./template-store.js");
  store.saveTemplate(ACC, { name: "Mẫu du lịch", fileName: "mau.docx", data: original, fields: FIELDS }, { replace: true });
  const deps = ct.realDeps({ deliver: async () => "", remember: async () => "queued" });
  const out = await ct.composeContract(
    { accountId: ACC, threadId: OWNER, isOwner: true },
    { template: "Mẫu du lịch", output_name: `hd-${number.replace(/\W/g, "")}`, values: [{ key: "so_hd", value: number }, { key: "ben_b", value: party }, { key: "tong", value: "112.500.000" }] },
    deps,
  );
  assert.ok(typeof out === "string" && out.includes("Đã dựng file"), text(out));
  return { fileName: `hd-${number.replace(/\W/g, "")}.docx` };
}

describe("CT3: gửi hợp đồng qua cổng 0.120", () => {
  it("compose ghi bản ghi theo SHA của file; thẻ hợp đồng nêu mẫu, bên B, số hợp đồng, tổng tiền", async () => {
    const { fileName } = await composeFor("Công ty CP Lữ hành Sao Mai", "HD-20261105");
    const doc = media.listStoredDocuments(ACC, OWNER).find((d) => d.fileName === fileName)!;
    const m = meta.readGeneratedMeta(ACC, meta.sha256(media.loadStoredDocument(doc.relPath)!))!;
    assert.equal(m.template, "Mẫu du lịch");
    assert.equal(m.party, "Công ty CP Lữ hành Sao Mai");
    const card = meta.contractCardLines(m).join("\n");
    assert.match(card, /Bên B: Công ty CP Lữ hành Sao Mai/);
    assert.match(card, /Số hợp đồng: HD-20261105/);
    assert.match(card, /Tổng giá trị: 112\.500\.000/);
  });

  it("gửi đúng khách: nháp có file + contract_card; KHÔNG bị chặn", async () => {
    const { fileName } = await composeFor("Công ty CP Lữ hành Sao Mai", "HD-20261106");
    const d = await run(tools.createSendToContactTool(ctxOf(1)), { refs: [await refOf("Sao Mai")], text: "Gửi anh/chị hợp đồng.", attachment: fileName });
    assert.match(d.draft.preview, new RegExp(`📎 kèm file: ${fileName}`));
    assert.match(String(d.contract_card), /Bên B: Công ty CP Lữ hành Sao Mai/);
    assert.match(String(d.contract_card), /112\.500\.000/);
  });

  it("BR-9: người nhận KHÁC bên B ⇒ không tạo nháp, hỏi lại; xác nhận rồi mới tạo", async () => {
    const { fileName } = await composeFor("Công ty CP Lữ hành Sao Mai", "HD-20261107");
    const refs = [await refOf("Nam")];
    const blocked = await run(tools.createSendToContactTool(ctxOf(2)), { refs, text: "Gửi hợp đồng.", attachment: fileName });
    assert.match(text(blocked), /lập cho «Công ty CP Lữ hành Sao Mai» nhưng người nhận là «Nam Trần»/);
    assert.equal(blocked.draft, undefined, "chưa có nháp nào");
    const ok = await run(tools.createSendToContactTool(ctxOf(3)), { refs: [await refOf("Nam")], text: "Gửi hợp đồng.", attachment: fileName, confirm_recipient_mismatch: true });
    assert.ok(ok.draft, "chủ đã xác nhận ⇒ tạo nháp");
    assert.match(String(ok.contract_card), /Sao Mai/);
  });

  it("người nhận CHƯA TỪNG nhắn (nháp chờ) cũng được kiểm bên B: tên khác ⇒ hỏi lại, không giữ nháp", async () => {
    const threads = await import("../conversation/thread-store.js");
    await threads.recordThreadActivity({ accountId: ACC, threadId: COLD, threadType: 0, displayName: "Tuấn Lê", lastSenderName: "Tuấn Lê" });
    const { fileName } = await composeFor("Công ty CP Lữ hành Sao Mai", "HD-20261109");
    const r = await run(tools.createSendToContactTool(ctxOf(6)), { refs: [await refOf("Tuấn")], text: "Gửi hợp đồng.", attachment: fileName });
    assert.match(text(r), /nhưng người nhận là «Tuấn Lê»/);
  });

  it("file đã bị SỬA TAY (byte khác) hoặc file thường ⇒ không còn là hợp đồng của cell: không thẻ, không chặn", async () => {
    media.persistDocumentBytes(ACC, OWNER, "tay1", "hop-dong-sua-tay.docx", Buffer.from("PK-da-sua-tay"));
    const d = await run(tools.createSendToContactTool(ctxOf(4)), { refs: [await refOf("Nam")], text: "Gửi file.", attachment: "sua tay" });
    assert.ok(d.draft);
    assert.equal(d.contract_card, undefined);
  });

  it("mẫu không đánh dấu role party ⇒ có thẻ nhưng KHÔNG chặn (không có gì để so)", async () => {
    const original = await helper.buildContractDocx();
    const store = await import("./template-store.js");
    const noRole = FIELDS.map(({ role: _r, ...f }) => f as TemplateField);
    store.saveTemplate(ACC, { name: "Mẫu không role", fileName: "m2.docx", data: original, fields: noRole }, { replace: true });
    const deps = ct.realDeps({ deliver: async () => "", remember: async () => "queued" });
    await ct.composeContract({ accountId: ACC, threadId: OWNER, isOwner: true }, { template: "Mẫu không role", output_name: "hd-norole", values: [{ key: "so_hd", value: "KH-20261108" }, { key: "ben_b", value: "Công ty Lạ" }, { key: "tong", value: "5.000.000" }] }, deps);
    const d = await run(tools.createSendToContactTool(ctxOf(5)), { refs: [await refOf("Nam")], text: "Gửi.", attachment: "hd-norole" });
    assert.ok(d.draft);
    assert.match(String(d.contract_card), /Tên bên B: Công ty Lạ/);
  });
});

// [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §12 C4 — anh Truyền là BÊN A của hợp đồng soạn lại ⇒ gửi anh ấy không phải gửi nhầm
describe("mismatchedRecipients — mọi bên ký", () => {
  it("C4 a recipient who is ANY party (bên A or bên B) is not a mismatch; nobody of the parties still is", () => {
    assert.deepEqual(meta.mismatchedRecipients("", ["Truyền Lê"], ["Ông Lê Đình Truyền", "Bà Nguyễn Phương Nam"]), []);
    assert.deepEqual(meta.mismatchedRecipients("Bà Nguyễn Phương Nam", ["Truyền Lê"], ["Ông Lê Đình Truyền"]), []);
    assert.deepEqual(meta.mismatchedRecipients("Bà Nguyễn Phương Nam", ["Hà Vũ"], ["Ông Lê Đình Truyền"]), ["Hà Vũ"]);
  });
});

describe("mismatchedRecipients / role", () => {
  it("khớp lỏng: tên ngắn nằm trong tên dài, hoặc chung một từ ≥ 3 ký tự; khác hẳn ⇒ nghi gửi nhầm", () => {
    assert.deepEqual(meta.mismatchedRecipients("Công ty CP Lữ hành Sao Mai", ["Sao Mai"]), []);
    assert.deepEqual(meta.mismatchedRecipients("Công ty CP Lữ hành Sao Mai", ["Chị Lan (Sao Mai Travel)"]), []);
    assert.deepEqual(meta.mismatchedRecipients("Công ty CP Lữ hành Sao Mai", ["Nam Trần", "Hà Vũ"]), ["Nam Trần", "Hà Vũ"]);
    assert.deepEqual(meta.mismatchedRecipients("", ["Bất kỳ ai"]), [], "không có bên B ⇒ không kiểm");
    assert.deepEqual(meta.mismatchedRecipients("Công ty ABC", ["!!!"]), ["!!!"], "tên rỗng sau khi chuẩn hoá ⇒ không so được ⇒ coi là lệch");
    assert.deepEqual(meta.mismatchedRecipients("Công ty ABC", ["Phòng KD ABC"]), []);
    // tên ngắn chứa trong tên dài mà KHÔNG có từ nào ≥ 3 ký tự chung: chỉ nhờ phép "chứa nhau" mới nhận ra
    assert.deepEqual(meta.mismatchedRecipients("Vũ Hà", ["Anh Vũ Hà"]), []);
    assert.deepEqual(meta.mismatchedRecipients("Anh Vũ Hà", ["Vũ Hà"]), []);
    // từ 1–2 ký tự chung KHÔNG đủ để coi là cùng một bên ("Lê" ở cả hai)
    assert.deepEqual(meta.mismatchedRecipients("Công ty Lê Văn", ["Lê Hà"]), ["Lê Hà"]);
    // không có bên B ⇒ không kiểm, kể cả khi tên người nhận rỗng sau chuẩn hoá
    assert.deepEqual(meta.mismatchedRecipients("", ["!!!"]), []);
  });
  it("chỉ MỘT trường được đánh dấu party", async () => {
    const { validateFieldDefs } = await import("./compose.js");
    const two = FIELDS.map((f) => (f.key === "so_hd" ? { ...f, role: "party" as const } : f));
    const c = validateFieldDefs(two, "Số: 16/2026/HĐDV-PN Công ty TNHH Biển Xanh 36.000.000");
    assert.ok(c.errors.some((e) => /chỉ một trường được đánh dấu role "party"/.test(e)), c.errors.join("|"));
  });
});
