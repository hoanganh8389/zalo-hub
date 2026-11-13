// @axis twin-agent-axis@1 block owner_agent
import { CONTACT_PLATFORMS, linkContactToPerson, zaloContactKey, type ContactPlatform } from "../conversation/contact-store.js";
import type { OwnerAgentBlock } from "./owner-agent-block.js";

/**
 * PHASE-0.90 S90-Z3 (R-CONTACT-ID R-CID-6a): after a bundle is applied, join the owner's / staff members' channel rows
 * into ONE person each. Proof = the site projected `person_id` AND (for the Zalo row) the UID was verified at Bot Studio
 * (`uid_verified_at`). Other bindings (the WP user on this site) come from the site itself, which owns those users.
 * Never logs a UID/hash; returns counts only. A failure on one row never blocks the bundle.
 */
export async function linkOwnerAgentPersons(
  accountId: string,
  ownerUid: string,
  block: OwnerAgentBlock | null | undefined,
): Promise<{ linked: number; skipped: number }> {
  let linked = 0;
  let skipped = 0;
  if (!block?.enabled) return { linked, skipped };
  const people = [
    ...(block.principal ? [{ uid: ownerUid.trim(), ...block.principal }] : []),
    ...(block.staff ?? []).map((s) => ({ ...s })),
  ];
  for (const p of people) {
    if (!p.personId) continue;
    if (p.uid && p.uidVerifiedAt) {
      (await linkContactToPerson(accountId, zaloContactKey(accountId, p.uid), p.personId).catch(() => false)) ? linked++ : skipped++;
    } else skipped++;
    for (const b of p.bindings ?? []) {
      // Zalo rows only via the verified UID above - a binding can never claim someone else's Zalo row
      if (b.platform === "zalo" || !(CONTACT_PLATFORMS as readonly string[]).includes(b.platform)) {
        skipped++;
        continue;
      }
      const key = { platform: b.platform as ContactPlatform, channelRef: b.channelRef, platformUid: b.platformUid };
      (await linkContactToPerson(accountId, key, p.personId).catch(() => false)) ? linked++ : skipped++;
    }
  }
  return { linked, skipped };
}
