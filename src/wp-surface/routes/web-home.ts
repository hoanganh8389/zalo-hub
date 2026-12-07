// @axis twin-agent-axis@1 seam SEAM-2
import { Hono } from "hono";
import { z } from "zod";
import { ownerAgentBundleSchema, ownerAgentFromBundle } from "../../config/owner-agent-block.js";
import { updateAccount } from "../../config/account-store.js";
import { schedulePackSync } from "../../brain-core/packs/sync.js";
import { linkOwnerAgentPersons } from "../../config/owner-agent-persons.js";
import { bindWebHomeKnowledge, ensureWebHomeAccount, ensureWebHomeGuru } from "../../conversation/web-home-store.js";
import { fail } from "../errors.js";
import { logWp, type WpEnv } from "../middleware.js";
import { entryMetaTenantStat, kickEntryMetaTenant } from "../../brain-api/entry-meta-sweep.js";
import { evaluate } from "../../brain-core/entitlement/store.js";

/**
 * PHASE-0.90 S90-W2 (owner-agent-block@1.4, R-CONTACT-ID) - `PUT /wp/web-home`: the owner / staff of a site's WEB channel
 * (Ask Brain, /gpt/) for a tenant with no Zalo number. Hub → cell only (tenant route: Bearer cell secret + X-BizCity-Key-Id).
 * Body = { channel_ref, owner_agent } where owner_agent is the 1.4 block WITHOUT any Zalo UID (there is no number): the
 * principal is proven by the site's own key and its hash, and the person rows are linked through the `bindings` the site
 * projects (the `wp` row of that user). Stored on the tenant's web home account; the turn then checks a web owner against
 * it exactly as against a number's bundle (S90-A5).
 */
const bodySchema = z.object({
  channel_ref: z.string().min(1).max(190),
  // [2026-12-07 10:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q7 — owner_agent may be left out when the call is only a Kho nudge (the stored block stays as it is; null still clears it)
  owner_agent: ownerAgentBundleSchema.nullable().optional(),
  kho_nudge: z.boolean().optional(),
});

/**
 * [2026-12-07 10:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q7 (owner 07/12: "không có trạng thái nào để theo dõi việc đã đẩy thành công về zalo-hub") — a file entered the site's Kho: the
 * tenant is swept now, and the answer tells the site what the cell will do with it: `sweep` scheduled | not_running, `plan` '' (open) or the reason the plan refuses reads
 * (snapshot_missing = the Hub has not sent this key's plan to the cell yet), `owner` whether the web home has an owner to read the Kho as, and what the last sweep saw.
 */
async function khoNudge(keyId: number, hasOwner: boolean): Promise<Record<string, unknown>> {
  const sweep = kickEntryMetaTenant(keyId);
  const q = await evaluate(keyId).catch(() => null);
  const last = entryMetaTenantStat(keyId);
  return {
    sweep,
    plan: !q ? "plan_unknown" : q.ok ? "" : q.reason,
    owner: hasOwner,
    last_sweep: last ? { at: last.at, via: last.via ?? null, pending_total: last.pending_total, queued: last.queued } : null,
  };
}

export const webHomeRoutes = new Hono<WpEnv>().put("/web-home", async (c) => {
  const parsed = bodySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return fail(c, 400, "invalid_body", "Body web-home không hợp lệ", parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  }
  const keyId = c.get("tenant").keyId;
  const home = await ensureWebHomeAccount(keyId);
  if (parsed.data.owner_agent === undefined) {
    if (!parsed.data.kho_nudge) return fail(c, 400, "invalid_body", "Body web-home không hợp lệ", "owner_agent: Required");
    const kho = await khoNudge(keyId, Boolean(home.ownerAgent?.enabled));
    logWp(c, "web_home.kho_nudge", { sweep: kho.sweep, plan: kho.plan, owner: kho.owner });
    return c.json({ ok: true, kho });
  }
  if (parsed.data.owner_agent === null) {
    await updateAccount(home.id, { ownerAgent: null });
    schedulePackSync(keyId, home.id); // no principal left ⇒ the home's packs leave the cell
    logWp(c, "web_home.cleared", {});
    return c.json({ ok: true, enabled: false, linked: 0, ignored: [] });
  }
  const { block, ignoredModes, ignoredStaff } = ownerAgentFromBundle(parsed.data.owner_agent);
  await updateAccount(home.id, { ownerAgent: block });
  await ensureWebHomeGuru(keyId, home);
  void bindWebHomeKnowledge(keyId, home.id); // notebooks of that Guru: read its profile via the Hub, bind, sync (not awaited) // the site's default Guru answers the web (profile/context pulled through the Hub's web gate)
  // no Zalo UID on the web home: only the projected `wp` bindings are linked (R-CID-6)
  const persons = await linkOwnerAgentPersons(home.id, "", block);
  // the home's packs (catalog, knowledge, owner notebook meta…) are pulled through the Hub's web gate, like a number's after its bundle
  schedulePackSync(keyId, home.id);
  logWp(c, "web_home.updated", { enabled: block.enabled, staff: block.staff?.length ?? 0, linked: persons.linked });
  const kho = parsed.data.kho_nudge ? await khoNudge(keyId, block.enabled) : null;
  return c.json({ ok: true, enabled: block.enabled, linked: persons.linked, ignored: [...ignoredModes, ...ignoredStaff], ...(kho ? { kho } : {}) });
});
