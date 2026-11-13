import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { deleteAccount, listAccountsOfTenant } from "../../config/account-store.js";
import { listAgentsOfTenant, type AgentProfile } from "../../config/agent-store.js";
import { dataDir, env } from "../../config/env.js";
import { deleteAllAccountSettings, listAccountSettings } from "../../config/settings-cache.js";
import { getDb } from "../../db/index.js";
import { emitHubEvent } from "../../hub-sink/hub-sink.js";
import { deleteOutboxOfTenant } from "../../hub-sink/outbox-store.js";
import { audit, listAudit } from "../../tenant/audit-log.js";
import { setTenantStatus } from "../../tenant/tenant-store.js";
import { deleteSnapshot } from "../../brain-core/entitlement/store.js";
import { deleteTenantPacks } from "../../brain-core/packs/store.js";
import { deleteTenantKnowledge, listBindings, listLocalNotebooks, loadNotebookChunks } from "../../brain-core/knowledge/store.js";
import { invalidateKnowledgeIndex } from "../../brain-core/knowledge/retrieve.js";
import { fail } from "../errors.js";
import type { WpEnv } from "../middleware.js";
import { wpRuntime } from "../runtime.js";

/**
 * 1c-5 · Tenant admin: `GET /wp/tenants/:id/export` (JSON toàn bộ dữ liệu
 * tenant, KHÔNG kèm cookie/secret) và `DELETE /wp/tenants/:id` (xoá dòng mọi
 * bảng + media + credentials, audit, WP nhận `tenant_deleted` - 01 §7).
 * `:id` phải TRÙNG tenant của header - không có đường xoá tenant khác.
 */

const TENANT_TABLES = [
  "messages",
  "threads",
  "contacts",
  "memories",
  "agent_turns",
  "agent_steps",
  "scheduled_jobs",
  "scheduled_job_runs",
  "proactive_send_counters",
  "flood_kick_log",
  "image_descriptions",
  "outbound_idempotency",
  "batch_journal",
  "harness_jobs", // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B6 — việc harness của tenant đi cùng export/xoá (harness_events không có tenant_id: xoá theo job_id bên dưới)
  "skill_plans", // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B9 — kế hoạch skill đã dịch (bộ đệm) đi cùng export/xoá tenant
  "deep_analysis_jobs", // [2026-10-12 12:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P27 — sổ việc MPR của tenant đi cùng export/xoá
  "account_settings",
] as const;

function agentKhongBiMat(a: AgentProfile) {
  const {
    modelApiKey: _m,
    apifyToken: _a,
    ttsApiKey: _t,
    musicApiKey: _mu,
    videoApiKey: _v,
    sttApiKey: _s,
    ...rest
  } = a;
  return rest;
}

export const tenantRoutes = new Hono<WpEnv>()
  .get("/tenants/:id/export", async (c) => {
    const t = c.get("tenant");
    if (Number(c.req.param("id")) !== t.keyId) return fail(c, 404, "tenant_not_found", "Tenant không tồn tại");
    const db = getDb();
    const accounts = await listAccountsOfTenant(t.keyId);
    const tables: Record<string, unknown[]> = {};
    for (const table of TENANT_TABLES) {
      tables[table] = await db.all(`SELECT * FROM ${table} WHERE tenant_id = ? ORDER BY 1`, [t.keyId]);
    }
    // PHASE-0.81 A6.6: notebook tại cell là projection của site - export mặc định chỉ kèm metadata (binding + version),
    // văn bản chunk chỉ khi hỏi rõ `?include_chunks=1` (site vẫn là owner, kéo lại được bất kỳ lúc nào)
    const notebooks = await listLocalNotebooks(t.keyId);
    const knowledge: Record<string, unknown> = { bindings: await listBindings(t.keyId), notebooks };
    if (c.req.query("include_chunks") === "1") {
      const chunks: Record<string, unknown[]> = {};
      for (const nb of notebooks) chunks[String(nb.notebookId)] = await loadNotebookChunks(t.keyId, nb.notebookId);
      knowledge.chunks = chunks;
    }
    await audit({ tenantId: t.keyId, action: "tenant.export", detail: { accounts: accounts.length }, requestId: t.requestId });
    return c.json({
      ok: true,
      format: "zalo-hub-tenant-export",
      version: 1,
      contract: "zalo-hub-bridge/1.0",
      key_id: t.keyId,
      cell_id: env.CELL_ID,
      exported_at: new Date().toISOString(),
      accounts: accounts.map((a) => ({ ...a, settings: listAccountSettings(a.id) })),
      agents: (await listAgentsOfTenant(t.keyId)).map(agentKhongBiMat),
      tables,
      knowledge,
      audit: await listAudit(t.keyId, 500),
    });
  })

  .delete("/tenants/:id", async (c) => {
    const t = c.get("tenant");
    if (Number(c.req.param("id")) !== t.keyId) return fail(c, 404, "tenant_not_found", "Tenant không tồn tại");
    const rt = wpRuntime();
    const accounts = await listAccountsOfTenant(t.keyId);
    const ids = accounts.map((a) => a.id);

    // 1. dừng listener + xoá credentials/media của từng account
    for (const a of accounts) {
      rt.stopAccount(a.id);
      rt.deleteCredentials(a.id);
      fs.rmSync(path.join(dataDir, "media", a.id), { recursive: true, force: true });
    }
    // 2. audit + event TRƯỚC khi xoá dòng (outbox giữ event; tenant status=deleted vẫn gửi được `tenant_deleted`)
    await audit({ tenantId: t.keyId, action: "tenant.delete", detail: { accounts: ids.length }, requestId: t.requestId });
    await emitHubEvent(ids[0] ?? "", {
      event: "tenant_deleted",
      bridge_instance_id: env.CELL_ID,
      account_id: ids[0] ?? "",
      key_id: t.keyId,
      deleted_accounts: ids,
      deleted_at: new Date().toISOString(),
    });
    // 3. xoá dữ liệu
    const db = getDb();
    const deleted: Record<string, number> = {};
    // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B6 — sự kiện harness chỉ có job_id: xoá theo việc của tenant TRƯỚC khi xoá harness_jobs
    const jobIds = await db.all<{ job_id: string }>("SELECT job_id FROM harness_jobs WHERE tenant_id = ?", [t.keyId]);
    let ev = 0;
    for (const j of jobIds) ev += (await db.run("DELETE FROM harness_events WHERE job_id = ?", [j.job_id])).changes;
    deleted.harness_events = ev;
    for (const table of TENANT_TABLES) {
      deleted[table] = (await db.run(`DELETE FROM ${table} WHERE tenant_id = ?`, [t.keyId])).changes;
    }
    for (const a of accounts) {
      await deleteAllAccountSettings(a.id);
      await deleteAccount(a.id);
    }
    deleted.agents = (await db.run("DELETE FROM agents WHERE tenant_id = ?", [t.keyId])).changes;
    // PHASE-0.81 A6.6: notebook + chunk + binding tại cell, và snapshot quyền C-1
    deleted.knowledge_chunks = await deleteTenantKnowledge(t.keyId);
    invalidateKnowledgeIndex(t.keyId);
    // PHASE-0.87 BC-3 (projection-pack@1 §7.4): gói chiếu của tenant
    deleted.projection_packs = await deleteTenantPacks(t.keyId);
    deleted.tenant_entitlements = (await deleteSnapshot(t.keyId)) ? 1 : 0;
    // outbox: giữ event `tenant_deleted` đang chờ, xoá phần còn lại
    deleted.outbox = await deleteOutboxOfTenantExcept(t.keyId);
    await setTenantStatus(t.keyId, "deleted");
    return c.json({ ok: true, key_id: t.keyId, deleted_accounts: ids, deleted });
  });

/** Xoá outbox của tenant trừ event `tenant_deleted` đang chờ gửi (Hub cần biết) */
async function deleteOutboxOfTenantExcept(tenantId: number): Promise<number> {
  return (await getDb().run("DELETE FROM outbox WHERE tenant_id = ? AND event != 'tenant_deleted'", [tenantId])).changes;
}

export { deleteOutboxOfTenant };
