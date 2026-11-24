// [2026-10-19 11:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 B10 (D124-13) — bật / tắt theo dõi trên WEB ⇒ một tin báo; lệnh chat đã báo ⇒ không báo lần hai.
import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

const dataDir = setupTestEnv();
const wf = await import("./web-follow-notice.js");
const access = await import("./group-access.js");

after(async () => {
  const { closeDatabase } = await import("../../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

const g = (gid: string, follow: boolean, extra: Record<string, unknown> = {}) => ({ gid, follow, assignees: [{ uid: "222", label: "Chị Lan (KT)" }], briefEvery: 30, ...extra });

beforeEach(() => access.resetGroupAccessForTest());

describe("PHASE-0.124 B10 — web-follow-notice", () => {
  it("followChanges: bật mới, tắt, nhóm biến mất khỏi bundle = tắt; không đổi ⇒ không có", () => {
    const c = wf.followChanges([g("900000001", true), g("900000002", false), g("900000003", true)], [g("900000001", true), g("900000002", true)]);
    assert.deepEqual(c.map((x) => [x.gid, x.on]), [["900000002", true], ["900000003", false]]);
    assert.deepEqual(wf.followChanges(undefined, [g("900000009", true)]).map((x) => x.gid), ["900000009"]);
    assert.deepEqual(wf.followChanges([g("1234", true)], [g("1234", true)]), []);
  });

  // [2026-11-21 02:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.156 HOTFIX — case 2026-11-21 13:55: bundle without groups ⇒ "dừng nhiệm vụ" in every followed group.
  it("bundle THIẾU groups (site không đọc được) ⇒ không báo dừng nhóm nào; khôi phục sau đó ⇒ không báo bắt đầu hàng loạt", async () => {
    const followed = [g("900000011", true), g("900000012", true), g("900000013", true)];
    assert.deepEqual(wf.followChanges(followed, undefined), [], "thiếu danh sách = không biết, không phải tắt hết");
    assert.deepEqual(wf.followChanges(undefined, followed), [], "danh sách cũ không biết + nhiều nhóm đang theo dõi = khôi phục, không phải chủ vừa bật");
    const sent: string[] = [];
    const deps = { send: async (_g: string, t: string) => void sent.push(t), nameOf: async () => "Tly Huy Twinclaw, Hải Py" };
    assert.equal(await wf.announceWebFollowChanges("acc-9", followed, undefined, deps), 0);
    assert.equal(await wf.announceWebFollowChanges("acc-9", undefined, followed, deps), 0);
    assert.deepEqual(sent, []);
    assert.equal(wf.followChanges([], undefined).length, 0);
    assert.equal(wf.followChanges([g("900000014", true)], []).length, 1, "danh sách rỗng TƯỜNG MINH vẫn là tắt thật");
  });

  it("bật trên web ⇒ đúng một tin báo vào ĐÚNG nhóm, dùng tên nhóm và mẫu chủ đã duyệt", async () => {
    const sent: [string, string][] = [];
    const tpl = 'Thư ký nhóm "{nhóm}" bắt đầu. Người được giao: {người được giao}. Dừng: "@trợ lý tắt theo dõi".';
    const n = await wf.announceWebFollowChanges("acc-1", [], [g("900000001", true, { notice: tpl })], {
      send: async (gid, text) => void sent.push([gid, text]),
      nameOf: async () => "Kế toán ABC",
    });
    assert.equal(n, 1);
    assert.deepEqual(sent, [["900000001", 'Thư ký nhóm "Kế toán ABC" bắt đầu. Người được giao: Chị Lan (KT). Dừng: "@trợ lý tắt theo dõi".']]);
  });

  it("lệnh chat vừa bật (tool đã báo) ⇒ bundle tới sau không báo lần hai; tắt trên web ⇒ tin dừng", async () => {
    access.rememberGroupSetting("acc-1", g("900000001", true));
    const sent: string[] = [];
    const deps = { send: async (_g: string, t: string) => void sent.push(t), nameOf: async () => "Kế toán ABC" };
    assert.equal(await wf.announceWebFollowChanges("acc-1", [], [g("900000001", true)], deps), 0);
    assert.equal(await wf.announceWebFollowChanges("acc-1", [g("900000002", true)], [g("900000002", false)], deps), 1);
    assert.match(sent[0]!, /dừng nhiệm vụ thư ký nhóm "Kế toán ABC"/);
  });

  it("số chưa có phiên Zalo ⇒ không ném, 0 tin", async () => {
    assert.equal(await wf.announceWebFollowChanges("acc-1", [], [g("900000001", true)], { api: undefined, nameOf: async () => "" }), 0);
  });
});
