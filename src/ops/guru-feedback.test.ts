/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL1 / S144-CELL3 — đường ghi (bộ đếm theo Guru + guru.feedback ĐÚNG C-BM3, cửa sổ 30 phút, chỉ khách,
// trần 3 lời khen / khách / ngày, nhóm: chỉ câu trả lời cho chính người đó) và đường đọc "⑩ Khen & chê" (chữ đọc lúc xem theo turn_ref, đã che; "Đã xử lý") trên DB tạm.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

const dataDir = setupTestEnv();
const G = await import("./guru-feedback.js");
const O = await import("./ops-day.js");
const db = await import("../db/index.js");
after(async () => {
  await db.closeDatabase();
  cleanupTestEnv(dataDir);
});

// múi giờ cố định để "bây giờ" luôn rơi vào khoảng giữa ngày (không bị lệch ngày khi test chạy sát nửa đêm)
const NOW = new Date();
const off = ((12 - NOW.getUTCHours() + 36) % 24) - 12;
const TZ = off === 0 ? "UTC" : `Etc/GMT${off > 0 ? "-" : "+"}${Math.abs(off)}`;
const at = (minAgo: number) => new Date(NOW.getTime() - minAgo * 60_000).toISOString();

type TurnOpts = { account?: string; thread?: string; minAgo: number; role?: string; reply?: string; guru?: string; contact?: string };
async function turn(o: TurnOpts): Promise<number> {
  const meta = { reply_kind: o.reply ?? "agent", role: o.role ?? "customer", guru: { source: "profile", ref: o.guru ?? "guru:12", etag: "", instruction_chars: 0 }, ...(o.contact ? { contact: { platform: "zalo", platform_ref: o.contact } } : {}) };
  const r = await db.getDb().run("INSERT INTO agent_turns (tenant_id, account_id, thread_id, source, created_at, meta) VALUES (?, ?, ?, 'message', ?, ?)", [42, o.account ?? "a1", o.thread ?? "t1", at(o.minAgo), JSON.stringify(meta)]);
  return r.lastInsertId;
}
async function msg(role: "user" | "assistant", content: string, minAgo: number, thread = "t1"): Promise<void> {
  await db.getDb().run("INSERT INTO messages (tenant_id, account_id, thread_id, role, content, created_at) VALUES (42, 'a1', ?, ?, ?, ?)", [thread, role, content, at(minAgo)]);
}
const rec = (turnId: number, text: string, o: { role?: string; contact?: string; thread?: string; tools?: { ok: boolean }[]; reply?: string; tenant?: number; guru?: string } = {}) =>
  G.recordGuruTurn({ tenantId: o.tenant ?? 42, accountId: "a1", threadId: o.thread ?? "t1", turnId, role: o.role ?? "customer", replyKind: o.reply ?? "agent", guruRef: o.guru ?? "guru:12", contactRef: o.contact ?? "h:c1c1c1c1", text, tools: o.tools ?? [], now: NOW, tz: TZ });
const fbRows = async () => db.getDb().all<{ id: number; actor: string; detail: string }>("SELECT id, actor, detail FROM audit_log WHERE action = 'guru.feedback' ORDER BY id");

before(async () => {
  const accounts = await import("../config/account-store.js");
  await accounts.createAccount({ id: "a1", label: "a1", tenantId: 42 });
});

describe("guruIdOfRef / gurusBlock (thuần)", () => {
  it("guru:<id> ⇒ id; guru:0 / rỗng / agent khác ⇒ 0", () => {
    assert.equal(G.guruIdOfRef("guru:17"), 17);
    for (const r of ["guru:0", "", undefined, "default", "guru:x"]) assert.equal(G.guruIdOfRef(r), 0);
  });
  it("gộp theo guru, bỏ dòng toàn 0, nhiều câu trả lời trước, ≤ 20 mục, chỉ số nguyên ≥ 0", () => {
    const rows = [{ guru_id: 1, replies: 2 }, { guru_id: 2, replies: 9, praise: 1 }, { guru_id: 1, replies: 3, tool_err: 1 }, { guru_id: 3 }, { guru_id: 4, replies: -5 }];
    assert.deepEqual(G.gurusBlock(rows), [
      { guru_id: 2, replies: 9, customers: 0, praise: 1, complaints: 0, tool_ok: 0, tool_err: 0 },
      { guru_id: 1, replies: 5, customers: 0, praise: 0, complaints: 0, tool_ok: 0, tool_err: 1 },
    ]);
    assert.equal(G.gurusBlock(Array.from({ length: 30 }, (_, k) => ({ guru_id: k + 1, replies: 1 }))).length, 20);
  });
});

describe("recordGuruTurn — bộ đếm + guru.feedback", () => {
  let t2 = 0;
  it("lượt khách đầu tiên: replies 1, customers 1, tool_ok / tool_err; chưa có câu Guru trước ⇒ không có phản hồi", async () => {
    const t1 = await turn({ minAgo: 20, contact: "h:c1c1c1c1" });
    await msg("user", "Shop còn áo size M không?", 20);
    await msg("assistant", "Dạ còn ạ, anh gọi 0912345678 để giữ hàng nhé", 19);
    const r = await rec(t1, "Shop còn áo size M không?", { tools: [{ ok: true }, { ok: true }, { ok: false }] });
    assert.equal(r.counted, true);
    assert.equal(r.new_customer, true);
    assert.equal(r.feedback, null);
  });
  it("khách nhắn 'cảm ơn em' trong 30 phút ⇒ MỘT dòng guru.feedback đúng C-BM3 (chỉ mã), praise +1, khách không đếm lại", async () => {
    t2 = await turn({ minAgo: 10, contact: "h:c1c1c1c1" });
    await msg("user", "cảm ơn em, mail anh là a@b.vn", 10);
    await msg("assistant", "Dạ không có gì ạ", 9);
    const r = await rec(t2, "cảm ơn em");
    assert.deepEqual(r.feedback, { kind: "praise", term: "p_cam_on", guru_id: 12 });
    assert.equal(r.new_customer, false);
    const rows = await fbRows();
    assert.equal(rows.length, 1);
    const d = JSON.parse(rows[0]!.detail) as Record<string, unknown>;
    assert.deepEqual(Object.keys(d).sort(), ["account", "day", "guru_id", "kind", "term", "turn_ref", "v"]);
    assert.deepEqual(d, { v: 1, kind: "praise", term: "p_cam_on", guru_id: 12, account: "a1", turn_ref: `agent_turns:${t2}`, day: d.day });
    assert.match(String(d.day), /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(rows[0]!.actor, "h:c1c1c1c1");
    assert.doesNotMatch(rows[0]!.detail, /cảm|cam on|a@b/);
    const day = String(d.day);
    const counters = await G.guruDayRows(42, day, "a1");
    assert.deepEqual(counters.map((c) => [c.guru_id, c.replies, c.customers, c.praise, c.complaints, c.tool_ok, c.tool_err]), [[12, 2, 1, 1, 0, 2, 1]]);
  });
  it("chủ / nhân viên nói 'cảm ơn' ⇒ không tính; tin quá 30 phút sau câu Guru ⇒ không tính", async () => {
    const o = await turn({ minAgo: 8, role: "owner", contact: "h:c1c1c1c1" });
    assert.equal((await rec(o, "cảm ơn", { role: "owner" })).feedback, null);
    const old = await turn({ thread: "t-old", minAgo: 90, contact: "h:c2c2c2c2" });
    const late = await turn({ thread: "t-old", minAgo: 45, contact: "h:c2c2c2c2" });
    assert.ok(old < late);
    assert.equal((await rec(late, "cảm ơn", { thread: "t-old", contact: "h:c2c2c2c2" })).feedback, null);
  });
  it("trong nhóm: câu Guru trả lời NGƯỜI KHÁC không phải câu được khen", async () => {
    await turn({ thread: "g1", minAgo: 6, contact: "h:aaaa1111" });
    const t = await turn({ thread: "g1", minAgo: 5, contact: "h:bbbb2222" });
    assert.equal((await rec(t, "cảm ơn", { thread: "g1", contact: "h:bbbb2222" })).feedback, null);
  });
  it("một khách tối đa 3 lời khen / ngày", async () => {
    for (let k = 0; k < 4; k++) {
      const t = await turn({ minAgo: 7 - k, contact: "h:c1c1c1c1" });
      const r = await rec(t, "tốt lắm");
      if (k < 2) assert.equal(r.feedback?.kind, "praise", `lần ${k + 2}`);
      else assert.equal(r.skipped, "praise_cap");
    }
    assert.equal((await fbRows()).filter((r) => JSON.parse(r.detail).kind === "praise").length, 3);
  });
  it("tín hiệu RFT 'làm lại' ⇒ kind redo (complaints +1); chê theo từ điển ⇒ complaint", async () => {
    const a = await turn({ minAgo: 2, contact: "h:c1c1c1c1" });
    assert.deepEqual((await rec(a, "làm lại đi em")).feedback, { kind: "redo", term: "rft_redo", guru_id: 12 });
    const b = await turn({ minAgo: 1, contact: "h:c1c1c1c1", guru: "guru:7" });
    // guru_id của phản hồi = Guru của câu trả lời ĐƯỢC chê (lượt trước, guru:12), không phải Guru của lượt hiện tại
    assert.deepEqual((await rec(b, "sai rồi", { guru: "guru:7" })).feedback, { kind: "complaint", term: "c_sai_roi", guru_id: 12 });
    const day = JSON.parse((await fbRows())[0]!.detail).day as string;
    const g12 = (await G.guruDayRows(42, day, "a1")).find((c) => c.guru_id === 12)!;
    assert.equal(g12.complaints, 2);
    assert.equal(g12.praise, 3);
  });
  it("tenant 0 / không có lượt ⇒ không ghi gì", async () => {
    assert.equal((await rec(999999, "cảm ơn", { tenant: 0 })).skipped, "no_tenant_or_turn");
    assert.equal((await G.recordGuruTurn({ tenantId: 42, accountId: "a1", threadId: "t1", turnId: null, role: "customer", replyKind: "agent", guruRef: "guru:1", text: "x", tools: [] })).skipped, "no_tenant_or_turn");
  });
  it("ops-day@1 bản chủ số mang khối gurus (ints, không khoá cấm); vắng khi rỗng", async () => {
    const day = JSON.parse((await fbRows())[0]!.detail).day as string;
    const gurus = G.gurusBlock(await G.guruDayRows(42, day, "a1"));
    const d: import("./ops-day.js").OpsDay = { contract: O.OPS_DAY_CONTRACT, audience: "admin", date: day, scope: { tenant: 42, account: "a1" }, metrics: O.computeOpsMetrics({ day, turns: [], jobs: [], orch: null }), jobs: [] };
    const o = O.ownerCopy(d, 42, "a1", gurus);
    assert.ok(o.gurus && o.gurus.length >= 2);
    for (const g of o.gurus!) for (const v of Object.values(g)) assert.ok(Number.isInteger(v) && v >= 0);
    assert.deepEqual(Object.keys(o.gurus![0]!).sort(), ["complaints", "customers", "guru_id", "praise", "replies", "tool_err", "tool_ok"]);
    assert.doesNotThrow(() => O.assertOwnerSafe(o));
    assert.equal("gurus" in O.ownerCopy(d, 42, "a1", []), false);
    assert.equal("gurus" in O.ownerCopy(d, 42, "a1"), false);
  });
});

describe("view ⑩ Khen & chê — listGuruFeedback / markGuruFeedbackReviewed", () => {
  it("contextOfTurn (thuần): câu khách sau câu Guru gần nhất trước lượt", () => {
    const t = "2026-10-28T03:00:00.000Z";
    const m = [
      { id: 1, role: "user", content: "hỏi", created_at: "2026-10-28T02:50:00.000Z" },
      { id: 2, role: "assistant", content: "trả lời", created_at: "2026-10-28T02:51:00.000Z" },
      { id: 3, role: "user", content: "cảm ơn", created_at: "2026-10-28T03:00:01.000Z" },
      { id: 4, role: "assistant", content: "dạ", created_at: "2026-10-28T03:00:05.000Z" },
    ];
    assert.deepEqual(G.contextOfTurn(t, m), { customer: "cảm ơn", guru: "trả lời" });
    assert.deepEqual(G.contextOfTurn(t, []), { customer: null, guru: null });
  });
  it("liệt kê mới trước, có câu khách + câu Guru trước đó (đã che SĐT / email), lọc kind / term / guru", async () => {
    const l = await G.listGuruFeedback({ tenantId: 42 }, { days: 7 });
    assert.equal(l.total, 5);
    assert.deepEqual(l.counts, { praise: 3, complaint: 1, redo: 1, reviewed: 0 });
    assert.equal(l.terms.p_cam_on, 1);
    const first = l.items.find((x) => x.term === "p_cam_on")!;
    assert.match(first.customer_text ?? "", /cảm ơn em/);
    assert.doesNotMatch(first.customer_text ?? "", /a@b\.vn/);
    assert.match(first.guru_reply ?? "", /Dạ còn ạ/);
    assert.doesNotMatch(first.guru_reply ?? "", /0912345678/);
    assert.equal((await G.listGuruFeedback({ tenantId: 42 }, { kind: "redo" })).items.length, 1);
    assert.equal((await G.listGuruFeedback({ tenantId: 42 }, { term: "p_tot_lam" })).items.length, 2);
    assert.equal((await G.listGuruFeedback({ tenantId: 42 }, { guru: 7 })).items.length, 0);
    assert.equal((await G.listGuruFeedback({ tenantId: 43 }, {})).total, 0);
  });
  it("'Đã xử lý' ghi MỘT dòng guru.feedback.reviewed {v,ref,by}; bấm lại không ghi thêm; id lạ ⇒ not_found", async () => {
    const l = await G.listGuruFeedback("all", {});
    const id = l.items[0]!.id;
    assert.deepEqual(await G.markGuruFeedbackReviewed(id, "cell_admin"), { ok: true, already: false });
    assert.deepEqual(await G.markGuruFeedbackReviewed(id, "cell_admin"), { ok: true, already: true });
    assert.deepEqual(await G.markGuruFeedbackReviewed(987654, "x"), { ok: false, error: "not_found" });
    const rows = await db.getDb().all<{ detail: string; tenant_id: number }>("SELECT detail, tenant_id FROM audit_log WHERE action = 'guru.feedback.reviewed'");
    assert.equal(rows.length, 1);
    assert.deepEqual(JSON.parse(rows[0]!.detail), { v: 1, ref: id, by: "cell_admin" });
    assert.equal(Number(rows[0]!.tenant_id), 42);
    const again = await G.listGuruFeedback("all", {});
    assert.equal(again.items.find((x) => x.id === id)?.reviewed, true);
    assert.equal(again.counts.reviewed, 1);
  });
});
