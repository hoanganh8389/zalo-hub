// [2026-10-17 11:36 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT3 — dòng notebook sau khi gửi hợp đồng thật: chỉ khi file là hợp đồng của cell VÀ có người nhận thật; không bao giờ ném lỗi.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

const ACC = "acc-note";
let dataDir: string;
let sn: typeof import("./send-note.js");
let gm: typeof import("./generated-meta.js");
let database: typeof import("../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv();
  sn = await import("./send-note.js");
  gm = await import("./generated-meta.js");
  database = await import("../conversation/database.js");
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

const BYTES = Buffer.from("PK-hop-dong");
const META = { template: "Mẫu du lịch", fileName: "hd.docx", at: "2026-10-17T00:00:00Z", party: "Công ty CP Sao Mai", changes: [{ label: "Số hợp đồng", to: "HD-20261105" }, { label: "Tổng giá trị", to: "112.500.000" }] };
const att = { relPath: "media/x/y/doc-1--hd.docx", fileName: "hd.docx" };
const load = (b: Buffer | null) => () => b;

describe("noteContractSent", () => {
  it("hợp đồng của cell + đã gửi thật ⇒ ghi MỘT dòng nêu người nhận, bên B, số HĐ, tổng tiền", async () => {
    gm.saveGeneratedMeta(ACC, gm.sha256(BYTES), META);
    const notes: { text: string; title: string }[] = [];
    const r = await sn.noteContractSent(ACC, att, [{ name: "Sao Mai", status: "sent" }, { name: "Nam Trần", status: "blocked" }], undefined, { load: load(BYTES), remember: async (text, title) => void notes.push({ text, title }), now: () => new Date("2026-10-17T03:00:00Z") });
    assert.equal(r, "noted");
    assert.equal(notes.length, 1);
    assert.match(notes[0]!.text, /^Đã gửi hợp đồng cho Sao Mai lúc /);
    assert.ok(!/Nam Trần/.test(notes[0]!.text), "người bị chặn không được ghi là đã nhận");
    assert.match(notes[0]!.text, /Bên B: Công ty CP Sao Mai/);
    assert.match(notes[0]!.text, /Số hợp đồng: HD-20261105/);
    assert.match(notes[0]!.text, /Tổng giá trị: 112\.500\.000/);
    assert.equal(notes[0]!.title, "Đã gửi hợp đồng: Công ty CP Sao Mai");
  });

  it("không ghi khi: không có file, chưa ai nhận (blocked / failed / scheduled), file không phải hợp đồng của cell (byte khác), file đọc không được", async () => {
    gm.saveGeneratedMeta(ACC, gm.sha256(BYTES), META);
    const calls: string[] = [];
    const d = { load: load(BYTES), remember: async (t: string) => void calls.push(t) };
    assert.equal(await sn.noteContractSent(ACC, null, [{ name: "A", status: "sent" }], undefined, d), "skipped");
    for (const status of ["blocked", "failed", "scheduled"]) assert.equal(await sn.noteContractSent(ACC, att, [{ name: "A", status }], undefined, d), "skipped", status);
    assert.equal(await sn.noteContractSent(ACC, att, [{ name: "A", status: "sent" }], undefined, { ...d, load: load(Buffer.from("PK-sua-tay")) }), "skipped");
    assert.equal(await sn.noteContractSent(ACC, att, [{ name: "A", status: "sent" }], undefined, { ...d, load: load(null) }), "skipped");
    assert.equal(await sn.noteContractSent("acc-khac", att, [{ name: "A", status: "sent" }], undefined, d), "skipped", "bản ghi của số khác không dùng chung");
    assert.deepEqual(calls, []);
  });

  it("ghi sổ ném lỗi ⇒ nuốt, không văng lên (báo cáo gửi cho chủ không được hỏng)", async () => {
    gm.saveGeneratedMeta(ACC, gm.sha256(BYTES), META);
    const r = await sn.noteContractSent(ACC, att, [{ name: "A", status: "sent" }], undefined, { load: load(BYTES), remember: async () => { throw new Error("outbox hỏng"); } });
    assert.equal(r, "skipped");
  });

  it("đường thật (không tiêm remember): thiếu axis / chủ tắt ghi nhớ / số chưa nối máy chủ ⇒ skipped, không ném", async () => {
    gm.saveGeneratedMeta(ACC, gm.sha256(BYTES), META);
    const base = { load: load(BYTES) };
    assert.equal(await sn.noteContractSent(ACC, att, [{ name: "A", status: "sent" }], undefined, base), "skipped");
    const axis = { tenantId: 0, accountId: ACC, userHash: "h".repeat(64), traceId: "t", role: "owner", anchorMsgId: "m", capture: { files: true, remember: false }, rememberCalls: 0 } as never;
    assert.equal(await sn.noteContractSent(ACC, att, [{ name: "A", status: "sent" }], axis, base), "skipped");
    const on = { ...(axis as object), capture: { files: true, remember: true } } as never;
    assert.equal(await sn.noteContractSent(ACC, att, [{ name: "A", status: "sent" }], on, base), "skipped", "tenantId 0 ⇒ chưa nối máy chủ lưu sổ");
  });
});
