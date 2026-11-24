/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL2 — sổ uy tín trên DB tạm: dữ kiện đọc đúng (số Zalo, Guru gắn, bộ đếm, phiếu case.feedback, guru.feedback),
// nhịp chấm ghi rep.point qua audit() đúng C-BM3 và idempotent, các trường brain-standing@2 đọc lại từ sổ, computeStanding mang các trường đó.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

const dataDir = setupTestEnv();
const R = await import("./rep-ledger.js");
const P = await import("./rep-points.js");
const G = await import("../../ops/guru-feedback.js");
const S = await import("../ledger/brain-standing.js");
const db = await import("../../db/index.js");
const { audit } = await import("../../tenant/audit-log.js");
after(async () => {
  await db.closeDatabase();
  cleanupTestEnv(dataDir);
});

const NOW = new Date();
const TZ = "UTC";
const TODAY = NOW.toISOString().slice(0, 10);

before(async () => {
  const accounts = await import("../../config/account-store.js");
  const agents = await import("../../config/agent-store.js");
  await agents.createAgent({ id: "t42:guru:12", name: "Guru 12", persona: "", tenantId: 42, agentRef: "guru:12", faq: [] });
  await accounts.createAccount({ id: "a1", label: "a1", tenantId: 42, agentId: "t42:guru:12" });
  await accounts.createAccount({ id: "b1", label: "b1", tenantId: 43 });
  await db.getDb().run("UPDATE accounts SET zalo_uid = 'zuid-a1' WHERE id = 'a1'");
  // 12 câu trả lời, hôm qua 6 khách + 45 lời gọi tool thành công
  await G.addGuruCounters(42, P.addDays(TODAY, -1), "a1", 12, { replies: 12, customers: 6, tool_ok: 45 });
  // phiếu hướng dẫn 145: up có turn_ref (+20), up không turn_ref (không cộng), down sai_ket_qua (−5)
  const vote = (c: string, verdict: string, turn_ref: string | null, reasons: string[] = []) =>
    audit({ tenantId: 42, accountId: "a1", actor: "u:abcd1234", action: "case.feedback", detail: { contract: "case-feedback@1", case: c, verdict, principal: "u:abcd1234", run_kind: "user", turn_ref, reasons, at: NOW.toISOString() } });
  await vote("B145-15", "up", "agent_turns:1");
  await vote("B145-16", "up", null);
  await vote("B145-17", "down", "agent_turns:2", ["sai_ket_qua"]);
  // khen / chê của khách
  const fb = (kind: string) => audit({ tenantId: 42, accountId: "a1", actor: "h:c1c1c1c1", action: "guru.feedback", detail: { v: 1, kind, term: kind === "praise" ? "p_cam_on" : "c_sai_roi", guru_id: 12, account: "a1", turn_ref: "agent_turns:3", day: TODAY } });
  await fb("praise");
  await fb("praise");
  await fb("complaint");
});

describe("sổ uy tín (rep.point) trên DB", () => {
  it("loadRepInputs đọc đúng dữ kiện của tenant", async () => {
    const i = await R.loadRepInputs(42, NOW, TZ);
    assert.equal(i.zaloConnected, true);
    assert.equal(i.guruBound, true, "số a1 dùng agent guru:12");
    assert.equal(i.repliesTotal, 12);
    assert.deepEqual(i.days, [{ day: P.addDays(TODAY, -1), customers: 6, tool_ok: 45 }]);
    assert.equal(i.caseVotes.length, 3);
    assert.equal(i.guruFeedback.length, 3);
    const other = await R.loadRepInputs(43, NOW, TZ);
    assert.equal(other.zaloConnected, false);
    assert.equal(other.guruBound, false);
    assert.equal(other.caseVotes.length + other.guruFeedback.length, 0);
  });
  it("scoreTenant ghi các dòng đến hạn qua audit() (detail đúng C-BM3), chạy lại ⇒ không ghi thêm", async () => {
    const w = await R.scoreTenant(42, NOW, TZ);
    const got = w.map((p) => `${p.kind}:${p.points}`).sort();
    assert.deepEqual(got, ["case_down_wrong:-5", "case_up:20", "complaint:-3", "connect_zalo:20", "first_10_replies:20", "guru_bound:20", "praise:1", "praise:1", "tool_ok:2", "workday:2"].sort());
    const rows = await db.getDb().all<{ actor: string; detail: string }>("SELECT actor, detail FROM audit_log WHERE tenant_id = 42 AND action = 'rep.point'");
    assert.equal(rows.length, w.length);
    const d = JSON.parse(rows.find((r) => r.detail.includes("case_up"))!.detail);
    assert.deepEqual(d, { v: 1, k: "rep:42:case_up:B145-15", kind: "case_up", ref: "B145-15", points: 20, case: "B145-15", day: TODAY });
    assert.equal(rows[0]!.actor, "cell");
    assert.deepEqual(await R.scoreTenant(42, NOW, TZ), []);
    assert.equal(await R.repTick(NOW), 0, "nhịp giờ: tenant 42 đã đủ, tenant 43 không có gì đến hạn");
  });
  it("reputationOf (brain-standing@2) đọc lại từ sổ", async () => {
    const r = await R.reputationOf(42, NOW, TZ);
    const total = 20 + 20 + 20 + 20 - 5 + 2 + 2 + 1 + 1 - 3;
    assert.equal(r.reputation_365, total);
    assert.equal(r.form_30, total);
    assert.equal(r.praise_30d, 2);
    assert.equal(r.complaints_30d, 1);
    assert.deepEqual(r.missions_done, ["connect_zalo", "guru_bound", "first_10_replies", "case:B145-15"]);
    assert.deepEqual(r.next_missions, ["case:B145-16", "case:B145-17", "group:C"]);
  });
  it("computeStanding mang các trường @2; tenant không có sổ ⇒ 0", async () => {
    const all = await S.computeStanding(NOW);
    const t42 = all.find((x) => x.tenant_id === 42)!;
    assert.ok(t42.reputation_365 > 0);
    assert.ok(t42.missions_done.includes("case:B145-15"));
    const t43 = all.find((x) => x.tenant_id === 43)!;
    assert.equal(t43.reputation_365, 0);
    assert.equal(t43.form_30, 0);
    assert.equal(S.STANDING_CONTRACT, "brain-standing@2");
  });
});

// [2026-10-28 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL4 — nhiều tiến trình cell chung một CSDL: ghi dưới khoá (withTx + dòng runtime_settings `rep_ledger_lock`,
// MySQL FOR UPDATE / SQLite BEGIN IMMEDIATE) ⇒ mỗi khoá `rep:<tenant>:<kind>:<ref>` đúng MỘT dòng, kể cả khi một tiến trình tính xong TRƯỚC khi tiến trình kia ghi.
describe("sổ uy tín — ghi đồng thời (S144-CELL4)", () => {
  before(async () => {
    const accounts = await import("../../config/account-store.js");
    await accounts.createAccount({ id: "c1", label: "c1", tenantId: 44 });
    await db.getDb().run("UPDATE accounts SET zalo_uid = 'zuid-c1' WHERE id = 'c1'");
    for (let k = 0; k < 5; k++) await audit({ tenantId: 44, accountId: "c1", actor: `h:c${k}c${k}c${k}c${k}`, action: "guru.feedback", detail: { v: 1, kind: k === 4 ? "complaint" : "praise", term: k === 4 ? "c_sai_roi" : "p_cam_on", guru_id: 7, account: "c1", turn_ref: `agent_turns:${100 + k}`, day: TODAY } });
  });
  const keys = async (t: number) => (await db.getDb().all<{ detail: string }>("SELECT detail FROM audit_log WHERE tenant_id = ? AND action = 'rep.point' ORDER BY id", [t])).map((r) => (JSON.parse(r.detail) as { k: string }).k);

  it("ba nhịp chấm chạy cùng lúc cho một tenant ⇒ mỗi khoá đúng một dòng; tổng đã ghi = số dòng trong sổ", async () => {
    // tính trước khi bất kỳ ai ghi (= tiến trình B đã đọc sổ rỗng)
    const stale = await R.loadRepInputs(44, NOW, TZ);
    assert.equal(stale.existing.length, 0);
    const runs = await Promise.all([R.scoreTenant(44, NOW, TZ), R.scoreTenant(44, NOW, TZ), R.scoreTenant(44, NOW, TZ)]);
    const k = await keys(44);
    assert.equal(k.length, new Set(k).size, `trùng khoá: ${k.join(", ")}`);
    assert.equal(k.length, 6, "connect_zalo + 4 khen + 1 chê");
    assert.ok(k.includes("rep:44:connect_zalo:once"));
    assert.equal(k.filter((x) => x.includes(":praise:")).length, 4);
    assert.equal(k.filter((x) => x.includes(":complaint:")).length, 1);
    assert.equal(runs.reduce((n, r) => n + r.length, 0), k.length, "mỗi dòng do đúng một nhịp ghi");
    // tiến trình B (dữ kiện cũ, sổ rỗng) tới lượt khoá SAU khi A đã ghi ⇒ đọc lại trong khoá ⇒ không ghi gì
    assert.deepEqual(await R.writeDuePointsLocked(44, stale), []);
    assert.equal((await keys(44)).length, k.length);
    // dòng khoá là dòng có sẵn của runtime_settings, value rỗng
    const lock = await db.getDb().get<{ value: string }>("SELECT value FROM runtime_settings WHERE `key` = ?", [R.REP_LOCK_KEY]);
    assert.equal(lock?.value, "");
  });
});
