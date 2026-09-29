import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let accounts: typeof import("./account-store.js");
let agents: typeof import("./agent-store.js");
let database: typeof import("../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv();
  accounts = await import("./account-store.js");
  agents = await import("./agent-store.js");
  database = await import("../conversation/database.js");
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("agent-store", () => {
  it("ensureDefaultAgent tạo 1 lần, gọi lại trả cùng agent", async () => {
    const a = await agents.ensureDefaultAgent();
    const b = await agents.ensureDefaultAgent();
    assert.equal(a.id, b.id);
    assert.equal(a.isDefault, true);
  });

  it("CRUD agent: tạo, sửa persona + model override, đọc lại đúng", async () => {
    await agents.createAgent({ id: "tu-van", name: "Tư Vấn", icon: "💼", persona: "Bạn là tư vấn viên" });

    const updated = await agents.updateAgent("tu-van", {
      persona: "Bạn là tư vấn viên khóa học",
      modelProvider: "anthropic",
      modelName: "claude-sonnet-5",
      maxSteps: 4,
    });
    assert.equal(updated?.persona, "Bạn là tư vấn viên khóa học");
    assert.equal(updated?.modelProvider, "anthropic");
    assert.equal(updated?.maxSteps, 4);
  });

  it("modelApiKey mã hóa khi lưu, giải mã đúng khi đọc lại - rỗng thì giữ nguyên key cũ", async () => {
    await agents.createAgent({ id: "agent-key", name: "Có key riêng" });

    const daLuu = await agents.updateAgent("agent-key", {
      modelProvider: "anthropic",
      modelName: "claude-opus-5",
      modelApiKey: "sk-ant-that-123",
    });
    assert.equal(daLuu?.modelApiKey, "sk-ant-that-123");
    assert.equal(daLuu?.modelApiKeyHong, false);

    const raw = (await database.getDb().get<{ model_api_key: string }>(
      "SELECT model_api_key FROM agents WHERE id = ?",
      ["agent-key"],
    ))!;
    assert.notEqual(raw.model_api_key, "sk-ant-that-123", "phải là ciphertext, không phải chữ trần");

    // "" hoặc bỏ qua field = giữ nguyên key đang lưu
    const guiRong = await agents.updateAgent("agent-key", { modelApiKey: "", modelName: "claude-opus-5-2" });
    assert.equal(guiRong?.modelApiKey, "sk-ant-that-123", "key rỗng không được xóa key cũ");
    assert.equal(guiRong?.modelName, "claude-opus-5-2");

    const boQuaHan = await agents.updateAgent("agent-key", { modelName: "claude-opus-5-3" });
    assert.equal(boQuaHan?.modelApiKey, "sk-ant-that-123");
  });

  it("không xóa được agent mặc định hoặc agent đang được dùng", async () => {
    const def = await agents.ensureDefaultAgent();
    assert.equal((await agents.deleteAgent(def.id)).ok, false);

    await accounts.createAccount({ id: "acc-dung-agent", label: "A", agentId: "tu-van" });
    const result = await agents.deleteAgent("tu-van");
    assert.equal(result.ok, false);
    assert.match(result.reason!, /account dùng/);
  });

  it("xóa được agent không ai dùng", async () => {
    await agents.createAgent({ id: "agent-le", name: "Lẻ" });
    assert.equal((await agents.deleteAgent("agent-le")).ok, true);
    assert.equal(await agents.getAgent("agent-le"), null);
  });

  it("getAgentForAccount rơi về default khi agent không tồn tại", async () => {
    const agent = await agents.getAgentForAccount("agent-da-xoa");
    assert.equal(agent.isDefault, true);
  });
});

describe("account-store", () => {
  it("tạo account không chỉ định agent thì gắn agent mặc định", async () => {
    const acc = await accounts.createAccount({ id: "acc-moi", label: "Nick test" });
    assert.equal(acc.agentId, (await agents.ensureDefaultAgent()).id);
    assert.equal(acc.enabled, true);
    assert.equal(acc.groupPassiveListen, true);
  });

  it("đổi tên + policies + gắn não khác", async () => {
    const updated = await accounts.updateAccount("acc-moi", {
      label: "Nick đã đổi tên",
      agentId: "tu-van",
      allowlist: { mode: "list", userIds: ["u1", "u2"] },
      groupRequireMention: false,
    });
    assert.equal(updated?.label, "Nick đã đổi tên");
    assert.equal(updated?.agentId, "tu-van");
    assert.deepEqual(updated?.allowlist, { mode: "list", userIds: ["u1", "u2"] });
    assert.equal(updated?.groupRequireMention, false);
  });

  it("listEnabledAccounts lọc account tắt", async () => {
    await accounts.updateAccount("acc-moi", { enabled: false });
    assert.ok(!(await accounts.listEnabledAccounts()).some((a) => a.id === "acc-moi"));
    assert.ok((await accounts.listAccounts()).some((a) => a.id === "acc-moi"));
  });

  it("xóa account", async () => {
    assert.equal(await accounts.deleteAccount("acc-moi"), true);
    assert.equal(await accounts.deleteAccount("acc-moi"), false);
  });
});

describe("seed migration từ accounts.json", () => {
  const seedPath = () => {
    const p = path.join(dataDir, "seed-accounts.json");
    fs.writeFileSync(
      p,
      JSON.stringify({
        accounts: [
          { id: "acc-persona", label: "Có persona", persona: "Bạn là Trợ Lý Mẫu" },
          { id: "acc-trong", label: "Không persona" },
        ],
      }),
    );
    return p;
  };

  it("import account cũ: persona riêng tách thành agent riêng, rỗng dùng default", async () => {
    // Dọn dữ liệu các test trên để bảng accounts trống - điều kiện chạy seed
    await database.getDb().exec("DELETE FROM accounts");

    await accounts.runAccountsSeedMigration(seedPath());

    const coPersona = (await accounts.getAccount("acc-persona"))!;
    assert.equal(coPersona.agentId, "acc-persona-agent");
    const rieng = (await agents.getAgent("acc-persona-agent"))!;
    assert.equal(rieng.persona, "Bạn là Trợ Lý Mẫu");
    assert.equal(rieng.name, "Não của Có persona");

    const khongPersona = (await accounts.getAccount("acc-trong"))!;
    assert.equal(khongPersona.agentId, (await agents.ensureDefaultAgent()).id);
  });

  it("bảng accounts đã có dữ liệu thì seed là no-op", async () => {
    const before = (await accounts.listAccounts()).length;
    await accounts.runAccountsSeedMigration(seedPath());
    assert.equal((await accounts.listAccounts()).length, before);
  });
});
