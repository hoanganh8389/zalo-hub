import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * Quét QR bằng một số Zalo đang chạy ở tenant khác (và các biến thể):
 *   - người quét sau thắng, account cũ bị đá, dữ liệu của CẢ HAI bên còn nguyên;
 *   - chủ cũ nhận `supersede_notify` qua outbox của CHÍNH tenant của họ, không lộ
 *     id account của tenant mới;
 *   - audit ở cả hai tenant; QR lại của chủ cũ lấy lại được số;
 *   - UNIQUE `zalo_uid` ở DB chốt người thắng khi hai QR đồng thời.
 */
const T_A = 301;
const T_B = 302;
const UID = "84900000001";

let dataDir: string;
let db: typeof import("../db/index.js");
let accounts: typeof import("../config/account-store.js");
let history: typeof import("../conversation/history-store.js");
let threads: typeof import("../conversation/thread-store.js");
let claim: typeof import("./zalo-uid-claim.js");
let sink: typeof import("../hub-sink/hub-sink.js");
let tenantStore: typeof import("../tenant/tenant-store.js");
let auditLog: typeof import("../tenant/audit-log.js");
let integrity: typeof import("../db/migrations/tenant-integrity.js");

const posted: { event: Record<string, unknown>; keyId: number }[] = [];
const stopped: string[] = [];
const stop = (id: string) => void stopped.push(id);

before(async () => {
  dataDir = setupTestEnv();
  db = await import("../db/index.js");
  accounts = await import("../config/account-store.js");
  history = await import("../conversation/history-store.js");
  threads = await import("../conversation/thread-store.js");
  claim = await import("./zalo-uid-claim.js");
  sink = await import("../hub-sink/hub-sink.js");
  tenantStore = await import("../tenant/tenant-store.js");
  auditLog = await import("../tenant/audit-log.js");
  integrity = await import("../db/migrations/tenant-integrity.js");
  sink.configureHubSink({
    clientOptions: { cellSecret: "test-cell-secret" } as never,
    post: (async (event: Record<string, unknown>, tenant: { keyId: number }) => {
      posted.push({ event, keyId: tenant.keyId });
    }) as never,
  });
  for (const k of [T_A, T_B]) await tenantStore.touchTenant(k, `b2i_${k}`);
  await accounts.createAccount({ id: "3001", label: "A", tenantId: T_A });
  await accounts.createAccount({ id: "3002", label: "B", tenantId: T_B });
});

after(async () => {
  await db.closeDatabase();
  cleanupTestEnv(dataDir);
});

async function sanSang(): Promise<void> {
  // event đi qua drain nền của emitHubEvent - đợi tới khi outbox hết pending
  for (let i = 0; i < 200; i++) {
    const n = await db.getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM outbox WHERE status = 'pending'");
    if (Number(n?.n) === 0) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.fail("outbox còn pending");
}

describe("quét QR chéo tenant (cùng một uid Zalo)", () => {
  it("A đang chạy số X; B quét QR số X ⇒ B thắng, A bị đá, dữ liệu hai bên còn nguyên", async () => {
    await accounts.getAccount("3001");
    // A đăng nhập trước và đã có hội thoại với khách
    const rA = await claim.claimZaloUid((await accounts.getAccount("3001"))!, UID, stop);
    assert.equal(rA.supersededAccountId, undefined);
    await accounts.setAccountStatus("3001", "connected", UID);
    await threads.recordThreadActivity({ accountId: "3001", threadId: "khach-1", threadType: 0, displayName: "Khách", lastSenderName: "Khách" });
    await history.appendMessage("3001", "khach-1", { role: "user", content: "hỏi ở shop A", origin: "customer" });

    // B quét cùng số
    const r = await claim.claimZaloUid((await accounts.getAccount("3002"))!, UID, stop);
    await accounts.setAccountStatus("3002", "connected", UID);
    await sanSang();

    assert.equal(r.supersededAccountId, "3001");
    assert.equal(r.crossTenant, true);
    assert.deepEqual(stopped, ["3001"], "listener của A phải dừng");

    const a = (await accounts.getAccount("3001"))!;
    assert.equal(a.status, "logged_out");
    assert.equal(a.zaloUid, "");
    assert.equal(a.enabled, false);
    const b = (await accounts.getAccount("3002"))!;
    assert.equal(b.status, "connected");
    assert.equal(b.zaloUid, UID);

    // dữ liệu của A không bị động tới, cũng không sang B
    assert.deepEqual((await history.getRecentMessages("3001", "khach-1")).map((m) => m.content), ["hỏi ở shop A"]);
    assert.deepEqual(await history.getRecentMessages("3002", "khach-1"), []);
    assert.deepEqual(await integrity.auditTenantIntegrity(db.getDb()), []);
  });

  it("chủ cũ (A) nhận supersede_notify qua tenant của mình; id account của B không lộ", () => {
    const ev = posted.filter((p) => p.event.event === "supersede_notify");
    assert.equal(ev.length, 1);
    assert.equal(ev[0]!.keyId, T_A, "gửi theo tenant CỦA A, không phải B");
    assert.equal(ev[0]!.event.superseded_account_id, "3001");
    assert.equal(ev[0]!.event.new_account_id, "", "khác tenant ⇒ không đưa id account của B sang site của A");
    assert.equal(ev[0]!.event.reason, "same_zalo_uid_logged_in_by_another_tenant");
    assert.ok(!JSON.stringify(ev[0]!.event).includes("3002"));
  });

  it("audit ở cả hai tenant, mỗi bên chỉ thấy phần của mình", async () => {
    const a = await auditLog.listAudit(T_A, 20);
    const b = await auditLog.listAudit(T_B, 20);
    assert.ok(a.some((e) => e.action === "account.superseded" && e.accountId === "3001"));
    assert.ok(b.some((e) => e.action === "account.took_zalo_uid" && e.accountId === "3002"));
    assert.ok(!a.some((e) => e.accountId === "3002"), "A không thấy account của B");
    assert.ok(!JSON.stringify(a).includes("3002"));
  });

  it("A quét QR lại (route QR bật enabled) ⇒ lấy lại số, B bị đá; không mất dữ liệu bên nào", async () => {
    stopped.length = 0;
    await accounts.updateAccount("3001", { enabled: true }); // như POST /accounts/:id/qr
    const r = await claim.claimZaloUid((await accounts.getAccount("3001"))!, UID, stop);
    await accounts.setAccountStatus("3001", "connected", UID);
    await sanSang();
    assert.equal(r.supersededAccountId, "3002");
    assert.equal((await accounts.getAccount("3002"))!.status, "logged_out");
    assert.equal((await accounts.getAccount("3001"))!.zaloUid, UID);
    assert.deepEqual((await history.getRecentMessages("3001", "khach-1")).map((m) => m.content), ["hỏi ở shop A"]);
    const ev = posted.filter((p) => p.event.event === "supersede_notify" && p.keyId === T_B);
    assert.equal(ev.length, 1, "lần này B là chủ cũ và được báo");
  });

  it("cùng tenant quét lại bằng account mới: đá account cũ của chính mình, new_account_id được giữ", async () => {
    await accounts.createAccount({ id: "3003", label: "A2", tenantId: T_A });
    posted.length = 0;
    const r = await claim.claimZaloUid((await accounts.getAccount("3003"))!, UID, stop);
    await accounts.setAccountStatus("3003", "connected", UID);
    await sanSang();
    assert.equal(r.supersededAccountId, "3001");
    assert.equal(r.crossTenant, false);
    const ev = posted.find((p) => p.event.event === "supersede_notify")!;
    assert.equal(ev.keyId, T_A);
    assert.equal(ev.event.new_account_id, "3003");
  });

  it("account tenant-0 (cell-local) không phát event nhưng vẫn bị đá đúng", async () => {
    await accounts.createAccount({ id: "9001", label: "local" });
    posted.length = 0;
    const r = await claim.claimZaloUid((await accounts.getAccount("9001"))!, UID, stop);
    await accounts.setAccountStatus("9001", "connected", UID);
    assert.equal(r.supersededAccountId, "3003");
    assert.equal(r.crossTenant, true);
  });
});

describe("UNIQUE zalo_uid ở DB", () => {
  it("DB từ chối hai account cùng uid (không phụ thuộc mã ứng dụng)", async () => {
    await accounts.createAccount({ id: "3010", label: "x", tenantId: T_A });
    await accounts.createAccount({ id: "3011", label: "y", tenantId: T_B });
    await db.getDb().run("UPDATE accounts SET zalo_uid = '84900000777' WHERE id = '3010'");
    await assert.rejects(db.getDb().run("UPDATE accounts SET zalo_uid = '84900000777' WHERE id = '3011'"), /UNIQUE|zalo_uid/i);
  });

  it("uid rỗng không tham gia ràng buộc (nhiều account chưa đăng nhập)", async () => {
    await accounts.createAccount({ id: "3012", label: "z1", tenantId: T_A });
    await accounts.createAccount({ id: "3013", label: "z2", tenantId: T_B });
    const n = await db.getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM accounts WHERE zalo_uid = ''");
    assert.ok(Number(n?.n) >= 2);
  });

  it("hai QR đồng thời cùng uid: đúng MỘT account giữ uid, không ném lỗi ra ngoài", async () => {
    await accounts.createAccount({ id: "3020", label: "r1", tenantId: T_A });
    await accounts.createAccount({ id: "3021", label: "r2", tenantId: T_B });
    const uid = "84900000888";
    await Promise.all([
      claim.claimZaloUid((await accounts.getAccount("3020"))!, uid, stop),
      claim.claimZaloUid((await accounts.getAccount("3021"))!, uid, stop),
    ]);
    const n = await db.getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM accounts WHERE zalo_uid = ?", [uid]);
    assert.equal(Number(n?.n), 1);
    assert.deepEqual(await integrity.auditTenantIntegrity(db.getDb()), []);
  });

  it("audit báo uid trùng ở DB cũ (index gỡ, dòng cấy vào)", async () => {
    const raw = (db.getDb() as unknown as { raw: import("node:sqlite").DatabaseSync }).raw;
    raw.exec("DROP INDEX uq_accounts_zalo_uid");
    try {
      await db.getDb().run("UPDATE accounts SET zalo_uid = '84900000999' WHERE id IN ('3012','3013')");
      const van = await integrity.auditTenantIntegrity(db.getDb());
      assert.deepEqual(van, [{ table: "accounts.zalo_uid", mismatched: 1, orphans: 0 }]);
    } finally {
      await db.getDb().run("UPDATE accounts SET zalo_uid = '' WHERE id IN ('3012','3013')");
      raw.exec("CREATE UNIQUE INDEX IF NOT EXISTS uq_accounts_zalo_uid ON accounts (zalo_uid) WHERE zalo_uid <> ''");
    }
  });
});
