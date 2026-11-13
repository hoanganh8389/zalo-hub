import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildIntentSystem, extractIntent, hasSchedulePhrase, isSelfQuery, looksLikeRequest, resolveWhen, validateIntent, intentSchema } from "./outreach-intent.js";

const TZ = "Asia/Ho_Chi_Minh";
const NOW = new Date("2026-10-17T17:20:00Z"); // 00:20 ngày 18/10 giờ VN
const OWNER = ["Chu", "Hana"];
const V = (o: unknown, text: string) => validateIntent(intentSchema.parse(o), text, NOW, TZ, OWNER);

describe("PHASE-0.120 intent — gates", () => {
  it("I1 looksLikeRequest: verbs of asking to message/remind yes; chat and lookups no", () => {
    for (const t of ["nhắn cho chị Trang là mai họp", "gửi tài liệu này cho chị Trang", "tạo lịch 20h thông báo các nhóm Lớp học", "nửa tiếng nữa nhắn tin nhắc anh Chu đi đón con", "Gửi nhóm Kinh doanh, lên lịch 30 phút nữa nhắc chị Trang"]) assert.equal(looksLikeRequest(t), true, t);
    for (const t of ["hôm nay doanh số thế nào", "ok", "xin chào", ""]) assert.equal(looksLikeRequest(t), false, t);
  });
  it("I2 hasSchedulePhrase", () => {
    for (const t of ["30 phút nữa nhắn chị Trang", "nửa tiếng nữa nhắc anh", "tạo lịch 20h thông báo", "lên lịch gửi nhóm", "thông báo lúc 20h tối nay"]) assert.equal(hasSchedulePhrase(t), true, t);
    for (const t of ["nhắn cho chị Trang là mai họp", "gửi tài liệu này cho chị Trang"]) assert.equal(hasSchedulePhrase(t), false, t);
  });
});

describe("PHASE-0.120 intent — resolveWhen", () => {
  it("W1 in_minutes and a wall-clock time in the zone; past / far / bad are errors", () => {
    const a = resolveWhen({ in_minutes: 30 }, NOW, TZ) as { at: Date };
    assert.equal(a.at.toISOString(), "2026-10-17T17:50:00.000Z");
    const b = resolveWhen({ date: "2026-10-18", time: "20:00" }, NOW, TZ) as { at: Date };
    assert.equal(b.at.toISOString(), "2026-10-18T13:00:00.000Z");
    assert.deepEqual(resolveWhen({ date: "2026-10-18", time: "00:00" }, NOW, TZ), { error: "past" });
    assert.deepEqual(resolveWhen({ date: "2026-12-30", time: "09:00" }, NOW, TZ), { error: "far" });
    assert.deepEqual(resolveWhen({ date: "2026-02-30", time: "09:00" }, NOW, TZ), { error: "bad" });
  });
});

describe("PHASE-0.120 intent — validate (the 4 cases of the owner + safety)", () => {
  it("V1 case A: group + 30 minutes later", () => {
    const v = V({ action: "send", recipients: [{ query: "Kinh doanh", kind: "group" }], body: "nhắc chị Trang nộp báo cáo", when: { in_minutes: 30 } }, "Gửi nhóm Kinh doanh, lên lịch 30 phút nữa nhắc chị Trang nộp báo cáo");
    assert.equal(v.kind, "ok");
    assert.equal((v as { when?: { at: Date } }).when?.at.toISOString(), "2026-10-17T17:50:00.000Z");
  });
  it("V2 case B: send_file to chị Trang with attachment 'last' and no body is allowed", () => {
    const v = V({ action: "send_file", recipients: [{ query: "chị Trang" }], body: "", attachment: "last" }, "Gửi tài liệu này cho chị Trang");
    assert.equal(v.kind, "ok");
  });
  it("V3 case C: group_pattern at 20h tonight", () => {
    const v = V({ action: "send", recipients: [{ query: "Lớp học", kind: "group_pattern" }], body: "tối nay có buổi đào tạo", when: { date: "2026-10-18", time: "20:00" } }, "Tạo lịch 20h thông báo các nhóm Lớp học tối nay có buổi đào tạo");
    assert.equal(v.kind, "ok");
  });
  it("V4 case D: reminder for the owner himself ⇒ schedule_self; a 'send' whose only recipient is the owner is converted", () => {
    const a = V({ action: "schedule_self", recipients: [], body: "đi đón con", when: { in_minutes: 30 } }, "nửa tiếng nữa nhắn tin nhắc anh Chu đi đón con");
    assert.equal(a.kind, "ok");
    const b = V({ action: "send", recipients: [{ query: "anh Chu" }], body: "đi đón con", when: { in_minutes: 30 } }, "nửa tiếng nữa nhắn nhắc anh Chu đi đón con");
    assert.equal(b.kind, "ok");
    assert.equal((b as { intent: { action: string } }).intent.action, "schedule_self");
    assert.equal(isSelfQuery("tôi", OWNER), true);
    assert.equal(isSelfQuery("chị Trang", OWNER), false);
  });
  it("V5 safety: a recipient the owner never said ⇒ none; a self reminder without a time ⇒ ask when; a past time ⇒ ask past", () => {
    assert.equal(V({ action: "send", recipients: [{ query: "Nguyễn Văn Bình" }], body: "họp" }, "nhắn chị Lan là họp").kind, "none");
    assert.deepEqual(V({ action: "schedule_self", body: "đi đón con" }, "nhắc anh đi đón con"), { kind: "ask", why: "when" });
    assert.deepEqual(V({ action: "send", recipients: [{ query: "chị Lan" }], body: "họp", when: { date: "2026-10-18", time: "00:00" } }, "00h nhắn chị Lan là họp"), { kind: "ask", why: "past" });
    assert.equal(V({ action: "none" }, "xin chào").kind, "none");
    // "gửi cho anh file báo giá": the owner asks to send something to HIMSELF - not a reminder, must not ask "mấy giờ"
    assert.equal(V({ action: "send", recipients: [{ query: "anh" }], body: "file báo giá" }, "gửi cho anh file báo giá").kind, "none");
    assert.equal(V({ action: "schedule_self", body: "file báo giá" }, "gửi cho anh file báo giá").kind, "none");
    assert.equal(V({ action: "send", recipients: [], body: "x" }, "nhắn x").kind, "none");
  });
});

describe("PHASE-0.120 intent — extractIntent (LLM → JSON → code)", () => {
  const deps = (llm: (s: string, u: string) => Promise<string>) => ({ llm, now: NOW, tz: TZ, ownerNames: OWNER });
  it("E1 JSON in a fenced block is read; the system prompt carries the current time and the owner's name", async () => {
    let sys = "";
    const v = await extractIntent("nhắn chị Lan là mai họp", deps(async (s) => { sys = s; return '```json\n{"action":"send","recipients":[{"query":"chị Lan","kind":"person"}],"body":"mai họp","when":null,"attachment":null}\n```'; }));
    assert.equal(v.kind, "ok");
    assert.match(sys, /2026-10-18 00:20/);
    assert.match(sys, /Chu, Hana/);
  });
  it("E2 bad JSON, schema violation, error, timeout ⇒ none (never throws)", async () => {
    assert.deepEqual(await extractIntent("x", deps(async () => "xin lỗi tôi không hiểu")), { kind: "none" });
    assert.deepEqual(await extractIntent("x", deps(async () => '{"action":"hack"}')), { kind: "none" });
    assert.deepEqual(await extractIntent("x", deps(async () => { throw new Error("boom"); })), { kind: "none" });
    assert.deepEqual(await extractIntent("x", { ...deps(() => new Promise<string>(() => undefined)), timeoutMs: 20 }), { kind: "none" });
  });
});

// [2026-10-24 02:06 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 T131-02 — deadlineFromDocument (pure)
import { deadlineFromDocument } from "./outreach-intent.js";
describe("PHASE-0.131 intent — deadline that lives in a document", () => {
  it("I-D1 deadline words yes (accents or not); a plain reminder or a time no", () => {
    for (const t of ["đến hạn nhắc anh", "theo dõi hạn thanh toán giúp anh", "khi đáo hạn báo anh", "hết hạn hợp đồng thì nhắc", "den han nhac anh"]) assert.equal(deadlineFromDocument(t), true, t);
    for (const t of ["nhắc anh đi đón con", "30 phút nữa nhắc anh", "hạn chế gửi tin", "nhắn chị Lan họp lúc 9h"]) assert.equal(deadlineFromDocument(t), false, t);
  });
});

// [2026-10-25 03:28 PM Johnny Chu - Chu Hoàng Anh] owner: second brain before "send to someone else" — the fast model is told so; a self recipient is never sent to
describe("outreach is LOW priority (owner 2026-10-25, ca 15:14 lượt 14161)", () => {
  it("the fast model's prompt puts the assistant's own work first; 'send_file' to 'anh' validates to none", () => {
    const sys = buildIntentSystem(NOW, TZ, OWNER);
    assert.ok(sys.includes("ƯU TIÊN: câu nhờ TRỢ LÝ tự làm việc cho chủ"));
    assert.ok(sys.includes("kể cả khi câu có chữ gửi"));
    assert.equal(V({ action: "send_file", recipients: [{ query: "anh" }], body: "", attachment: "last" }, "gửi file này cho anh, tóm tắt cho anh file này nói gì").kind, "none");
  });
});
