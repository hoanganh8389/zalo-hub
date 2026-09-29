import { createDecipheriv } from "node:crypto";
import { Hono } from "hono";
import { z } from "zod";
import { createAccount, findAccountByZaloUid, getAccount, updateAccount } from "../../config/account-store.js";
import { createAgent, getAgent, tenantAgentId, updateAgent } from "../../config/agent-store.js";
import { listAccountSettings, writeAccountSetting } from "../../config/settings-cache.js";
import { getDb } from "../../db/index.js";
import { drainOutbox, outboxStats } from "../../hub-sink/hub-sink.js";
import { exportCredentialsWith, importCredentialsWith } from "../../zalo/zalo-credential-store.js";
import { audit } from "../../tenant/audit-log.js";
import { fail } from "../errors.js";
import { accountOfTenant, notFoundAccount, type WpEnv } from "../middleware.js";
import { wpRuntime } from "../runtime.js";

/**
 * 1c-9 · Chuyển account giữa cell (cùng B 3c-3), KHÔNG QR lại:
 *   1. `POST /wp/accounts/:id/drain`  - dừng listener, `draining=1`, xả outbox.
 *   2. `GET  /wp/accounts/:id/export` - gói account + agent + dữ liệu não;
 *      cookie Zalo được bọc lại bằng khoá chuyển một lần Hub cấp
 *      (`X-BizCity-Transfer-Key`, 64 hex) - cell đích không biết khoá cell nguồn.
 *   3. `POST /wp/accounts/import`     - cell đích nhận gói với cùng transfer key.
 * Hub xoá account ở cell nguồn (`DELETE /wp/accounts/:id`) sau khi cell đích báo `connected`.
 */

const TRANSFER_KEY_RE = /^[0-9a-fA-F]{64}$/;

function transferKey(c: { req: { header: (k: string) => string | undefined } }): Buffer | null {
  const h = (c.req.header("x-bizcity-transfer-key") ?? "").trim();
  return TRANSFER_KEY_RE.test(h) ? Buffer.from(h, "hex") : null;
}

/**
 * Kiểm gói cookie mở được bằng transfer key TRƯỚC khi đụng DB - sai khoá thì
 * 400 sạch, không để lại account dở dang (cùng layout AES-256-GCM
 * `[iv 12][tag 16][ciphertext]` như `zalo-credential-store`).
 */
function transferBlobHopLe(key: Buffer, blob: Buffer): boolean {
  if (blob.length <= 28) return false;
  try {
    const d = createDecipheriv("aes-256-gcm", key, blob.subarray(0, 12));
    d.setAuthTag(blob.subarray(12, 28));
    JSON.parse(Buffer.concat([d.update(blob.subarray(28)), d.final()]).toString("utf-8"));
    return true;
  } catch {
    return false;
  }
}

const DATA_TABLES = ["threads", "contacts", "memories", "messages", "scheduled_jobs"] as const;

const importSchema = z.object({
  format: z.literal("zalo-hub-account-export"),
  version: z.literal(1),
  account: z.object({
    id: z.string().min(1).max(64),
    label: z.string().min(1).max(100),
    agentId: z.string().max(191),
    mode: z.enum(["auto", "hybrid", "manual"]).optional(),
    aiEnabled: z.boolean().optional(),
    ownerUserId: z.string().optional(),
    allowlist: z.object({ mode: z.enum(["all", "list"]), userIds: z.array(z.string()) }).optional(),
    groupRequireMention: z.boolean().optional(),
    respondToGroups: z.boolean().optional(),
    groupPassiveListen: z.boolean().optional(),
    autoReactEnabled: z.boolean().optional(),
    autoReactIcon: z.string().optional(),
    typingIndicatorEnabled: z.boolean().optional(),
    disabledTools: z.array(z.string()).optional(),
    pauseOnManualReply: z.boolean().optional(),
    zaloUid: z.string().optional(),
    settings: z.record(z.string(), z.string()).optional(),
  }),
  agent: z
    .object({
      agentRef: z.string(),
      name: z.string(),
      persona: z.string(),
      faq: z.array(z.object({ q: z.string(), a: z.string() })).optional(),
      modelName: z.string().nullable().optional(),
      reasoningEffort: z.enum(["off", "low", "medium", "high", "xhigh"]).nullable().optional(),
      disabledTools: z.array(z.string()).optional(),
      maxSteps: z.number().int().nullable().optional(),
    })
    .nullable(),
  credentials_b64: z.string().min(1),
  tables: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))).optional(),
});

export const drainRoutes = new Hono<WpEnv>()
  .post("/accounts/:id/drain", async (c) => {
    const t = c.get("tenant");
    const acc = await accountOfTenant(c, c.req.param("id"));
    if (!acc) return notFoundAccount(c);
    wpRuntime().stopAccount(acc.id);
    await updateAccount(acc.id, { draining: true, enabled: false });
    await drainOutbox();
    const ob = await outboxStats(t.keyId);
    await audit({ tenantId: t.keyId, accountId: acc.id, action: "account.drain", detail: { outbox_pending: ob.pending }, requestId: t.requestId });
    return c.json({ ok: true, account_id: acc.id, draining: true, pending_outbox: ob.pending, dead_outbox: ob.dead });
  })

  .get("/accounts/:id/export", async (c) => {
    const t = c.get("tenant");
    const acc = await accountOfTenant(c, c.req.param("id"));
    if (!acc) return notFoundAccount(c);
    if (!acc.draining) return fail(c, 409, "not_draining", "Gọi drain trước khi export");
    const key = transferKey(c);
    if (!key) return fail(c, 400, "transfer_key_required", "Thiếu X-BizCity-Transfer-Key (64 hex)");
    const creds = exportCredentialsWith(acc.id, key);
    if (!creds) return fail(c, 409, "no_credentials", "Account chưa từng đăng nhập - không có gì để chuyển");
    const agent = await getAgent(acc.agentId);
    const db = getDb();
    const tables: Record<string, unknown[]> = {};
    for (const tb of DATA_TABLES) tables[tb] = await db.all(`SELECT * FROM ${tb} WHERE account_id = ?`, [acc.id]);
    await audit({ tenantId: t.keyId, accountId: acc.id, action: "account.export", requestId: t.requestId });
    const { tenantId: _tid, status: _st, draining: _dr, enabled: _en, officeHours, ...rest } = acc;
    return c.json({
      ok: true,
      format: "zalo-hub-account-export",
      version: 1,
      contract: "zalo-hub-bridge/1.0",
      key_id: t.keyId,
      account: { ...rest, officeHours, settings: listAccountSettings(acc.id) },
      agent: agent
        ? {
            agentRef: agent.agentRef || "default",
            name: agent.name,
            persona: agent.persona,
            faq: agent.faq,
            modelName: agent.modelName,
            reasoningEffort: agent.reasoningEffort,
            disabledTools: agent.disabledTools,
            maxSteps: agent.maxSteps,
          }
        : null,
      credentials_b64: creds.toString("base64"),
      tables,
    });
  })

  .post("/accounts/import", async (c) => {
    const t = c.get("tenant");
    const key = transferKey(c);
    if (!key) return fail(c, 400, "transfer_key_required", "Thiếu X-BizCity-Transfer-Key (64 hex)");
    const parsed = importSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return fail(c, 400, "invalid_param", "Gói import không hợp lệ");
    const g = parsed.data;
    if (await getAccount(g.account.id)) return fail(c, 409, "account_exists", "account id đã tồn tại ở cell này");
    const credBlob = Buffer.from(g.credentials_b64, "base64");
    if (!transferBlobHopLe(key, credBlob)) {
      return fail(c, 400, "transfer_key_invalid", "Không mở được gói cookie bằng X-BizCity-Transfer-Key này", "Dùng đúng khoá Hub cấp cho lần export.");
    }

    let agentId = tenantAgentId(t.keyId, "default");
    if (g.agent) {
      agentId = tenantAgentId(t.keyId, g.agent.agentRef || "default");
      if (!(await getAgent(agentId))) {
        await createAgent({ id: agentId, name: g.agent.name, persona: g.agent.persona, tenantId: t.keyId, agentRef: g.agent.agentRef, faq: g.agent.faq ?? [] });
      }
      await updateAgent(agentId, {
        persona: g.agent.persona,
        faq: g.agent.faq ?? [],
        modelProvider: g.agent.modelName ? "openai-compatible" : null,
        modelName: g.agent.modelName ?? null,
        reasoningEffort: g.agent.reasoningEffort ?? null,
        disabledTools: g.agent.disabledTools ?? [],
        maxSteps: g.agent.maxSteps ?? null,
      });
    } else if (!(await getAgent(agentId))) {
      await createAgent({ id: agentId, name: `Trợ lý (tenant ${t.keyId})`, persona: "", tenantId: t.keyId, agentRef: "default" });
    }

    const a = g.account;
    // Cell đích đã có account khác giữ uid này (đã quét QR lại ở đây) thì không ghi uid ngay:
    // UNIQUE zalo_uid ở DB sẽ từ chối. Không mất gì - startAccount → attachAccount giành uid
    // đúng luật (người có phiên sống thắng, chủ cũ được báo supersede).
    const uidRanh = a.zaloUid && !(await findAccountByZaloUid(a.zaloUid)) ? a.zaloUid : "";
    await createAccount({ id: a.id, label: a.label, agentId, tenantId: t.keyId });
    await updateAccount(a.id, {
      enabled: false,
      mode: a.mode,
      aiEnabled: a.aiEnabled,
      ownerUserId: a.ownerUserId,
      allowlist: a.allowlist,
      groupRequireMention: a.groupRequireMention,
      respondToGroups: a.respondToGroups,
      groupPassiveListen: a.groupPassiveListen,
      autoReactEnabled: a.autoReactEnabled,
      autoReactIcon: a.autoReactIcon,
      typingIndicatorEnabled: a.typingIndicatorEnabled,
      disabledTools: a.disabledTools,
      pauseOnManualReply: a.pauseOnManualReply,
      zaloUid: uidRanh,
      status: "expired",
    });
    for (const [k, v] of Object.entries(a.settings ?? {})) await writeAccountSetting(a.id, t.keyId, k, v);

    // Dữ liệu não: chèn nguyên dòng (cùng schema hai cell); bỏ id tự tăng để không đụng
    const db = getDb();
    const imported: Record<string, number> = {};
    for (const tb of DATA_TABLES) {
      const rows = g.tables?.[tb] ?? [];
      let n = 0;
      for (const row of rows) {
        const r = { ...row, tenant_id: t.keyId, account_id: a.id } as Record<string, unknown>;
        if (tb === "messages" || tb === "memories") delete r.id;
        const cols = Object.keys(r);
        try {
          await db.run(
            `INSERT INTO ${tb} (${cols.map((x) => (x === "key" ? "`key`" : x)).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`,
            cols.map((x) => (r[x] === undefined ? null : (r[x] as never))),
          );
          n++;
        } catch {
          /* dòng trùng khoá (thread đã có) - bỏ qua */
        }
      }
      imported[tb] = n;
    }

    importCredentialsWith(a.id, key, credBlob);
    await updateAccount(a.id, { enabled: true });
    let warning: string | undefined;
    try {
      await wpRuntime().startAccount(a.id);
    } catch (err) {
      warning = `Chưa chạy được: ${err instanceof Error ? err.message : String(err)}`;
    }
    await audit({ tenantId: t.keyId, accountId: a.id, action: "account.import", detail: { imported, warning }, requestId: t.requestId });
    return c.json({ ok: true, account_id: a.id, imported, running: wpRuntime().isAccountRunning(a.id), warning });
  });
