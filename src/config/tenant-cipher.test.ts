import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import { decryptWith, encryptWith } from "./secret-cipher-core.js";

/** 1c-1 · khoá theo tenant (HKDF) + xoay khoá qua CREDENTIALS_ENCRYPTION_KEY_PREVIOUS. */
const KEY_NEW = "1".repeat(64);
const KEY_OLD = "0".repeat(64);
let dataDir: string;
let tc: typeof import("./tenant-cipher.js");

before(async () => {
  dataDir = setupTestEnv({ CREDENTIALS_ENCRYPTION_KEY: KEY_NEW, CREDENTIALS_ENCRYPTION_KEY_PREVIOUS: KEY_OLD });
  tc = await import("./tenant-cipher.js");
});

after(() => {
  cleanupTestEnv(dataDir);
});

describe("tenantKeyHex / tenantKeyBuffer", () => {
  it("tenant 0 dùng thẳng khoá gốc; tenant > 0 suy khoá riêng, khác nhau, ổn định", () => {
    assert.equal(tc.tenantKeyHex(0), KEY_NEW);
    assert.equal(tc.tenantKeyHex(-1), KEY_NEW);
    const k1 = tc.tenantKeyHex(1);
    const k2 = tc.tenantKeyHex(2);
    assert.match(k1, /^[0-9a-f]{64}$/);
    assert.notEqual(k1, KEY_NEW);
    assert.notEqual(k1, k2);
    assert.equal(tc.tenantKeyHex(1), k1, "cùng tenant ⇒ cùng khoá");
    assert.notEqual(tc.tenantKeyHex(1, KEY_OLD), k1, "khoá gốc khác ⇒ khoá tenant khác");
    assert.equal(tc.tenantKeyBuffer(1).toString("hex"), k1);
    assert.equal(tc.tenantKeyBuffer(1).length, 32);
    assert.equal(tc.tenantKeyBuffer(0, KEY_OLD).toString("hex"), KEY_OLD);
  });

  it("previousTenantKeyBuffer suy từ khoá cũ", () => {
    assert.equal(tc.previousTenantKeyBuffer(5)!.toString("hex"), tc.tenantKeyHex(5, KEY_OLD));
    assert.equal(tc.previousTenantKeyBuffer(0)!.toString("hex"), KEY_OLD);
  });
});

describe("encryptForTenant / decryptForTenant", () => {
  it("mã hoá theo tenant chỉ tenant đó giải được; tenant khác/khoá gốc thì hỏng", () => {
    const p = tc.encryptForTenant(7, "cookie bí mật");
    assert.deepEqual(tc.decryptForTenant(7, p), { value: "cookie bí mật", rotated: false });
    assert.throws(() => decryptWith(tc.tenantKeyHex(8), p));
    assert.throws(() => decryptWith(KEY_NEW, p));
    assert.equal(decryptWith(tc.tenantKeyHex(7), p), "cookie bí mật");
    // tenant 0 tương thích dữ liệu Libe cũ (khoá gốc)
    assert.equal(tc.decryptForTenant(0, encryptWith(KEY_NEW, "cũ")).value, "cũ");
  });

  it("xoay khoá: payload mã bằng khoá CŨ giải được và gắn cờ rotated=true", () => {
    const cu = encryptWith(tc.tenantKeyHex(9, KEY_OLD), "cookie cũ");
    assert.deepEqual(tc.decryptForTenant(9, cu), { value: "cookie cũ", rotated: true });
    const cu0 = encryptWith(KEY_OLD, "cell-local cũ");
    assert.deepEqual(tc.decryptForTenant(0, cu0), { value: "cell-local cũ", rotated: true });
    // Ghi lại bằng khoá mới ⇒ lần sau rotated=false
    const moi = tc.encryptForTenant(9, "cookie cũ");
    assert.equal(tc.decryptForTenant(9, moi).rotated, false);
  });

  it("không khoá nào mở được ⇒ ném", () => {
    const la = encryptWith("2".repeat(64), "x");
    assert.throws(() => tc.decryptForTenant(9, la));
    assert.throws(() => tc.decryptForTenant(9, "khong-phai-base64-hop-le"));
  });
});
