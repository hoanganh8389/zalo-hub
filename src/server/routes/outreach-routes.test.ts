// [2026-10-17 01:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-C1 — dashboard Danh bạ: UID 4 ký tự cuối, không SĐT/ảnh, tên + nội dung của số tenant bị ẩn, không đường xuất.
/* eslint-disable @typescript-eslint/no-explicit-any */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

const L_ACC = "acc-out-local";
const T_ACC = "100777";
const FRIEND = "810000000000000001";
const GROUP = "810000000000000002";
const COLD = "810000000000000003";

let dataDir: string;
let routes: typeof import("./outreach-routes.js");
let shape: typeof import("../../outreach/ui-shape.js");

before(async () => {
  dataDir = setupTestEnv();
  routes = await import("./outreach-routes.js");
  shape = await import("../../outreach/ui-shape.js");
  const { touchTenant } = await import("../../tenant/tenant-store.js");
  await touchTenant(777, "b2i_out");
  const acc = await import("../../config/account-store.js");
  await acc.createAccount({ id: L_ACC, label: "Local" });
  await acc.createAccount({ id: T_ACC, label: "Tenant", tenantId: 777 });
  const dir = await import("../../outreach/directory-store.js");
  const threads = await import("../../conversation/thread-store.js");
  const history = await import("../../conversation/history-store.js");
  const store = await import("../../outreach/outreach-store.js");
  for (const a of [L_ACC, T_ACC]) {
    await dir.replaceDirectory(a, "friend", [
      { kind: "friend", uid: FRIEND, displayName: "Nam Trần", memberCount: 0 },
      { kind: "friend", uid: COLD, displayName: "Lan Phạm", memberCount: 0 },
    ], new Date());
    await dir.replaceDirectory(a, "group", [{ kind: "group", uid: GROUP, displayName: "Nhóm KD", memberCount: 12 }], new Date());
    await threads.recordThreadActivity({ accountId: a, threadId: FRIEND, threadType: 0, displayName: "Nam Trần", lastSenderName: "Nam" });
    await history.appendMessage(a, FRIEND, { role: "user", content: "chào", senderId: FRIEND });
    await store.createDraft({ accountId: a, ownerThreadId: "700000000000000777", recipients: [{ threadId: FRIEND, threadType: 0, name: "Nam Trần", body: "Riêng Nam" }], body: "Họp dời 4h", signature: "— Trợ lý", attachment: { relPath: "media/x/doc-a--bao-gia.docx", fileName: "bao-gia.docx" }, status: "pending", ttlMinutes: 30, now: new Date() });
  }
});

after(async () => {
  const { closeDatabase } = await import("../../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

const get = async (path: string) => (await routes.outreachRoutes.request(path)).json() as Promise<any>;

describe("ui-shape", () => {
  it("che UID còn 4 ký tự cuối; số điện thoại còn 3 số cuối; ngắn thì giữ/bỏ", () => {
    assert.equal(shape.maskUid("810000000000000001"), "•••0001");
    assert.equal(shape.maskUid("1234"), "1234");
    assert.equal(shape.maskPhone("0901 654 321"), "…321");
    assert.equal(shape.maskPhone("12"), "");
  });
});

describe("/api/outreach", () => {
  it("danh bạ cell-local: đúng 5 trường, UID đã che, cờ đã từng nhắn đúng", async () => {
    const d = await get(`/directory?accountId=${L_ACC}`);
    assert.equal(d.enabled, true);
    assert.equal(d.items.length, 3);
    for (const it of d.items) assert.deepEqual(Object.keys(it).sort(), ["hasMessaged", "kind", "members", "name", "uid"]);
    assert.doesNotMatch(JSON.stringify(d), /81000000000000000/);
    const by = (n: string) => d.items.find((x: any) => x.name === n);
    assert.equal(by("Nam Trần").hasMessaged, true);
    assert.equal(by("Lan Phạm").hasMessaged, false);
    assert.equal(by("Nhóm KD").members, 12);
  });

  it("số của tenant: tên khách bị ẩn, UID vẫn che, cờ còn", async () => {
    const d = await get(`/directory?accountId=${T_ACC}`);
    assert.ok(d.items.every((x: any) => x.name === "(khách của tenant)"));
    assert.equal(d.items.filter((x: any) => x.hasMessaged).length, 1);
    assert.doesNotMatch(JSON.stringify(d), /Nam Trần|Lan Phạm|Nhóm KD/);
  });

  it("sổ gửi thay: UID che, nội dung + file + nội dung riêng hiện (cell-local); tenant ⇒ ẩn nội dung", async () => {
    const l = await get(`/log?accountId=${L_ACC}`);
    assert.equal(l.items.length, 1);
    assert.equal(l.items[0].requestedBy, "•••0777");
    assert.equal(l.items[0].recipients[0].uid, "•••0001");
    assert.equal(l.items[0].recipients[0].body, "Riêng Nam");
    assert.equal(l.items[0].body, "Họp dời 4h");
    assert.equal(l.items[0].attachment, "bao-gia.docx");
    assert.doesNotMatch(JSON.stringify(l), /7000000000000007|81000000000000000/);
    const t = await get(`/log?accountId=${T_ACC}`);
    assert.doesNotMatch(JSON.stringify(t), /Họp dời|Riêng Nam|Nam Trần|bao-gia/);
    assert.equal(t.items[0].status, "pending", "trạng thái còn để trace");
  });

  it("chữ ký: lưu + đọc lại; thiếu account ⇒ 404; dữ liệu sai ⇒ 400", async () => {
    const put = await routes.outreachRoutes.request(`/settings?accountId=${L_ACC}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ signatureName: "anh A", signatureEnabled: false }) });
    assert.equal(put.status, 200);
    const s = await get(`/settings?accountId=${L_ACC}`);
    assert.deepEqual([s.signatureName, s.signatureEnabled], ["anh A", false]);
    assert.equal(s.maxPerDay, 20);
    assert.equal((await routes.outreachRoutes.request("/settings?accountId=khong-co")).status, 404);
    const bad = await routes.outreachRoutes.request(`/settings?accountId=${L_ACC}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ signatureEnabled: "x" }) });
    assert.equal(bad.status, 400);
  });

  it("số điện thoại bạn bè được lưu ẨN: không xuất hiện ở directory / log / settings của dashboard (vòng 4)", async () => {
    const dir = await import("../../outreach/directory-store.js");
    await dir.replaceDirectory(L_ACC, "friend", [{ kind: "friend", uid: FRIEND, displayName: "Nam Trần", memberCount: 0, phone: "0973878338" }], new Date());
    assert.equal((await dir.findDirectoryByPhone(L_ACC, "0973878338")).length, 1, "tiền đề: số đã lưu");
    for (const p of ["/directory", "/log", "/settings"]) {
      const txt = JSON.stringify(await get(`${p}?accountId=${L_ACC}`));
      assert.doesNotMatch(txt, /973878338|84973|"phone"/, p);
    }
  });

  it("tắt giữ danh bạ ⇒ danh bạ trả rỗng; đồng bộ bị từ chối và XOÁ danh bạ đã lưu (D120-14)", async () => {
    const acc = "acc-out-off";
    const accounts = await import("../../config/account-store.js");
    await accounts.createAccount({ id: acc, label: "Tắt" });
    const dir = await import("../../outreach/directory-store.js");
    await dir.replaceDirectory(acc, "friend", [{ kind: "friend", uid: "820000000000000001", displayName: "A", memberCount: 0 }], new Date());
    const { setAccountTuning } = await import("../../config/runtime-tuning-settings.js");
    await setAccountTuning(acc, 0, "OUTREACH_DIRECTORY_SYNC_ENABLED", false);
    assert.deepEqual(await get(`/directory?accountId=${acc}`), { enabled: false, syncedAt: "", items: [] });
    const r = await routes.outreachRoutes.request(`/directory/sync?accountId=${acc}`, { method: "POST" });
    assert.equal(r.status, 409);
    assert.equal((await dir.listDirectory(acc)).length, 0, "tắt ⇒ xoá danh bạ đã lưu");
  });

  it("đồng bộ khi account chưa kết nối ⇒ 409; KHÔNG có route xuất", async () => {
    const r = await routes.outreachRoutes.request(`/directory/sync?accountId=${L_ACC}`, { method: "POST" });
    assert.equal(r.status, 409);
    for (const p of ["/export", "/directory/export", "/directory.csv"]) assert.equal((await routes.outreachRoutes.request(p)).status, 404, p);
  });
});
