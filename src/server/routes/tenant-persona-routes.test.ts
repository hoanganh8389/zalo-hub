import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

/** A5.3b - /api/tenant-persona: đọc bản dựng sẵn, lưu bản của cell, bản lưu được lượt tenant chưa cấu hình dùng */
let dataDir: string;
let routes: typeof import("./tenant-persona-routes.js");
before(async () => {
  dataDir = setupTestEnv();
  routes = await import("./tenant-persona-routes.js");
});
after(async () => {
  const { closeDatabase } = await import("../../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("/api/tenant-persona (A5.3b)", () => {
  it("GET ban đầu ⇒ bản dựng sẵn; PUT ⇒ lưu + version tăng; lời dặn rỗng ⇒ 400; resolveTenantPersona dùng bản mới", async () => {
    const g = (await (await routes.tenantPersonaRoutes.request("/")).json()) as Record<string, any>;
    assert.equal(g.is_builtin, true);
    assert.equal(g.effective_from, "builtin");
    const put = await routes.tenantPersonaRoutes.request("/", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ instruction: "Bạn là trợ lý của shop X.", greeting: "Chào anh/chị", faq: [{ q: "Giờ mở cửa?", a: "8h-21h" }] }) });
    assert.equal(put.status, 200);
    const b = (await put.json()) as Record<string, any>;
    assert.equal(b.value.version, 1);
    assert.equal(b.effective_from, "cell_setting");
    const bad = await routes.tenantPersonaRoutes.request("/", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ instruction: "  " }) });
    assert.equal(bad.status, 400);
    const { resolveTenantPersona } = await import("../../brain-core/persona/cell-default.js");
    assert.match(resolveTenantPersona({ tenantId: 9, configVersion: 0, persona: "", guruSource: "none" }).persona, /^Bạn là trợ lý của shop X\./);
  });
});
