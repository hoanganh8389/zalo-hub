import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import { encryptWith } from "./secret-cipher-core.js";

// env.ts parse một lần lúc import ⇒ ca "không có khoá cũ" cần tiến trình riêng (file riêng).
let dataDir: string;
let tc: typeof import("./tenant-cipher.js");

before(async () => {
  dataDir = setupTestEnv({ CREDENTIALS_ENCRYPTION_KEY: "3".repeat(64), CREDENTIALS_ENCRYPTION_KEY_PREVIOUS: "" });
  tc = await import("./tenant-cipher.js");
});

after(() => {
  cleanupTestEnv(dataDir);
});

describe("tenant-cipher không có CREDENTIALS_ENCRYPTION_KEY_PREVIOUS", () => {
  it("previousTenantKeyBuffer null; payload khoá lạ ném lỗi gốc thay vì thử khoá cũ", () => {
    assert.equal(tc.previousTenantKeyBuffer(1), null);
    const la = encryptWith("4".repeat(64), "x");
    assert.throws(() => tc.decryptForTenant(1, la));
    assert.deepEqual(tc.decryptForTenant(1, tc.encryptForTenant(1, "ok")), { value: "ok", rotated: false });
  });
});
