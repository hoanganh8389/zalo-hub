import { getAccount, createAccount, updateAccount, listAccountsOfTenant, type AccountConfig } from "../config/account-store.js";
import { createAgent, getAgent, tenantAgentId } from "../config/agent-store.js";
import { scheduleKnowledgeSync } from "../brain-core/knowledge/sync.js";
import { setBinding } from "../brain-core/knowledge/store.js";
import { getGuruProfile } from "../wp-surface/guru-context-client.js";

/**
 * PHASE-0.90 S90-W2 (R-CONTACT-ID): the "web home" of a tenant - ONE account row per tenant that owns the conversations of
 * the site's own web channel (Ask Brain, `/gpt/`) when the site has no Zalo number to answer through. It is storage + the
 * place the site's owner/staff block lives (`PUT /wp/web-home`); it is never a Zalo login: `enabled = false`, so the account
 * manager never starts it, and no number is created at the Hub. History, memory and the DB tenant guard (migration 004)
 * work on it exactly as on a number. A tenant WITH a number may still pick that number as before (`account_id` in the
 * envelope); the web home is only the default when the envelope names none.
 */
export const WEB_HOME_PREFIX = "web-";

export const webHomeIdOf = (keyId: number): string => `${WEB_HOME_PREFIX}${keyId}`;

export const isWebHomeAccountId = (id: string): boolean => /^web-[1-9]\d{0,17}$/.test(id);

/**
 * The web home answers with the site's default Guru, like a number does after its config bundle: a tenant agent `t<key>:guru:0`
 * (no persona of its own - the Guru profile pulled through the Hub's web gate supplies it) assigned to the home account. A tenant
 * that has no bundle (no Zalo number) would otherwise run the cell's empty `default` agent. Idempotent; an account already on a
 * Guru agent of this tenant is left alone.
 */
export async function ensureWebHomeGuru(keyId: number, home: Pick<AccountConfig, "id" | "agentId">): Promise<void> {
  const id = tenantAgentId(keyId, "guru:0");
  const existing = await getAgent(id);
  if (existing && existing.tenantId !== keyId) return; // never reuse another tenant's row
  if (!existing) await createAgent({ id, name: "Guru mặc định (web)", persona: "", tenantId: keyId, agentRef: "guru:0", faq: [] });
  const current = home.agentId ? await getAgent(home.agentId) : null;
  // a new account is given the tenant's own empty `default` agent: that one is replaced; a Guru agent of this tenant stays
  if (current && current.tenantId === keyId && current.agentRef.startsWith("guru:")) return;
  await updateAccount(home.id, { agentId: id });
}

/**
 * [2026-10-14 07:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B5 (D109-7, Q109-2) — the Guru the site picked FOR ONE PAGE: tenant agent `t<key>:guru:<id>`
 * (persona empty, the Guru profile pulled through the Hub supplies it by `agentRef`). `guruId <= 0` = the site default `guru:0`. Idempotent; a row of another
 * tenant is never reused (returns null). The caller answers WITH this agent for that one turn (`{ ...home, agentId }`) - the home account itself is not changed.
 */
export async function ensureTenantGuruAgent(keyId: number, guruId: number): Promise<string | null> {
  const ref = guruId > 0 ? `guru:${Math.floor(guruId)}` : "guru:0";
  const id = tenantAgentId(keyId, ref);
  const existing = await getAgent(id);
  if (existing) return existing.tenantId === keyId ? id : null;
  try {
    await createAgent({ id, name: ref === "guru:0" ? "Guru mặc định (web)" : `Guru ${ref.slice(5)} (kênh)`, persona: "", tenantId: keyId, agentRef: ref, faq: [] });
  } catch (err) {
    const again = await getAgent(id); // two first turns racing: the loser re-reads the winner's row
    if (!again || again.tenantId !== keyId) throw err;
  }
  return id;
}

/**
 * Notebooks of the web home's Guru. A tenant with a Zalo number gets its bindings from the config bundle; a web-only tenant sends
 * none, so the cell reads the Guru profile through the Hub's web gate (`scope.notebook_ids`, only when the Guru opted into
 * notebooks) and binds them itself, then syncs. Skipped when the tenant has any account besides the web home (the bundle owns the
 * bindings there). Best effort: a failure leaves the bindings as they were.
 * [2026-10-14 08:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B5 — `force`: the Guru a Messenger PAGE answers with is not necessarily one the bundle of a number
 * carries (the site picks it per page), so a channel binds ITS Guru's notebooks even when the tenant has numbers. `setBinding` touches only that Guru's row.
 */
export async function bindWebHomeKnowledge(keyId: number, homeId: string, deps: { fetch?: typeof fetch; guruRef?: string; force?: boolean } = {}): Promise<void> {
  try {
    const accounts = await listAccountsOfTenant(keyId);
    if (!deps.force && accounts.some((a) => a.id !== homeId)) return;
    const guruRef = deps.guruRef ?? "guru:0";
    const profile = await getGuruProfile(keyId, homeId, guruRef, deps);
    if (!profile) return;
    const ids = profile.scope?.knowledge === "base+notebooks" ? (profile.scope.notebook_ids ?? []).filter((n) => Number.isInteger(n) && n > 0) : [];
    await setBinding(keyId, { guruRef, notebookIds: ids, versions: {} });
    scheduleKnowledgeSync(keyId);
  } catch {
    /* the periodic reconcile retries */
  }
}

export async function ensureWebHomeAccount(keyId: number): Promise<AccountConfig> {
  const id = webHomeIdOf(keyId);
  const existing = await getAccount(id);
  if (existing) {
    if (existing.tenantId !== keyId) throw new Error("web_home_tenant_mismatch"); // never reuse another tenant's row
    return existing;
  }
  try {
    await createAccount({ id, label: "Web (Ask Brain · /gpt/)", tenantId: keyId });
  } catch (err) {
    // two first turns racing: the loser re-reads the winner's row
    const again = await getAccount(id);
    if (!again) throw err;
  }
  const made = await updateAccount(id, { enabled: false, status: "logged_out", mode: "auto", aiEnabled: true });
  if (!made) throw new Error("web_home_create_failed");
  return made;
}
