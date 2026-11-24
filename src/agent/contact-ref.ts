import { createHash } from "node:crypto";
import type { OwnerAgentBlock } from "../config/owner-agent-block.js";
import type { ContactOutTrace } from "../brain-core/trace/turn-meta.js";
import type { TurnRole } from "./turn-role.js";

/**
 * PHASE-0.90 (R-CONTACT-ID R-CID-11, contact-identity@1 ContactOut): the only form in which a turn's person leaves the
 * adapter - into the trace, turn-complete, stream frames. `platform_ref` = hash of the full key under the tenant,
 * `person_ref` = hash of the person id. 16 hex each: enough to match two turns of one person, useless to recover a UID.
 */
const h16 = (s: string): string => createHash("sha256").update(s).digest("hex").slice(0, 16);

export function contactOut(tenantId: number, platform: string, channelRef: string, platformUid: string, personId?: string | null): ContactOutTrace {
  return {
    platform,
    platform_ref: `h:${h16(`${tenantId}|${platform}|${channelRef}|${platformUid}`)}`,
    ...(personId ? { person_ref: `p:${h16(personId.toLowerCase())}` } : {}),
  };
}

/** Person of an owner/staff turn as projected by the site's bundle (customer ⇒ none: never guessed) */
export function personIdOfRole(block: OwnerAgentBlock | null | undefined, role: TurnRole, userHash: string): string | null {
  if (!block?.enabled || !userHash) return null;
  if (role === "owner") return block.principal?.userHash === userHash ? (block.principal.personId ?? null) : null;
  if (role === "staff") return (block.staff ?? []).find((s) => s.userHash === userHash)?.personId ?? null;
  return null;
}
