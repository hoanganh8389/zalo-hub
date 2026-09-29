import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * Lõi xoay khoá (1c-1): 1 dòng agent + 1 khoá runtime_settings + 1 file
 * credentials.enc (tenant 5) mã hoá bằng khoá CŨ trong DATA_DIR tạm. Dry-run
 * không ghi; --apply ghi lại bằng khoá MỚI; chạy lại ⇒ tất cả "hiện hành".
 */
const KHOA_CU = "0".repeat(64);
const KHOA_MOI = "1".repeat(64);

let dataDir: string;
let rot: typeof import("./key-rotation.js");
let core: typeof import("./secret-cipher-core.js");
let tc: typeof import("./tenant-cipher.js");
let cred: typeof import("../zalo/zalo-credential-store.js");
let db: typeof import("../db/index.js");
let reg: typeof import("../tenant/tenant-registry.js");

before(async () => {
  dataDir = setupTestEnv({ CREDENTIALS_ENCRYPTION_KEY: KHOA_MOI, CREDENTIALS_ENCRYPTION_KEY_PREVIOUS: KHOA_CU });
  rot = await import("./key-rotation.js");
  core = await import("./secret-cipher-core.js");
  tc = await import("./tenant-cipher.js");
  cred = await import("../zalo/zalo-credential-store.js");
  db = await import("../db/index.js");
  reg = await import("../tenant/tenant-registry.js");

  const d = db.getDb();
  const now = db.nowIso();
  await d.run("INSERT INTO agents (id, name, persona, model_api_key, apify_token, tts_api_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [
    "agent-cu",
    "Não",
    "",
    core.encryptWith(KHOA_CU, "sk-old-model"),
    core.encryptWith(KHOA_MOI, "apify-already-new"),
    null,
    now,
  ]);
  await d.run("INSERT INTO runtime_settings (`key`, value, updated_at) VALUES (?, ?, ?)", ["llm_api_key", core.encryptWith(KHOA_CU, "sk-old-llm"), now]);
  await d.run("INSERT INTO runtime_settings (`key`, value, updated_at) VALUES (?, ?, ?)", ["llm_model", "gpt-plain", now]);
  // account tenant 5 phải dùng agent CÙNG tenant (DB cấm agent của cell: agent_tenant_mismatch);
  // agent này không mang khoá nào nên không đổi số liệu xoay khoá bên dưới
  await d.run("INSERT INTO agents (id, name, persona, tenant_id, created_at) VALUES (?, ?, ?, ?, ?)", ["t5:default", "Não t5", "", 5, now]);
  await d.run("INSERT INTO accounts (id, label, agent_id, tenant_id, created_at) VALUES (?, ?, ?, ?, ?)", ["acc-t5", "Số", "t5:default", 5, now]);
  await d.run("INSERT INTO accounts (id, label, agent_id, tenant_id, created_at) VALUES (?, ?, ?, ?, ?)", ["acc-local", "Số local", "agent-cu", 0, now]);
  await reg.loadTenantRegistry(d);

  // credentials.enc của tenant 5 bằng khoá cũ (định dạng file = iv|tag|ct, y hệt secret-cipher-core base64)
  const creds = { cookie: { a: 1 }, imei: "imei-1", userAgent: "ua" };
  cred.writeCredentialsBlob("acc-t5", Buffer.from(core.encryptWith(tc.tenantKeyHex(5, KHOA_CU), JSON.stringify(creds)), "base64"));
  // account cell-local đã ở khoá mới
  cred.saveCredentials("acc-local", { cookie: {}, imei: "imei-2", userAgent: "ua" });
  // thư mục account không có file ⇒ bỏ qua êm
  const fs = await import("node:fs");
  fs.mkdirSync(`${dataDir}/accounts/acc-rong`, { recursive: true });
});

after(async () => {
  await db.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("key-rotation", () => {
  it("từ chối khi thiếu khoá cũ hoặc hai khoá trùng", async () => {
    await assert.rejects(rot.rotateKeys({ apply: false, previousKeyHex: "" }), /Thiếu khoá cũ/);
    await assert.rejects(rot.rotateKeys({ apply: false, previousKeyHex: KHOA_MOI }), /trùng nhau/);
    await assert.rejects(rot.rotateKeys({ apply: false, previousKeyHex: "abc" }), /hex 64/);
  });

  it("dry-run: đếm đúng, không ghi gì", async () => {
    const r = await rot.rotateKeys({ apply: false });
    assert.equal(r.apply, false);
    assert.deepEqual(r.agents, { scanned: 2, current: 1, rotated: 1, skipped: 0 });
    assert.deepEqual(r.settings, { scanned: 2, current: 0, rotated: 1, skipped: 1 });
    assert.deepEqual(r.credentials, { scanned: 2, current: 1, rotated: 1, skipped: 0 });
    assert.deepEqual(r.skippedDetails, ["runtime_settings.llm_model (chuỗi thường hoặc không mở được)"]);

    // DB chưa đổi: vẫn mở được bằng khoá cũ
    const ag = await db.getDb().get<{ model_api_key: string }>("SELECT model_api_key FROM agents WHERE id = 'agent-cu'");
    assert.equal(core.decryptWith(KHOA_CU, ag!.model_api_key), "sk-old-model");
    const blob = cred.readCredentialsBlob("acc-t5")!;
    assert.equal(JSON.parse(core.decryptWith(tc.tenantKeyHex(5, KHOA_CU), blob.toString("base64"))).imei, "imei-1");

    const md = rot.formatRotateReport(r);
    assert.match(md, /dry-run/);
    assert.match(md, /\| agents \(6 cột bí mật\) \| 2 \| 1 \| 1 \| 0 \|/);
  });

  it("apply: ghi lại bằng khoá mới; store đọc được bằng khoá hiện hành; chạy lại ⇒ 0 xoay", async () => {
    const logs: string[] = [];
    const r = await rot.rotateKeys({ apply: true, log: (l) => logs.push(l) });
    assert.equal(r.agents.rotated, 1);
    assert.equal(r.settings.rotated, 1);
    assert.equal(r.credentials.rotated, 1);
    assert.equal(logs.length, 3);

    const ag = await db.getDb().get<{ model_api_key: string; apify_token: string }>("SELECT model_api_key, apify_token FROM agents WHERE id = 'agent-cu'");
    assert.equal(core.decryptWith(KHOA_MOI, ag!.model_api_key), "sk-old-model");
    assert.throws(() => core.decryptWith(KHOA_CU, ag!.model_api_key), "khoá cũ không còn mở được");
    assert.equal(core.decryptWith(KHOA_MOI, ag!.apify_token), "apify-already-new");

    const rs = await db.getDb().get<{ value: string }>("SELECT value FROM runtime_settings WHERE `key` = 'llm_api_key'");
    assert.equal(core.decryptWith(KHOA_MOI, rs!.value), "sk-old-llm");
    const plain = await db.getDb().get<{ value: string }>("SELECT value FROM runtime_settings WHERE `key` = 'llm_model'");
    assert.equal(plain!.value, "gpt-plain", "chuỗi thường không bị đụng");

    // credentials mở bằng khoá tenant MỚI (đường đọc chuẩn của store, không cần khoá cũ)
    const blob = cred.readCredentialsBlob("acc-t5")!;
    assert.equal(JSON.parse(core.decryptWith(tc.tenantKeyHex(5, KHOA_MOI), blob.toString("base64"))).imei, "imei-1");
    assert.deepEqual(cred.loadCredentials("acc-t5"), { cookie: { a: 1 }, imei: "imei-1", userAgent: "ua" });

    const lai = await rot.rotateKeys({ apply: true });
    assert.deepEqual(lai.agents, { scanned: 2, current: 2, rotated: 0, skipped: 0 });
    assert.deepEqual(lai.settings, { scanned: 2, current: 1, rotated: 0, skipped: 1 });
    assert.deepEqual(lai.credentials, { scanned: 2, current: 2, rotated: 0, skipped: 0 });
  });
});
