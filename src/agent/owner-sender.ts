// @axis twin-agent-axis@1 seam SEAM-4
/**
 * PHASE-0.87 BC-1 - ONE owner test for every owner capability of a number (R-TAA-3, owner-agent-block@1 §2).
 *
 * `ownerUserId` = Bot Studio "UID chủ tài khoản" (bundle `policy.owner_uid`). Empty ⇒ nobody is owner (fail closed:
 * two different UIDs with the same display name have been seen in real data, so a name can never stand in for a UID).
 * Compared directly, never through display name or history.
 *
 * The 1-1 condition is NOT part of this function on purpose: `cross-thread-gate.ts` and `turn-role.ts` add it,
 * `owner-action-gate.ts` (group admin, used inside the group itself) does not.
 */
export function isOwnerSender(ownerUserId: string | undefined | null, senderId: string | undefined | null): boolean {
  const owner = (ownerUserId ?? "").trim();
  return owner !== "" && (senderId ?? "") === owner;
}
