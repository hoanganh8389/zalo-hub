import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * Cô lập tenant Ở TẦNG DB (migration 004, tenant-integrity.ts) và các yêu cầu
 * vận hành nhiều blog/domain:
 *   - hai tenant dùng CHUNG uid khách + id thread mà không lẫn dữ liệu;
 *   - DB từ chối dòng sai tenant (kể cả kịch bản cache trượt ghi tenant 0);
 *   - xoá account xoá sạch dữ liệu của nó và KHÔNG chạm tenant khác;
 *   - bot tắt (mode manual / AI bị Hub tắt / thread pause) thì tin vẫn được
 *     ghi + xếp hàng gửi CRM, nhân viên vẫn nhắn tay được, listener vẫn chạy.
 */
let dataDir: string;
let db: typeof import("./index.js");
let integrity: typeof import("./migrations/tenant-integrity.js");
let accounts: typeof import("../config/account-store.js");
let agents: typeof import("../config/agent-store.js");
let history: typeof import("../conversation/history-store.js");
let threads: typeof import("../conversation/thread-store.js");
let memory: typeof import("../conversation/memory-store.js");
let outbox: typeof import("../hub-sink/outbox-store.js");
let settings: typeof import("../config/settings-cache.js");
let botGate: typeof import("../zalo/bot-gate.js");

const T1 = 101;
const T2 = 202;
/** Cùng một khách Zalo nhắn cho cả hai blog - uid và thread id TRÙNG giữa hai tenant */
const KHACH = "uid-khach-chung";

async function taoTenantAccount(tenant: number, accountId: string): Promise<void> {
  const agentId = agents.tenantAgentId(tenant, "default");
  if (!(await agents.getAgent(agentId))) {
    await agents.createAgent({ id: agentId, name: `t${tenant}`, tenantId: tenant, agentRef: "default" });
  }
  await accounts.createAccount({ id: accountId, label: accountId, agentId, tenantId: tenant });
}

before(async () => {
  dataDir = setupTestEnv();
  db = await import("./index.js");
  integrity = await import("./migrations/tenant-integrity.js");
  accounts = await import("../config/account-store.js");
  agents = await import("../config/agent-store.js");
  history = await import("../conversation/history-store.js");
  threads = await import("../conversation/thread-store.js");
  memory = await import("../conversation/memory-store.js");
  outbox = await import("../hub-sink/outbox-store.js");
  settings = await import("../config/settings-cache.js");
  botGate = await import("../zalo/bot-gate.js");
  await taoTenantAccount(T1, "1001");
  await taoTenantAccount(T2, "2002");
  // PHASE-0.81 A2.4: số tenant chỉ được trả lời khi có snapshot quyền C-1 còn hạn - cho cả hai tenant một bản hợp lệ
  const { putSnapshot } = await import("../brain-core/entitlement/store.js");
  const { tenantSnapshotSchema } = await import("../brain-core/entitlement/schema.js");
  const { s81Body } = await import("../brain-core/s81-fixture.js");
  const xa = new Date(Date.now() + 86_400_000).toISOString();
  for (const t of [T1, T2]) {
    await putSnapshot(tenantSnapshotSchema.parse({ ...s81Body<Record<string, unknown>>("tenant-snapshot.put"), key_id: t, updated_at: new Date().toISOString(), expires_at: xa }));
  }
});

after(async () => {
  await db.closeDatabase();
  cleanupTestEnv(dataDir);
});

async function ghiTinKhach(accountId: string, noiDung: string): Promise<void> {
  await threads.recordThreadActivity({
    accountId,
    threadId: KHACH,
    threadType: 0,
    displayName: "Khách",
    lastSenderName: "Khách",
  });
  await history.appendMessage(accountId, KHACH, { role: "user", content: noiDung, senderName: "Khách", origin: "customer" });
}

describe("nhiều tenant dùng chung uid/thread id", () => {
  it("dữ liệu không lẫn nhau và audit sạch", async () => {
    await ghiTinKhach("1001", "hỏi giá ở shop A");
    await ghiTinKhach("2002", "hỏi giá ở shop B");
    await memory.saveMemoryFact({ accountId: "1001", subjectId: KHACH, content: "thích màu đỏ", learnedInThreadId: KHACH, learnedInGroup: false });
    await memory.saveMemoryFact({ accountId: "2002", subjectId: KHACH, content: "thích màu xanh", learnedInThreadId: KHACH, learnedInGroup: false });

    assert.deepEqual((await history.getRecentMessages("1001", KHACH)).map((m) => m.content), ["hỏi giá ở shop A"]);
    assert.deepEqual((await history.getRecentMessages("2002", KHACH)).map((m) => m.content), ["hỏi giá ở shop B"]);

    // mỗi dòng mang đúng tenant của account, tính từ DB chứ không tin cache
    for (const bang of integrity.TENANT_GUARDED_TABLES) {
      const lech = await db.getDb().get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM ${bang} x JOIN accounts a ON a.id = x.account_id WHERE x.tenant_id <> a.tenant_id`,
      );
      assert.equal(Number(lech?.n), 0, `${bang} có dòng lệch tenant`);
    }
    assert.deepEqual(await integrity.auditTenantIntegrity(db.getDb()), []);
  });
});

describe("DB từ chối dòng sai tenant (I1)", () => {
  it("ghi tin với tenant của tenant khác ⇒ ném tenant_mismatch", async () => {
    await assert.rejects(
      db.getDb().run(
        "INSERT INTO messages (tenant_id, account_id, thread_id, role, content, created_at) VALUES (?, '1001', 'x', 'user', 'lạc chủ', ?)",
        [T2, db.nowIso()],
      ),
      /tenant_mismatch:messages/,
    );
  });

  it("cache trượt ghi tenant 0 cho account của tenant 5 ⇒ bị chặn, không rò êm", async () => {
    const reg = await import("../tenant/tenant-registry.js");
    reg.forgetAccount("1001"); // mô phỏng cache lỡ nhịp: tenantIdOf("1001") = 0
    try {
      await assert.rejects(
        history.appendMessage("1001", KHACH, { role: "user", content: "tin sẽ mồ côi" }),
        /tenant_mismatch:messages/,
      );
    } finally {
      reg.setTenantOf("1001", T1);
    }
  });

  it("chặn cả UPDATE đổi tenant/account của dòng đã có", async () => {
    await assert.rejects(db.getDb().run("UPDATE messages SET tenant_id = ? WHERE account_id = '1001'", [T2]), /tenant_mismatch/);
    await assert.rejects(db.getDb().run("UPDATE threads SET account_id = '2002' WHERE account_id = '1001'"), /tenant_mismatch/);
  });

  it("account chưa đăng ký chỉ được ghi với tenant 0 (cell-local, dữ liệu cũ)", async () => {
    await db.getDb().run("INSERT INTO messages (tenant_id, account_id, thread_id, role, content, created_at) VALUES (0, 'chua-co', 'x', 'user', 'cũ', ?)", [db.nowIso()]);
    await assert.rejects(
      db.getDb().run("INSERT INTO messages (tenant_id, account_id, thread_id, role, content, created_at) VALUES (?, 'chua-co', 'x', 'user', 'x', ?)", [T1, db.nowIso()]),
      /tenant_mismatch/,
    );
    await db.getDb().run("DELETE FROM messages WHERE account_id = 'chua-co'");
  });

  it("cấu hình theo account cũng bị kiểm (caller tự truyền tenantId)", async () => {
    await assert.rejects(settings.writeAccountSetting("1001", T2, "K", "v"), /tenant_mismatch:account_settings/);
    await settings.writeAccountSetting("1001", T1, "K", "v");
  });
});

describe("tenant bất biến và agent không lẫn (I2, I3)", () => {
  it("không đổi chủ account đã thuộc tenant", async () => {
    // hai trigger cùng chặn việc này (tenant_immutable và agent_tenant_mismatch vì agent vẫn của T1);
    // cái nào bắn trước cũng đúng - điều cần đảm bảo là dòng KHÔNG bị đổi
    await assert.rejects(
      db.getDb().run("UPDATE accounts SET tenant_id = ? WHERE id = '1001'", [T2]),
      /tenant_immutable|agent_tenant_mismatch/,
    );
    assert.equal((await accounts.getAccount("1001"))?.tenantId, T1);
  });

  it("account của tenant không dùng agent của cell hay của tenant khác", async () => {
    await assert.rejects(
      accounts.createAccount({ id: "1003", label: "x", agentId: agents.tenantAgentId(T2, "default"), tenantId: T1 }),
      /agent_tenant_mismatch/,
    );
    const macDinh = (await agents.ensureDefaultAgent()).id; // agent của cell (tenant 0)
    await assert.rejects(
      accounts.createAccount({ id: "1004", label: "x", agentId: macDinh, tenantId: T1 }),
      /agent_tenant_mismatch/,
    );
    await assert.rejects(db.getDb().run("UPDATE accounts SET agent_id = ? WHERE id = '1001'", [macDinh]), /agent_tenant_mismatch/);
  });
});

describe("audit phát hiện dữ liệu lệch có sẵn (di trú/DB cũ)", () => {
  it("báo bảng có dòng sai tenant khi trigger bị gỡ và dòng bị cấy vào", async () => {
    const raw = (db.getDb() as unknown as { raw: import("node:sqlite").DatabaseSync }).raw;
    raw.exec("DROP TRIGGER trg_contacts_tenant_ins");
    try {
      const now = db.nowIso();
      await db.getDb().run(
        "INSERT INTO contacts (tenant_id, account_id, user_id, display_name, first_seen, last_seen, message_count) VALUES (?, '1001', 'lech', 'x', ?, ?, 1)",
        [T2, now, now],
      );
      const van = await integrity.auditTenantIntegrity(db.getDb());
      assert.deepEqual(van, [{ table: "contacts", mismatched: 1, orphans: 0 }]);
    } finally {
      await db.getDb().run("DELETE FROM contacts WHERE user_id = 'lech'");
      raw.exec(integrity.sqliteTenantGuardSql()); // IF NOT EXISTS dựng lại trigger vừa gỡ
    }
    assert.deepEqual(await integrity.auditTenantIntegrity(db.getDb()), []);
  });
});

describe("bot tắt nhưng CRM vẫn sống", () => {
  const cong = ["mode manual", "Hub tắt AI (over_limit)", "thread đang pause"] as const;
  const bat: Record<(typeof cong)[number], () => Promise<void>> = {
    "mode manual": async () => void (await accounts.updateAccount("1001", { mode: "manual" })),
    "Hub tắt AI (over_limit)": async () => void (await accounts.updateAccount("1001", { aiEnabled: false })),
    "thread đang pause": async () => void (await threads.setThreadPausedUntil("1001", KHACH, new Date(Date.now() + 600_000).toISOString())),
  };
  const tat: Record<(typeof cong)[number], () => Promise<void>> = {
    "mode manual": async () => void (await accounts.updateAccount("1001", { mode: "auto" })),
    "Hub tắt AI (over_limit)": async () => void (await accounts.updateAccount("1001", { aiEnabled: true })),
    "thread đang pause": async () => void (await threads.setThreadPausedUntil("1001", KHACH, null)),
  };

  for (const ten of cong) {
    it(`${ten}: bot im, listener vẫn chạy, tin đến + tin nhân viên vẫn vào DB của đúng tenant`, async () => {
      assert.equal(await botGate.lyDoChanBot((await accounts.getAccount("1001"))!, KHACH), null, "khởi đầu: bot được trả lời");
      await bat[ten]();
      try {
        const acc = (await accounts.getAccount("1001"))!;
        assert.notEqual(await botGate.lyDoChanBot(acc, KHACH), null, "bot phải im");
        assert.equal(acc.enabled, true, "listener Zalo KHÔNG bị tắt theo bot - nếu tắt sẽ mất tin đến");
        assert.equal(acc.tenantId, T1);

        // tin khách vẫn ghi + xếp hàng gửi về CRM của blog
        await ghiTinKhach("1001", `tin lúc bot im (${ten})`);
        const id = await outbox.enqueueOutbox(T1, "1001", { event: "inbound_forward", account_id: "1001", message_id: `m-${ten}` } as never);
        assert.ok(id > 0);
        // nhân viên nhắn tay: đi vào lịch sử với origin=crm và ID Zalo để đối soát
        await history.appendMessage("1001", KHACH, { role: "assistant", content: `nhân viên đáp (${ten})`, origin: "crm", externalId: `zalo-${ten}` });

        const tin = await history.getRecentMessages("1001", KHACH, 50);
        const nv = tin.find((m) => m.content === `nhân viên đáp (${ten})`);
        assert.equal(nv?.origin, "crm");
        assert.equal(nv?.externalId, `zalo-${ten}`);
        assert.ok(tin.some((m) => m.content === `tin lúc bot im (${ten})` && m.origin === "customer"));
      } finally {
        await tat[ten]();
      }
      assert.equal(await botGate.lyDoChanBot((await accounts.getAccount("1001"))!, KHACH), null, "bật lại: bot trả lời tiếp");
    });
  }

  it("tenant kia không bị ảnh hưởng khi blog A tắt bot", async () => {
    await accounts.updateAccount("1001", { mode: "manual", aiEnabled: false });
    try {
      assert.equal(await botGate.lyDoChanBot((await accounts.getAccount("2002"))!, KHACH), null);
    } finally {
      await accounts.updateAccount("1001", { mode: "auto", aiEnabled: true });
    }
  });
});

describe("xoá account (không phải hạ gói)", () => {
  it("xoá sạch dữ liệu của account đó, giữ nguyên tenant khác và sự kiện outbox", async () => {
    await taoTenantAccount(T1, "1010");
    await ghiTinKhach("1010", "sẽ bị xoá");
    await memory.saveMemoryFact({ accountId: "1010", subjectId: KHACH, content: "fact xoá", learnedInThreadId: KHACH, learnedInGroup: false });
    await settings.writeAccountSetting("1010", T1, "K", "v");
    const truoc2002 = (await history.getRecentMessages("2002", KHACH)).length;
    await outbox.enqueueOutbox(T1, "1010", { event: "thread_state", account_id: "1010" } as never);

    assert.equal(await accounts.deleteAccount("1010"), true);

    for (const bang of integrity.ACCOUNT_OWNED_TABLES) {
      const n = await db.getDb().get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${bang} WHERE account_id = '1010'`);
      assert.equal(Number(n?.n), 0, `${bang} còn dòng mồ côi`);
    }
    assert.equal((await history.getRecentMessages("2002", KHACH)).length, truoc2002, "tenant khác nguyên vẹn");
    const ob = await db.getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM outbox WHERE account_id = '1010'");
    assert.equal(Number(ob?.n), 1, "outbox giữ lại để Hub nhận sự kiện cuối");
    assert.deepEqual(await integrity.auditTenantIntegrity(db.getDb()), []);
  });
});
